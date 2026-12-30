// Chatbot settings, read from environment variables.
//
// Everything in src/lib/rag/ is plain TypeScript with no Astro imports, so the
// same code runs inside the Vercel API routes AND in the node scripts
// (npm run rag:index, npm run eval). That's why imports use explicit ".ts".

export type ChatMode = "classic" | "agentic";

export interface RagConfig {
	databaseUrl: string;
	geminiApiKey?: string;
	groqApiKey?: string;
	openrouterApiKey?: string;
	// Each provider can list several models; every model has its own free quota,
	// and the fallback chain tries them in order (see llm.ts).
	models: {
		embedding: string;
		groq: string[];
		gemini: string[];
		openrouter: string[];
	};
	// classic = search once, then answer (phase 1-3). agentic = the LLM calls search tools itself (phase 4).
	mode: ChatMode;
	langfuse?: { publicKey: string; secretKey: string; baseUrl: string };
	// Topic 12: rate limits protect the free tiers.
	limits: { perHour: number; perDay: number; globalPerDay: number };
}

// Model names change over time. Override any of them in .env without touching code;
// lists are comma-separated, e.g. GROQ_MODEL=openai/gpt-oss-120b,openai/gpt-oss-20b
// Checked 2026-12-18: Groq free tier = 100 requests/day and 8,000 tokens/minute PER MODEL,
// so two Groq models double the quota. gemini-2.5-flash is no longer offered to new
// accounts; gemini-3.5-flash-lite is fast (~1 s) and supports tools and JSON mode.
export const DEFAULT_MODELS = {
	embedding: "gemini-embedding-001",
	groq: "openai/gpt-oss-120b,openai/gpt-oss-20b",
	gemini: "gemini-3.5-flash-lite",
	openrouter: "meta-llama/llama-3.3-70b-instruct:free",
};

const list = (value: string) => value.split(",").map((s) => s.trim()).filter(Boolean);

// Topic 3: embedding size. 768 numbers per chunk (Gemini can return up to 3072; 768 is plenty for short notes).
export const EMBEDDING_DIMENSIONS = 768;

const number = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function ragConfig(env: Record<string, string | undefined>): RagConfig {
	const langfuseBaseUrl = env.LANGFUSE_BASE_URL || "https://cloud.langfuse.com";
	return {
		databaseUrl: env.DATABASE_URL ?? "",
		geminiApiKey: env.GEMINI_API_KEY || undefined,
		groqApiKey: env.GROQ_API_KEY || undefined,
		openrouterApiKey: env.OPENROUTER_API_KEY || undefined,
		models: {
			embedding: env.EMBEDDING_MODEL || DEFAULT_MODELS.embedding,
			groq: list(env.GROQ_MODEL || DEFAULT_MODELS.groq),
			gemini: list(env.GEMINI_MODEL || DEFAULT_MODELS.gemini),
			openrouter: list(env.OPENROUTER_MODEL || DEFAULT_MODELS.openrouter),
		},
		mode: env.CHAT_MODE === "agentic" ? "agentic" : "classic",
		langfuse:
			env.LANGFUSE_PUBLIC_KEY && env.LANGFUSE_SECRET_KEY
				? { publicKey: env.LANGFUSE_PUBLIC_KEY, secretKey: env.LANGFUSE_SECRET_KEY, baseUrl: langfuseBaseUrl.replace(/\/$/, "") }
				: undefined,
		limits: {
			perHour: number(env.CHAT_LIMIT_PER_HOUR, 15),
			perDay: number(env.CHAT_LIMIT_PER_DAY, 40),
			globalPerDay: number(env.CHAT_LIMIT_GLOBAL_PER_DAY, 500),
		},
	};
}

// Embeddings need Gemini; answers need at least one LLM provider.
export function missingChatSettings(config: RagConfig): string[] {
	const missing: string[] = [];
	if (!config.databaseUrl) missing.push("DATABASE_URL");
	if (!config.geminiApiKey) missing.push("GEMINI_API_KEY");
	if (!config.groqApiKey && !config.geminiApiKey && !config.openrouterApiKey) missing.push("GROQ_API_KEY");
	return missing;
}
