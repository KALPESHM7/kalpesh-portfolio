// GET /api/admin/chat: chatbot status and the "gaps" list for the admin page.
import type { APIRoute } from "astro";
import { missingChatSettings } from "../../../../lib/rag/config";
import { listGaps } from "../../../../lib/rag/guard";
import { countChunks, logsNeedingIndex } from "../../../../lib/rag/store";
import { isAdmin, unauthorized } from "../../../../lib/server/auth";
import { getRag } from "../../../../lib/server/rag";
import { errorResponse, noStore } from "../../../../lib/server/respond";

export const prerender = false;

export const GET: APIRoute = async ({ cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	try {
		const { config, sql } = getRag();
		const [needsIndex, gaps, chunks] = await Promise.all([
			logsNeedingIndex(sql, config),
			listGaps(sql),
			countChunks(sql),
		]);
		return Response.json(
			{
				missingSettings: missingChatSettings(config),
				mode: config.mode,
				tracing: Boolean(config.langfuse),
				chunks,
				needsIndex: needsIndex.map((log) => ({ id: log.id, title: log.title })),
				gaps,
			},
			{ headers: noStore },
		);
	} catch (error) {
		return errorResponse(error, "GET /api/admin/chat");
	}
};
