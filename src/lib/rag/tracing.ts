// Topic 14: Observability with Langfuse.
//
// Every chat request becomes one TRACE in Langfuse. Each step inside it (query
// rewriting, search, the LLM answer) is recorded as a SPAN or a GENERATION (an
// LLM call), with its input, output, timing and model. In the Langfuse dashboard
// you can open any question and see exactly which notes were found and why the
// answer came out the way it did.
//
// This uses Langfuse's public HTTP ingestion API directly (no SDK), and does
// nothing at all when the LANGFUSE_* keys are not set.

import { randomUUID } from "node:crypto";
import type { RagConfig } from "./config.ts";

interface Observation {
	type: "span" | "generation";
	name: string;
	startTime: Date;
	endTime: Date;
	input?: unknown;
	output?: unknown;
	model?: string;
	usage?: { input: number; output: number };
	metadata?: Record<string, unknown>;
	level?: "DEFAULT" | "WARNING" | "ERROR";
}

export class Trace {
	readonly id = randomUUID();
	private readonly observations: Observation[] = [];
	private readonly startTime = new Date();
	private readonly config: RagConfig["langfuse"];
	private readonly name: string;
	private readonly input: unknown;
	private readonly tags: string[];
	private readonly sessionId?: string;

	// sessionId groups several traces in Langfuse (e.g. every run of one article).
	constructor(config: RagConfig, name: string, input: unknown, tags: string[] = [], sessionId?: string) {
		this.config = config.langfuse;
		this.name = name;
		this.input = input;
		this.tags = tags;
		this.sessionId = sessionId;
	}

	get enabled() {
		return Boolean(this.config);
	}

	// Times a step and records it, including failures.
	async step<T>(
		name: string,
		input: unknown,
		run: () => Promise<T>,
		describe?: (result: T) => Partial<Pick<Observation, "output" | "model" | "usage" | "metadata" | "type">>,
	): Promise<T> {
		const startTime = new Date();
		try {
			const result = await run();
			this.observations.push({ type: "span", name, startTime, endTime: new Date(), input, ...describe?.(result) });
			return result;
		} catch (error) {
			this.observations.push({ type: "span", name, startTime, endTime: new Date(), input, level: "ERROR", output: String(error) });
			throw error;
		}
	}

	record(observation: Observation) {
		this.observations.push(observation);
	}

	// Sends everything to Langfuse in one request. Never throws: tracing must not break the chat.
	async flush(output: unknown, metadata: Record<string, unknown> = {}) {
		if (!this.config) return;
		const now = new Date().toISOString();
		const event = (type: string, body: Record<string, unknown>) => ({ id: randomUUID(), type, timestamp: now, body });
		const batch = [
			event("trace-create", {
				id: this.id,
				name: this.name,
				timestamp: this.startTime.toISOString(),
				input: this.input,
				output,
				metadata,
				tags: this.tags,
				sessionId: this.sessionId,
			}),
			...this.observations.map((o) =>
				event(o.type === "generation" ? "generation-create" : "span-create", {
					id: randomUUID(),
					traceId: this.id,
					name: o.name,
					startTime: o.startTime.toISOString(),
					endTime: o.endTime.toISOString(),
					input: o.input,
					output: o.output,
					metadata: o.metadata,
					level: o.level,
					...(o.type === "generation"
						? { model: o.model, usageDetails: o.usage ? { input: o.usage.input, output: o.usage.output } : undefined }
						: {}),
				}),
			),
		];
		try {
			const response = await fetch(`${this.config.baseUrl}/api/public/ingestion`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Authorization: basicAuth(this.config) },
				body: JSON.stringify({ batch }),
				signal: AbortSignal.timeout(5_000),
			});
			if (!response.ok) console.error("Langfuse ingestion failed", response.status, (await response.text()).slice(0, 300));
		} catch (error) {
			console.error("Langfuse ingestion failed", error);
		}
	}
}

const basicAuth = (c: NonNullable<RagConfig["langfuse"]>) =>
	`Basic ${Buffer.from(`${c.publicKey}:${c.secretKey}`).toString("base64")}`;

// Topic 13: user feedback (👍 / 👎 in the chat) stored as a score on the trace.
export async function sendFeedback(config: RagConfig, traceId: string, helpful: boolean): Promise<void> {
	if (!config.langfuse) return;
	const response = await fetch(`${config.langfuse.baseUrl}/api/public/scores`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Authorization: basicAuth(config.langfuse) },
		body: JSON.stringify({ traceId, name: "user-feedback", value: helpful ? 1 : 0, dataType: "BOOLEAN" }),
		signal: AbortSignal.timeout(5_000),
	});
	if (!response.ok) throw new Error(`Langfuse score failed (${response.status})`);
}
