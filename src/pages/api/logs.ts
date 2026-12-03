import type { APIRoute } from "astro";
import { listLogs } from "../../lib/server/db";

export const prerender = false;

// Public, read-only list of learning logs.
// Vercel's CDN caches it for 60 s, so visitors rarely wake the database;
// a newly saved entry shows up on the public page within about a minute.
export const GET: APIRoute = async () => {
	try {
		const logs = await listLogs();
		return Response.json(logs, {
			headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=600" },
		});
	} catch (error) {
		console.error("GET /api/logs failed", error);
		return Response.json({ error: "Could not load learning logs." }, { status: 500 });
	}
};
