// POST /api/chat/feedback: 👍 / 👎 on an answer (topic 13), stored in Langfuse.
// Body: { traceId: string (uuid), helpful: boolean }
import type { APIRoute } from "astro";
import { sendFeedback } from "../../../lib/rag/tracing";
import { getRagConfig } from "../../../lib/server/rag";

export const prerender = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const POST: APIRoute = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { traceId?: unknown; helpful?: unknown } | null;
	if (!body || typeof body.traceId !== "string" || !UUID.test(body.traceId) || typeof body.helpful !== "boolean") {
		return Response.json({ error: "Invalid feedback." }, { status: 400 });
	}
	try {
		await sendFeedback(getRagConfig(), body.traceId, body.helpful);
		return new Response(null, { status: 204 });
	} catch (error) {
		console.error("Feedback failed", error);
		return Response.json({ error: "Could not save feedback." }, { status: 502 });
	}
};
