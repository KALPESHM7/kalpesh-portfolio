// POST /api/admin/chat/reindex: (re)build the chatbot's search index.
// ?all=1 re-indexes every log; otherwise only logs that are new, edited or stale.
import type { APIRoute } from "astro";
import { indexLog, logsNeedingIndex } from "../../../../lib/rag/store";
import { isAdmin, unauthorized } from "../../../../lib/server/auth";
import { getRag } from "../../../../lib/server/rag";
import { errorResponse, noStore } from "../../../../lib/server/respond";

export const prerender = false;

export const POST: APIRoute = async ({ cookies, url }) => {
	if (!isAdmin(cookies)) return unauthorized();
	try {
		const { config, sql } = getRag();
		if (!config.geminiApiKey) return Response.json({ error: "GEMINI_API_KEY is not set." }, { status: 400 });
		const logs = await logsNeedingIndex(sql, config, url.searchParams.get("all") === "1");
		let indexed = 0;
		const failed: string[] = [];
		for (const log of logs) {
			try {
				await indexLog(sql, config, log);
				indexed++;
			} catch (error) {
				failed.push(`${log.title}: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		return Response.json({ indexed, failed }, { headers: noStore });
	} catch (error) {
		return errorResponse(error, "POST /api/admin/chat/reindex");
	}
};
