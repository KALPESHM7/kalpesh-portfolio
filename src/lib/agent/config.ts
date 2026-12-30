// Settings for the article agent. Plain TypeScript (no Astro imports), so the
// eval script can use it too. The Astro side builds it in src/lib/server/agent.ts.

import { ragConfig, type RagConfig } from "../rag/config.ts";

export interface AgentConfig {
	rag: RagConfig; // database, LLM keys and models are shared with the chatbot
	siteUrl: string; // public address used in article links (canonical, LinkedIn, Medium import)
	linkedin?: { clientId: string; clientSecret: string; apiVersion: string };
}

// LinkedIn's REST API needs a version header (YYYYMM). Each version is supported
// for about a year, so by default use the version from two months ago.
// Override with LINKEDIN_API_VERSION if LinkedIn says it's not active.
export function defaultLinkedInVersion(now = new Date()): string {
	const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
	return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function agentConfig(env: Record<string, string | undefined>, siteUrl: string): AgentConfig {
	return {
		rag: ragConfig(env),
		siteUrl: siteUrl.replace(/\/$/, ""),
		linkedin:
			env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET
				? {
						clientId: env.LINKEDIN_CLIENT_ID,
						clientSecret: env.LINKEDIN_CLIENT_SECRET,
						apiVersion: env.LINKEDIN_API_VERSION || defaultLinkedInVersion(),
					}
				: undefined,
	};
}

export function missingAgentSettings(config: AgentConfig): string[] {
	const missing: string[] = [];
	if (!config.rag.databaseUrl) missing.push("DATABASE_URL");
	if (!config.rag.geminiApiKey) missing.push("GEMINI_API_KEY");
	if (!config.rag.groqApiKey && !config.rag.geminiApiKey && !config.rag.openrouterApiKey) missing.push("GROQ_API_KEY");
	return missing;
}
