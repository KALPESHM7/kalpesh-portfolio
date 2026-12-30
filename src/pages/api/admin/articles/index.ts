import type { APIRoute } from "astro";
import { listArticles } from "../../../../lib/agent/articles";
import { missingAgentSettings } from "../../../../lib/agent/config";
import { linkedInStatus } from "../../../../lib/agent/linkedin";
import { startArticle } from "../../../../lib/agent/run";
import { getAgentConfig, SITE_URL } from "../../../../lib/server/agent";
import { isAdmin, unauthorized } from "../../../../lib/server/auth";
import { getLog } from "../../../../lib/server/db";
import { errorResponse, noStore } from "../../../../lib/server/respond";
import { database } from "../../../../lib/rag/store";

export const prerender = false;

// Articles + agent status for the admin page.
export const GET: APIRoute = async ({ cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	try {
		const config = getAgentConfig();
		const missing = missingAgentSettings(config);
		if (missing.length) return Response.json({ missingSettings: missing, articles: [], linkedin: null, siteUrl: SITE_URL }, { headers: noStore });
		const sql = database(config.rag);
		const [articles, linkedin] = await Promise.all([listArticles(sql), linkedInStatus(sql, config)]);
		return Response.json({ missingSettings: [], articles, linkedin, siteUrl: SITE_URL }, { headers: noStore });
	} catch (error) {
		return errorResponse(error, "GET /api/admin/articles");
	}
};

// Start the agent for one learning log. Runs until the draft is ready for
// review (about 15-40 s), then returns the article.
export const POST: APIRoute = async ({ request, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	try {
		const body = await request.json().catch(() => ({}));
		const logId = Number(body.logId);
		if (!Number.isInteger(logId) || logId <= 0) return Response.json({ error: "logId is required." }, { status: 400 });
		const config = getAgentConfig();
		const missing = missingAgentSettings(config);
		if (missing.length) return Response.json({ error: `Add ${missing.join(", ")} first.` }, { status: 503 });
		if (!(await getLog(logId))) return Response.json({ error: "That learning log doesn't exist." }, { status: 404 });
		const article = await startArticle(config, logId, Boolean(body.postToLinkedIn));
		return Response.json(article, { status: 201, headers: noStore });
	} catch (error) {
		return errorResponse(error, "POST /api/admin/articles");
	}
};
