// Topics 1, 2 and 12: calling LLMs, with a provider fallback chain.
//
// Groq, Gemini and OpenRouter all accept the OpenAI "chat completions" format,
// so one SDK works for all three: only the baseURL, key and model name change.
// Providers are tried in order; if one fails (rate limit 429, server error,
// timeout), the next one is tried. Only providers with a key in .env are used.

import OpenAI from "openai";
import type {
	ChatCompletionMessageParam,
	ChatCompletionMessage,
	ChatCompletionTool,
} from "openai/resources/chat/completions";
import type { RagConfig } from "./config.ts";

export type { ChatCompletionMessageParam, ChatCompletionTool };

export interface Provider {
	name: "groq" | "gemini" | "openrouter";
	model: string;
	client: OpenAI;
	// gpt-oss models "think" before answering; low effort keeps answers fast and cheap.
	extra?: Record<string, unknown>;
}

const TIMEOUT_MS = 25_000;

let cached: { key: string; providers: Provider[] } | null = null;

export function providers(config: RagConfig): Provider[] {
	const key = JSON.stringify([config.groqApiKey, config.geminiApiKey, config.openrouterApiKey, config.models]);
	if (cached?.key === key) return cached.providers;

	const list: Provider[] = [];
	const client = (apiKey: string, baseURL: string) => new OpenAI({ apiKey, baseURL, timeout: TIMEOUT_MS, maxRetries: 0 });

	// One entry per model: each has its own free quota, and all are tried in order.
	if (config.groqApiKey) {
		const groq = client(config.groqApiKey, "https://api.groq.com/openai/v1");
		for (const model of config.models.groq) {
			list.push({ name: "groq", model, client: groq, extra: model.includes("gpt-oss") ? { reasoning_effort: "low" } : undefined });
		}
	}
	if (config.geminiApiKey) {
		const gemini = client(config.geminiApiKey, "https://generativelanguage.googleapis.com/v1beta/openai/");
		for (const model of config.models.gemini) list.push({ name: "gemini", model, client: gemini });
	}
	if (config.openrouterApiKey) {
		const openrouter = client(config.openrouterApiKey, "https://openrouter.ai/api/v1");
		for (const model of config.models.openrouter) list.push({ name: "openrouter", model, client: openrouter });
	}
	cached = { key, providers: list };
	return list;
}

export interface CompletionRequest {
	messages: ChatCompletionMessageParam[];
	maxTokens: number;
	temperature?: number;
	tools?: ChatCompletionTool[];
	toolChoice?: "auto" | "required"; // required = the model must call a tool this turn
	json?: boolean; // ask for a JSON object (used by the eval judge)
	prefer?: Provider["name"]; // try this provider first (the eval judge uses Gemini to save Groq's quota)
}

function ordered(config: RagConfig, prefer?: Provider["name"]): Provider[] {
	const all = providers(config);
	return prefer ? [...all.filter((p) => p.name === prefer), ...all.filter((p) => p.name !== prefer)] : all;
}

export interface CompletionResult {
	provider: Provider["name"];
	model: string;
	message: ChatCompletionMessage;
	usage?: { input: number; output: number };
	errors: string[]; // providers that failed before this one answered
}

export class AllProvidersFailedError extends Error {
	readonly errors: string[];
	readonly retryAfterMs: number; // shortest "try again in" any rate-limited provider asked for
	constructor(errors: string[], retryAfterMs = Infinity) {
		super(errors.length ? `All LLM providers failed: ${errors.join(" | ")}` : "No LLM provider is configured.");
		this.errors = errors;
		this.retryAfterMs = retryAfterMs;
	}
}

// Rate-limit errors (429) say when to retry: Groq's per-minute token limit often
// frees up within seconds.
function retryAfterMs(error: unknown): number {
	const { status, headers } = error as { status?: number; headers?: Headers };
	if (status !== 429) return Infinity;
	const seconds = Number(headers?.get?.("retry-after"));
	return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Infinity;
}

// Topic 12: if every provider is rate-limited but one frees up within a few
// seconds, wait once and try the whole chain again.
const MAX_RETRY_WAIT_MS = 8000;
async function withOneRetry<T>(attempt: () => Promise<T>): Promise<T> {
	try {
		return await attempt();
	} catch (error) {
		if (!(error instanceof AllProvidersFailedError) || error.retryAfterMs > MAX_RETRY_WAIT_MS) throw error;
		await new Promise((resolve) => setTimeout(resolve, error.retryAfterMs + 250));
		return attempt();
	}
}

