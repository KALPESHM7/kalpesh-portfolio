import type { APIRoute } from "astro";
import { getArticle, updateArticle } from "../../../../lib/agent/articles";
import { ArticleConflictError, removeArticle } from "../../../../lib/agent/run";
import { getAgentConfig } from "../../../../lib/server/agent";
import { isAdmin, unauthorized } from "../../../../lib/server/auth";
import { errorResponse, noStore } from "../../../../lib/server/respond";
import { database } from "../../../../lib/rag/store";
import { isHttpUrl } from "../../../../lib/learning-logs";

export const prerender = false;

const articleId = (value: string | undefined) => {
	const id = Number(value);
	return Number.isInteger(id) && id > 0 ? id : null;
};

export const GET: APIRoute = async ({ params, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	const id = articleId(params.id);
	if (!id) return Response.json({ error: "Bad id." }, { status: 400 });
	try {
		const article = await getArticle(database(getAgentConfig().rag), id);
		return article ? Response.json(article, { headers: noStore }) : Response.json({ error: "Not found." }, { status: 404 });
	} catch (error) {
		return errorResponse(error, "GET /api/admin/articles/[id]");
	}
};

// Save the Medium link after you import the article on Medium.
export const PATCH: APIRoute = async ({ params, request, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	const id = articleId(params.id);
	if (!id) return Response.json({ error: "Bad id." }, { status: 400 });
	try {
		const body = await request.json().catch(() => ({}));
		const mediumUrl = typeof body.medium_url === "string" ? body.medium_url.trim() : "";
		if (mediumUrl && (!isHttpUrl(mediumUrl) || mediumUrl.length > 500)) return Response.json({ error: "Enter the full Medium link (https://...)." }, { status: 400 });
		const sql = database(getAgentConfig().rag);
		await updateArticle(sql, id, { medium_url: mediumUrl || null });
		return Response.json(await getArticle(sql, id), { headers: noStore });
	} catch (error) {
		return errorResponse(error, "PATCH /api/admin/articles/[id]");
	}
};

export const DELETE: APIRoute = async ({ params, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	const id = articleId(params.id);
	if (!id) return Response.json({ error: "Bad id." }, { status: 400 });
	try {
		await removeArticle(getAgentConfig(), id);
		return new Response(null, { status: 204 });
	} catch (error) {
		if (error instanceof ArticleConflictError) return Response.json({ error: error.message }, { status: 409 });
		return errorResponse(error, "DELETE /api/admin/articles/[id]");
	}
};
