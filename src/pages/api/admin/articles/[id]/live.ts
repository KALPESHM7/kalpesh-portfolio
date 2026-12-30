// Is this article reachable on the public site? Medium's import fetches the public
// link, so it fails until the article (and this feature) is deployed there.
import type { APIRoute } from "astro";
import { getArticle } from "../../../../../lib/agent/articles";
import { articleUrl, getAgentConfig } from "../../../../../lib/server/agent";
import { isAdmin, unauthorized } from "../../../../../lib/server/auth";
import { errorResponse, noStore } from "../../../../../lib/server/respond";
import { database } from "../../../../../lib/rag/store";

export const prerender = false;

export const GET: APIRoute = async ({ params, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	const id = Number(params.id);
	if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad id." }, { status: 400 });
	try {
		const article = await getArticle(database(getAgentConfig().rag), id);
		if (!article?.slug) return Response.json({ error: "Not found." }, { status: 404 });
		const url = articleUrl(article.slug);
		let status = 0;
		try {
			const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(6000) });
			status = res.status;
			await res.body?.cancel();
		} catch {
			// unreachable or timed out
		}
		return Response.json({ url, live: status === 200, status }, { headers: noStore });
	} catch (error) {
		return errorResponse(error, "GET /api/admin/articles/[id]/live");
	}
};