const describe = (provider: Provider, error: unknown) => {
	const status = (error as { status?: number }).status;
	const message = error instanceof Error ? error.message : String(error);
	return `${provider.name}/${provider.model}${status ? ` ${status}` : ""}: ${message.slice(0, 160)}`;
};

// Gemini 3 rejects earlier tool calls without a thought_signature. Calls made by
// another provider (Groq, before a fallback) have none, so give them Gemini's
// documented placeholder that skips the check.
function forProvider(provider: Provider, messages: ChatCompletionMessageParam[]): ChatCompletionMessageParam[] {
	if (provider.name !== "gemini") return messages;
	return messages.map((m) => {
		if (m.role !== "assistant" || !m.tool_calls?.length) return m;
		const tool_calls = m.tool_calls.map((c) =>
			"extra_content" in c ? c : { ...c, extra_content: { google: { thought_signature: "skip_thought_signature_validator" } } },
		);
		return { ...m, tool_calls } as ChatCompletionMessageParam;
	});
}

// One complete answer (no streaming). Used for query rewriting, the agent's tool
// loop and the eval judge.
export function complete(config: RagConfig, request: CompletionRequest): Promise<CompletionResult> {
	return withOneRetry(() => completeOnce(config, request));
}

async function completeOnce(config: RagConfig, request: CompletionRequest): Promise<CompletionResult> {
	const errors: string[] = [];
	let wait = Infinity;
	for (const provider of ordered(config, request.prefer)) {
		try {
			const response = await provider.client.chat.completions.create({
				model: provider.model,
				messages: forProvider(provider, request.messages),
				max_tokens: request.maxTokens,
				temperature: request.temperature ?? 0.2,
				...(request.tools ? { tools: request.tools, tool_choice: request.toolChoice ?? "auto" } : {}),
				...(request.json ? { response_format: { type: "json_object" as const } } : {}),
				...provider.extra,
			});
			const message = response.choices[0]?.message;
			if (!message) throw new Error("Empty response");
			return {
				provider: provider.name,
				model: provider.model,
				message,
				usage: response.usage ? { input: response.usage.prompt_tokens, output: response.usage.completion_tokens } : undefined,
				errors,
			};
		} catch (error) {
			errors.push(describe(provider, error));
			wait = Math.min(wait, retryAfterMs(error));
		}
	}
	throw new AllProvidersFailedError(errors, wait);
}

export interface StreamResult {
	provider: Provider["name"];
	model: string;
	text: AsyncGenerator<string>; // the answer, a few words at a time
	errors: string[];
}

// Topic 9: STREAMING. The answer arrives a few words at a time.
// Fallback only works before the first words arrive: once a provider has started
// answering, switching would mix two different answers. So each provider is
// asked to start, and the first one that produces text is used.
export function streamCompletion(config: RagConfig, request: CompletionRequest): Promise<StreamResult> {
	return withOneRetry(() => streamOnce(config, request));
}

async function streamOnce(config: RagConfig, request: CompletionRequest): Promise<StreamResult> {
	const errors: string[] = [];
	let wait = Infinity;
	for (const provider of ordered(config, request.prefer)) {
		try {
			const stream = await provider.client.chat.completions.create({
				model: provider.model,
				messages: request.messages,
				max_tokens: request.maxTokens,
				temperature: request.temperature ?? 0.3,
				stream: true,
				...provider.extra,
			});
			const iterator = stream[Symbol.asyncIterator]();

			// Wait for the first piece of text (skipping empty "role" chunks).
			let first: string | null = null;
			while (first === null) {
				const next = await iterator.next();
				if (next.done) break;
				const delta = next.value.choices[0]?.delta?.content;
				if (delta) first = delta;
			}
			if (first === null) throw new Error("Empty answer");

			async function* text() {
				yield first as string;
				while (true) {
					const next = await iterator.next();
					if (next.done) return;
					const delta = next.value.choices[0]?.delta?.content;
					if (delta) yield delta;
				}
			}
			return { provider: provider.name, model: provider.model, text: text(), errors };
		} catch (error) {
			errors.push(describe(provider, error));
			wait = Math.min(wait, retryAfterMs(error));
		}
	}
	throw new AllProvidersFailedError(errors, wait);
}
