// Bridges the article agent (src/lib/agent/, plain TypeScript) to Astro's env.
import * as env from "astro:env/server";
import { agentConfig, type AgentConfig } from "../agent/config";
import { getRagConfig } from "./rag";

// The public address of the site (astro.config.mjs → site). Article links,
// canonical URLs and LinkedIn posts always use it, even when testing locally.
export const SITE_URL = (import.meta.env.SITE ?? "http://localhost:4321").replace(/\/$/, "");

export function getAgentConfig(): AgentConfig {
	const config = agentConfig(
		{ LINKEDIN_CLIENT_ID: env.LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET: env.LINKEDIN_CLIENT_SECRET, LINKEDIN_API_VERSION: env.LINKEDIN_API_VERSION },
		SITE_URL,
	);
	return { ...config, rag: getRagConfig() };
}

export function articleUrl(slug: string): string {
	return `${SITE_URL}/articles/${slug}`;
}
