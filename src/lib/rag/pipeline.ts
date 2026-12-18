// The chatbot pipeline (see docs/chatbot/architecture.png).
//
// CLASSIC mode (phases 1-3), a fixed sequence:
//   ② rewrite follow-up → ③ hybrid search → "relevant notes found?" → ④ build prompt → ⑤ LLM → ⑥ answer + citations
//
// AGENTIC mode (phase 4): the LLM gets tools (search_logs, list_logs, get_log)
// and decides itself when and how to search, e.g. with date or tag filters.
//
// ① (safety checks and rate limits) happens in the API route before this runs.

import { LOG_TYPES, type LearningLog, type LogType } from "../learning-logs.ts";
import { chunkLog } from "./chunking.ts";
import type { RagConfig } from "./config.ts";
import { embedTexts } from "./embeddings.ts";
import type { ChatMessage } from "./guard.ts";
import { complete, streamCompletion, type ChatCompletionMessageParam, type ChatCompletionTool } from "./llm.ts";
import {
	ABSTAIN_PHRASE,
	agentSystemPrompt,
	citedSources,
	normalizeCitations,
	classicSystemPrompt,
	formatNotes,
	groupHitsByLog,
	rewriteMessages,
	type NumberedNote,
	type Source,
} from "./prompt.ts";
import {
	getLogForChat,
	hybridSearch,
	isRelevant,
	listLogsForChat,
	type SearchFilters,
	type SearchHit,
	type Sql,
} from "./store.ts";
import type { Trace } from "./tracing.ts";

const ANSWER_MAX_TOKENS = 700; // topic 11: limit answer length (gpt-oss also spends some on "thinking")

export interface ChatRequest {
	config: RagConfig;
	sql: Sql;
	question: string;
	history: ChatMessage[];
	trace: Trace;
	onDelta?: (text: string) => void; // topic 9: called for each streamed piece of the answer
	mode?: RagConfig["mode"];
}

export interface ChatResult {
	mode: RagConfig["mode"];
	answer: string;
	sources: Source[]; // only the ones the answer cited
	abstained: boolean;
	searchQueries: string[];
	hits: SearchHit[]; // everything retrieval returned (for evals and traces)
	notes: NumberedNote[]; // what was given to the LLM
	provider: string;
	model: string;
}

export function runChat(request: ChatRequest): Promise<ChatResult> {
	return (request.mode ?? request.config.mode) === "agentic" ? runAgentic(request) : runClassic(request);
}

const isAbstain = (answer: string) => answer.trim().slice(0, 80).includes(ABSTAIN_PHRASE.slice(0, -1));
const summarizeHits = (hits: SearchHit[]) =>
	hits.map((h) => ({
		log: h.title,
		kind: h.kind,
		similarity: h.similarity === null ? null : Number(h.similarity.toFixed(3)),
		semantic_rank: h.semantic_rank,
		keyword_rank: h.keyword_rank,
		relevant: isRelevant(h),
	}));

// ---------------------------------------------------------------------------
// Retrieval (topics 3, 7): embed the query, run hybrid search, keep relevant hits.
// ---------------------------------------------------------------------------
export async function retrieve(config: RagConfig, sql: Sql, query: string, trace: Trace, filters?: SearchFilters) {
	const [vector] = await trace.step("embed-query", query, () => embedTexts([query], "query", config), () => ({
		metadata: { model: config.models.embedding },
	}));
	const hits = await trace.step("hybrid-search", { query, filters }, () => hybridSearch(sql, query, vector, { filters }), (result) => ({
		output: summarizeHits(result),
	}));
	return { hits, relevant: hits.filter(isRelevant) };
}

