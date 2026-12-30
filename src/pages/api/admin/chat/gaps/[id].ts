// DELETE /api/admin/chat/gaps/:id: remove a question from the gaps list (e.g. after writing a log about it).
import type { APIRoute } from "astro";
import { deleteGap } from "../../../../../lib/rag/guard";
import { isAdmin, unauthorized } from "../../../../../lib/server/auth";
import { getRag } from "../../../../../lib/server/rag";
import { errorResponse } from "../../../../../lib/server/respond";
import { parseId } from "../../../../../lib/server/validate";

export const prerender = false;

export const DELETE: APIRoute = async ({ params, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	try {
		const deleted = await deleteGap(getRag().sql, parseId(params.id));
		return deleted ? new Response(null, { status: 204 }) : Response.json({ error: "Not found." }, { status: 404 });
	} catch (error) {
		return errorResponse(error, "DELETE /api/admin/chat/gaps/[id]");
	}
};
