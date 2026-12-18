// Topics 11 and 12: input guardrails, rate limiting, and the "gaps" list.

import { createHash } from "node:crypto";
import type { RagConfig } from "./config.ts";
import type { Sql } from "./store.ts";

export interface ChatMessage {
	role: "user" | "assistant";
	content: string;
}

// ---------------------------------------------------------------------------
// Topic 11: input guardrails. Reject anything that isn't a short, normal chat.
// ---------------------------------------------------------------------------
export const MAX_QUESTION_CHARS = 500;
const MAX_HISTORY_MESSAGES = 6; // topic 10: short-term memory window
const MAX_HISTORY_CHARS = 1500;

export class InputError extends Error {}

export function parseChatInput(body: unknown): { question: string; history: ChatMessage[] } {
	const messages = (body as { messages?: unknown })?.messages;
	if (!Array.isArray(messages) || !messages.length) throw new InputError("Send at least one message.");

	const clean: ChatMessage[] = messages.slice(-(MAX_HISTORY_MESSAGES + 1)).map((m) => {
		const role = (m as ChatMessage)?.role;
		const content = (m as ChatMessage)?.content;
		if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
			throw new InputError("Invalid message format.");
		}
		// Strip control characters; keep newlines and tabs.
		return { role, content: content.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, MAX_HISTORY_CHARS) };
	});

	const last = clean.at(-1)!;
	if (last.role !== "user") throw new InputError("The last message must be a question.");
	if (!last.content) throw new InputError("Please type a question.");
	if (last.content.length > MAX_QUESTION_CHARS) throw new InputError(`Please keep questions under ${MAX_QUESTION_CHARS} characters.`);

	return { question: last.content, history: clean.slice(0, -1).filter((m) => m.content) };
}

// ---------------------------------------------------------------------------
// Topic 12: rate limiting with fixed windows, counted in Neon.
// Visitors are identified by a one-way hash of their IP address (never stored raw).
// ---------------------------------------------------------------------------
export function hashIp(ip: string, secret: string): string {
	return createHash("sha256").update(`${secret}:${ip}`).digest("hex").slice(0, 32);
}

export interface RateLimitResult {
	allowed: boolean;
	reason?: "hour" | "day" | "global";
}

export async function checkRateLimit(sql: Sql, config: RagConfig, visitor: string): Promise<RateLimitResult> {
	// One statement adds 1 to all three counters and returns the new values.
	const rows = (await sql.query(
		`INSERT INTO chat_usage (bucket, window_start, count) VALUES
			($1, date_trunc('hour', now()), 1),
			($2, date_trunc('day', now()), 1),
			('global', date_trunc('day', now()), 1)
		 ON CONFLICT (bucket, window_start) DO UPDATE SET count = chat_usage.count + 1
		 RETURNING bucket, count`,
		[`hour:${visitor}`, `day:${visitor}`],
	)) as { bucket: string; count: number }[];

	// Old counters are useless; clean up now and then.
	if (Math.random() < 0.02) {
		await sql.query("DELETE FROM chat_usage WHERE window_start < now() - interval '2 days'");
	}

	const count = (prefix: string) => rows.find((r) => r.bucket.startsWith(prefix))?.count ?? 0;
	if (count("global") > config.limits.globalPerDay) return { allowed: false, reason: "global" };
	if (count("day:") > config.limits.perDay) return { allowed: false, reason: "day" };
	if (count("hour:") > config.limits.perHour) return { allowed: false, reason: "hour" };
	return { allowed: true };
}

// ---------------------------------------------------------------------------
// Topic 14: gaps. Questions the bot couldn't answer, so you know what to write about.
// ---------------------------------------------------------------------------
export async function recordGap(sql: Sql, question: string): Promise<void> {
	const key = question.toLowerCase().replace(/\s+/g, " ").replace(/[?!.]+$/, "").trim().slice(0, 300);
	await sql.query(
		`INSERT INTO chat_gaps (question, question_key) VALUES ($1, $2)
		 ON CONFLICT (question_key) DO UPDATE SET times_asked = chat_gaps.times_asked + 1, last_asked = now()`,
		[question.slice(0, 500), key],
	);
}

export interface Gap {
	id: number;
	question: string;
	times_asked: number;
	last_asked: string;
}

export async function listGaps(sql: Sql): Promise<Gap[]> {
	return (await sql.query(
		"SELECT id, question, times_asked, last_asked FROM chat_gaps ORDER BY last_asked DESC LIMIT 200",
	)) as Gap[];
}

export async function deleteGap(sql: Sql, id: number): Promise<boolean> {
	const rows = await sql.query("DELETE FROM chat_gaps WHERE id = $1 RETURNING id", [id]);
	return rows.length > 0;
}
