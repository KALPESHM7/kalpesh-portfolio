import type { APIRoute } from "astro";
import { listLogs } from "../../lib/server/db";
import { publishedSlugsByLog } from "../../lib/agent/articles";
import { getRag } from "../../lib/server/rag";

export const prerender = false;

// Public, read-only list of learning logs.
// Vercel's CDN caches it for 60 s, so visitors rarely wake the database;
// a newly saved entry shows up on the public page within about a minute.
export const GET: APIRoute = async () => {
	try {
		const logs = await listLogs();
		// Link each card to its published article, if any. Never fail the list over it.
		const slugs = await publishedSlugsByLog(getRag().sql).catch((error) => {
			console.error("Article links failed", error);
			return new Map<number, string>();
		});
		return Response.json(logs.map((log) => ({ ...log, article_slug: slugs.get(log.id) ?? null })), {
			headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=600" },
		});
	} catch (error) {
		console.error("GET /api/logs failed", error);
		return Response.json({ error: "Could not load learning logs." }, { status: 500 });
	}
};