// ---------------------------------------------------------------------------
// Topic 10: query rewriting (only needed for follow-up questions).
// ---------------------------------------------------------------------------
async function rewriteQuery(config: RagConfig, question: string, history: ChatMessage[], trace: Trace): Promise<string> {
	if (!history.length) return question;
	const startTime = new Date();
	try {
		const result = await complete(config, { messages: rewriteMessages(history, question), maxTokens: 300, temperature: 0 });
		const query = (result.message.content ?? "").trim().replace(/^["']|["']$/g, "").slice(0, 300);
		trace.record({
			type: "generation", name: "query-rewriting", startTime, endTime: new Date(),
			input: question, output: query, model: `${result.provider}/${result.model}`, usage: result.usage,
		});
		return query || question;
	} catch (error) {
		// Not fatal: search with the original question instead.
		trace.record({ type: "span", name: "query-rewriting", startTime, endTime: new Date(), input: question, output: String(error), level: "WARNING" });
		return question;
	}
}

// ---------------------------------------------------------------------------
// CLASSIC RAG
// ---------------------------------------------------------------------------
async function runClassic({ config, sql, question, history, trace, onDelta }: ChatRequest): Promise<ChatResult> {
	const searchQuery = await rewriteQuery(config, question, history, trace);
	const { hits, relevant } = await retrieve(config, sql, searchQuery, trace);

	// "Relevant notes found?" If not, the LLM still answers from the PROFILE
	// (contact, skills...) or abstains (rule 1 in the prompt).
	const notes = groupHitsByLog(relevant);

	// Topic 8: context engineering. Rules + profile + numbered notes, then the recent chat.
	const messages: ChatCompletionMessageParam[] = [
		{ role: "system", content: classicSystemPrompt(notes) },
		...history.map((m) => ({ role: m.role, content: m.content })),
		{ role: "user", content: question },
	];

	const startTime = new Date();
	const stream = await streamCompletion(config, { messages, maxTokens: ANSWER_MAX_TOKENS });
	let answer = "";
	for await (const raw of stream.text) {
		const piece = normalizeCitations(raw);
		answer += piece;
		onDelta?.(piece);
	}
	trace.record({
		type: "generation", name: "answer", startTime, endTime: new Date(),
		input: messages, output: answer, model: `${stream.provider}/${stream.model}`,
		metadata: { failedProviders: stream.errors },
	});

	return {
		mode: "classic",
		answer,
		sources: citedSources(answer, notes, isAbstain(answer)),
		abstained: isAbstain(answer),
		searchQueries: [searchQuery],
		hits,
		notes,
		provider: stream.provider,
		model: stream.model,
	};
}

// ---------------------------------------------------------------------------
// AGENTIC RAG (phase 4, topics 15 and 16)
// ---------------------------------------------------------------------------
const MAX_TOOL_ROUNDS = 4;

const DATE = { type: "string", description: "Date as YYYY-MM-DD" };
const FILTER_PROPERTIES = {
	// Filters are optional; models like to add them "just in case", which hides logs.
	from_date: { ...DATE, description: "Optional. Only logs on or after this date (YYYY-MM-DD). Use only for date questions." },
	to_date: { ...DATE, description: "Optional. Only logs on or before this date (YYYY-MM-DD). Use only for date questions." },
	log_types: {
		type: "array",
		items: { type: "string", enum: [...LOG_TYPES] },
		description: "Optional. Leave out unless the visitor asks for recaps (weekly/monthly) or daily notes (single/daily).",
	},
	tags: { type: "array", items: { type: "string" }, description: "Optional. Leave out unless the visitor names a tag. Lowercase, e.g. aws, docker" },
};

// Topic 15: tool definitions (name + description + JSON schema of the arguments).
const TOOLS: ChatCompletionTool[] = [
	{
		type: "function",
		function: {
			name: "search_logs",
			description: "Search Kalpesh's learning logs by meaning and keywords. Returns the most relevant excerpts, numbered for citation.",
			parameters: {
				type: "object",
				properties: { query: { type: "string", description: "What to search for" }, ...FILTER_PROPERTIES },
				required: ["query"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "list_logs",
			description: "List learning logs by date, type or tags (newest first), without a topic search. Good for 'what did he learn last week' or 'latest recaps'.",
			parameters: { type: "object", properties: { ...FILTER_PROPERTIES } },
		},
	},
	{
		type: "function",
		function: {
			name: "get_log",
			description: "Read one learning log in full by its id.",
			parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
		},
	},
];

// Topic 15: never trust tool arguments blindly; validate and clamp them.
function parseFilters(args: Record<string, unknown>): SearchFilters {
	const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
	const types = Array.isArray(args.log_types)
		? args.log_types.filter((t): t is LogType => LOG_TYPES.includes(t as LogType))
		: undefined;
	const tags = Array.isArray(args.tags)
		? args.tags.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase().slice(0, 30)).slice(0, 8)
		: undefined;
	return { fromDate: date(args.from_date), toDate: date(args.to_date), logTypes: types, tags };
}

function fullLogText(log: LearningLog): string {
	return chunkLog(log).map((c) => c.content.split("\n").slice(1).join("\n")).join("\n");
}

async function runAgentic({ config, sql, question, history, trace, onDelta }: ChatRequest): Promise<ChatResult> {
	const sources: NumberedNote[] = []; // every log the tools returned, numbered in order
	const allHits: SearchHit[] = [];
	const searchQueries: string[] = [];

	const numberFor = (log: { id: number; title: string; log_date: string; log_type: string }) => {
		let note = sources.find((s) => s.log_id === log.id);
		if (!note) {
			note = { n: sources.length + 1, log_id: log.id, title: log.title, log_date: log.log_date, log_type: log.log_type, excerpts: [] };
			sources.push(note);
		}
		return note;
	};

	// Topic 15: the tool implementations.
	async function runTool(name: string, rawArgs: string): Promise<string> {
		let args: Record<string, unknown>;
		try {
			args = JSON.parse(rawArgs || "{}");
		} catch {
			return "Error: arguments were not valid JSON.";
		}
		if (name === "search_logs") {
			const query = typeof args.query === "string" ? args.query.slice(0, 300) : "";
			if (!query) return "Error: query is required.";
			searchQueries.push(query);
			const filters = parseFilters(args);
			let { hits, relevant } = await retrieve(config, sql, query, trace, filters);
			let note = "";
			// Filters found nothing: search again without them rather than wrongly abstaining.
			if (!relevant.length && Object.values(filters).some((v) => v !== undefined)) {
				({ hits, relevant } = await retrieve(config, sql, query, trace));
				if (relevant.length) note = "(Nothing matched those filters; these results are without filters.)\n";
			}
			allHits.push(...hits);
			const grouped = groupHitsByLog(relevant).map((g) => {
				const note = numberFor({ id: g.log_id, title: g.title, log_date: g.log_date, log_type: g.log_type });
				note.excerpts.push(...g.excerpts);
				return { ...g, n: note.n };
			});
			return grouped.length ? note + formatNotes(grouped) : "No relevant learning logs found.";
		}
		if (name === "list_logs") {
			const logs = await listLogsForChat(sql, parseFilters(args));
			if (!logs.length) return "No learning logs match these filters.";
			return logs
				.map((log) => `[${numberFor(log).n}] id=${log.id} · ${log.title} (${log.log_type}, ${log.log_date})${log.tags.length ? ` · tags: ${log.tags.join(", ")}` : ""}`)
				.join("\n");
		}
		if (name === "get_log") {
			const id = Number(args.id);
			if (!Number.isInteger(id) || id <= 0) return "Error: id must be a positive integer.";
			const log = await getLogForChat(sql, id);
			if (!log) return `No learning log with id ${id}.`;
			const note = numberFor(log);
			return `[${note.n}] ${log.title} (${log.log_type}, ${log.log_date})\n${fullLogText(log)}`;
		}
		return `Error: unknown tool ${name}.`;
	}

	const messages: ChatCompletionMessageParam[] = [
		{ role: "system", content: agentSystemPrompt() },
		...history.map((m) => ({ role: m.role, content: m.content })),
		{ role: "user", content: question },
	];

	// Topic 15: the TOOL LOOP. Ask the model; if it requests tools, run them and
	// send the results back; repeat until it answers (or the round limit is hit).
	let answer = "";
	let provider = "";
	let model = "";
	for (let round = 0; round <= MAX_TOOL_ROUNDS && !answer; round++) {
		const lastRound = round === MAX_TOOL_ROUNDS;
		const startTime = new Date();
		const result = await complete(config, {
			messages: lastRound ? [...messages, { role: "user", content: "Answer now using what you found." }] : messages,
			maxTokens: ANSWER_MAX_TOKENS,
			tools: lastRound ? undefined : TOOLS,
			// Round 1 must search: small models otherwise skip the tools and abstain.
			toolChoice: round === 0 ? "required" : "auto",
		});
		provider = result.provider;
		model = result.model;
		const toolCalls = (result.message.tool_calls ?? []).filter((c) => c.type === "function");
		trace.record({
			type: "generation", name: `agent-step-${round + 1}`, startTime, endTime: new Date(),
			input: messages.at(-1), model: `${result.provider}/${result.model}`, usage: result.usage,
			output: toolCalls.length ? toolCalls.map((c) => ({ tool: c.function.name, arguments: c.function.arguments })) : result.message.content,
		});

		if (!toolCalls.length) {
			answer = normalizeCitations(result.message.content ?? "").trim();
			break;
		}
		messages.push({
			role: "assistant",
			content: result.message.content ?? "",
			// Keep each call exactly as returned: Gemini adds a thought_signature (in
			// extra_content) that it needs to see again in the next round.
			tool_calls: toolCalls,
		});
		for (const call of toolCalls) {
			const output = await trace.step(`tool:${call.function.name}`, call.function.arguments, () => runTool(call.function.name, call.function.arguments), (out) => ({ output: out }));
			messages.push({ role: "tool", tool_call_id: call.id, content: output.slice(0, 6000) });
		}
	}
	if (!answer) answer = `${ABSTAIN_PHRASE}`;

	// The agent's answer arrives in one piece; send it to the browser in small
	// pieces so it still appears word by word.
	for (const piece of answer.match(/\S+\s*/g) ?? [answer]) onDelta?.(piece);

	return {
		mode: "agentic",
		answer,
		sources: citedSources(answer, sources, isAbstain(answer)),
		abstained: isAbstain(answer),
		searchQueries,
		hits: allHits,
		notes: sources,
		provider,
		model,
	};
}
