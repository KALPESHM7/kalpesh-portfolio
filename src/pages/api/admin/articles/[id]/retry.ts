// Continue a failed (or stuck) run from its last saved step (the checkpointer makes this possible).
import type { APIRoute } from "astro";
import { ArticleConflictError, retryArticle } from "../../../../../lib/agent/run";
import { getAgentConfig } from "../../../../../lib/server/agent";
import { isAdmin, unauthorized } from "../../../../../lib/server/auth";
import { errorResponse, noStore } from "../../../../../lib/server/respond";

export const prerender = false;

export const POST: APIRoute = async ({ params, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	const id = Number(params.id);
	if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad id." }, { status: 400 });
	try {
		return Response.json(await retryArticle(getAgentConfig(), id), { headers: noStore });
	} catch (error) {
		if (error instanceof ArticleConflictError) return Response.json({ error: error.message }, { status: 409 });
		return errorResponse(error, "POST /api/admin/articles/[id]/retry");
	}
};
