import { randomBytes } from "node:crypto";
import type { APIRoute } from "astro";
import { authorizationUrl } from "../../../../lib/agent/linkedin";
import { getAgentConfig } from "../../../../lib/server/agent";
import { isAdmin, unauthorized } from "../../../../lib/server/auth";

export const prerender = false;

// Step 1 of connecting LinkedIn (OAuth 2.0): send you to LinkedIn's consent page.
// The random "state" (also kept in a short-lived cookie) proves the callback
// belongs to this login attempt.
export const GET: APIRoute = async ({ cookies, url, redirect }) => {
	if (!isAdmin(cookies)) return unauthorized();
	const config = getAgentConfig();
	if (!config.linkedin) return Response.json({ error: "Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET first." }, { status: 503 });
	const state = randomBytes(24).toString("hex");
	cookies.set("linkedin_oauth_state", state, {
		httpOnly: true,
		secure: url.protocol === "https:",
		sameSite: "lax", // must survive the redirect back from linkedin.com
		path: "/api/admin/linkedin",
		maxAge: 600,
	});
	return redirect(authorizationUrl(config.linkedin, `${url.origin}/api/admin/linkedin/callback`, state), 302);
};
