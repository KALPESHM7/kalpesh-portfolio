// Bridges the chatbot library (src/lib/rag/, plain TypeScript) to Astro's env.
import * as env from "astro:env/server";
import { ragConfig } from "../rag/config";
import type { LearningLog } from "../learning-logs";
import { database, indexLog } from "../rag/store";

export function getRagConfig() {
	return ragConfig({
		DATABASE_URL: env.DATABASE_URL,
		GEMINI_API_KEY: env.GEMINI_API_KEY,
		GROQ_API_KEY: env.GROQ_API_KEY,
		OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
		LANGFUSE_PUBLIC_KEY: env.LANGFUSE_PUBLIC_KEY,
		LANGFUSE_SECRET_KEY: env.LANGFUSE_SECRET_KEY,
		LANGFUSE_BASE_URL: env.LANGFUSE_BASE_URL,
		CHAT_MODE: env.CHAT_MODE,
		EMBEDDING_MODEL: env.EMBEDDING_MODEL,
		GROQ_MODEL: env.GROQ_MODEL,
		GEMINI_MODEL: env.GEMINI_MODEL,
		OPENROUTER_MODEL: env.OPENROUTER_MODEL,
		CHAT_LIMIT_PER_HOUR: env.CHAT_LIMIT_PER_HOUR,
		CHAT_LIMIT_PER_DAY: env.CHAT_LIMIT_PER_DAY,
		CHAT_LIMIT_GLOBAL_PER_DAY: env.CHAT_LIMIT_GLOBAL_PER_DAY,
	});
}

export function getRag() {
	const config = getRagConfig();
	return { config, sql: database(config) };
}

// Topic 5: keep the chatbot's index in sync. Called right after a log is saved.
// A failure here never loses the log: it's saved already, and `npm run rag:index`
// (or "Re-index all" on the admin page) can index it later.
export async function indexLogSafely(log: LearningLog): Promise<{ indexed: boolean; error?: string }> {
	const { config, sql } = getRag();
	if (!config.geminiApiKey) return { indexed: false, error: "GEMINI_API_KEY is not set, so the chatbot can't index this entry yet." };
	try {
		await indexLog(sql, config, log);
		return { indexed: true };
	} catch (error) {
		console.error("Chatbot indexing failed for log", log.id, error);
		return { indexed: false, error: error instanceof Error ? error.message : String(error) };
	}
}
