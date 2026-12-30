import { timingSafeEqual } from "node:crypto";
import type { APIRoute } from "astro";
import { completeConnection } from "../../../../lib/agent/linkedin";
import { getAgentConfig } from "../../../../lib/server/agent";
import { database } from "../../../../lib/rag/store";

export const prerender = false;

// Step 2: LinkedIn sends you back here with a one-time code.
// No admin-cookie check here on purpose: that cookie is SameSite=Strict, so the
// browser doesn't send it on a redirect coming from linkedin.com. The state cookie
// (set by /connect, which does require the admin cookie) proves it's your login.
// The page then navigates to the admin page itself, so the Strict cookie is sent again.
const page = (message: string, ok: boolean) =>
	new Response(
		`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>LinkedIn</title>
<p style="font-family:system-ui;padding:24px">${message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</p>
<p style="font-family:system-ui;padding:0 24px"><a href="/admin/learning-logs#articles">Back to the admin page</a></p>
${ok ? `<script>setTimeout(() => location.replace("/admin/learning-logs#articles"), 800)</script>` : ""}`,
		{ status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
	);

const sameState = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const GET: APIRoute = async ({ url, cookies }) => {
	const expected = cookies.get("linkedin_oauth_state")?.value ?? "";
	cookies.delete("linkedin_oauth_state", { path: "/api/admin/linkedin" });
	const error = url.searchParams.get("error");
	if (error) return page(`LinkedIn didn't connect: ${url.searchParams.get("error_description") ?? error}`, false);
	const state = url.searchParams.get("state") ?? "";
	const code = url.searchParams.get("code") ?? "";
	if (!expected || !state || !sameState(state, expected)) return page("This LinkedIn login link expired or wasn't started here. Try Connect LinkedIn again.", false);
	if (!code) return page("LinkedIn didn't send a code. Try again.", false);
	const config = getAgentConfig();
	if (!config.linkedin) return page("LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET are not set.", false);
	try {
		const { name } = await completeConnection(database(config.rag), config.linkedin, code, `${url.origin}/api/admin/linkedin/callback`);
		return page(`✓ LinkedIn connected as ${name}. Taking you back…`, true);
	} catch (err) {
		console.error("LinkedIn callback failed", err);
		return page(err instanceof Error ? err.message : "Connecting LinkedIn failed.", false);
	}
};
