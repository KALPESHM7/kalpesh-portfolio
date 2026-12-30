import type { APIRoute } from "astro";
import { disconnect } from "../../../../lib/agent/linkedin";
import { getAgentConfig } from "../../../../lib/server/agent";
import { isAdmin, unauthorized } from "../../../../lib/server/auth";
import { errorResponse } from "../../../../lib/server/respond";
import { database } from "../../../../lib/rag/store";

export const prerender = false;

// Forget the saved LinkedIn token. (To revoke the app's access on LinkedIn's side
// too: LinkedIn → Settings → Data privacy → Permitted services.)
export const POST: APIRoute = async ({ cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	try {
		await disconnect(database(getAgentConfig().rag));
		return new Response(null, { status: 204 });
	} catch (error) {
		return errorResponse(error, "POST /api/admin/linkedin/disconnect");
	}
};
