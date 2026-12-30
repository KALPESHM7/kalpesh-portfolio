import type { APIRoute } from "astro";
import type { ReviewDecision } from "../../../../../lib/agent/graph";
import { ArticleConflictError, reviewArticle } from "../../../../../lib/agent/run";
import { getAgentConfig } from "../../../../../lib/server/agent";
import { isAdmin, unauthorized } from "../../../../../lib/server/auth";
import { errorResponse, noStore } from "../../../../../lib/server/respond";

export const prerender = false;

// HUMAN IN THE LOOP: your decision resumes the paused LangGraph run.
// Body: { action: "approve" | "revise" | "reject", feedback?, title?, subtitle?, markdown?, linkedin_text?, post_to_linkedin? }
const LIMITS = { feedback: 2000, title: 200, subtitle: 300, markdown: 40000, linkedin_text: 2900 } as const;

function parseDecision(body: Record<string, unknown>): ReviewDecision | string {
	const action = body.action;
	if (action !== "approve" && action !== "revise" && action !== "reject") return "action must be approve, revise or reject.";
	const decision: ReviewDecision = { action };
	for (const [field, max] of Object.entries(LIMITS) as [keyof typeof LIMITS, number][]) {
		const value = body[field];
		if (value === undefined || value === null) continue;
		if (typeof value !== "string") return `${field} must be text.`;
		if (value.length > max) return `${field} is too long (max ${max} characters).`;
		decision[field] = value;
	}
	if (action === "revise" && !decision.feedback?.trim()) return "Say what should change.";
	if (action === "approve" && decision.title !== undefined && !decision.title.trim()) return "The title can't be empty.";
	if (typeof body.post_to_linkedin === "boolean") decision.post_to_linkedin = body.post_to_linkedin;
	return decision;
}

export const POST: APIRoute = async ({ params, request, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	const id = Number(params.id);
	if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad id." }, { status: 400 });
	const decision = parseDecision(await request.json().catch(() => ({})));
	if (typeof decision === "string") return Response.json({ error: decision }, { status: 400 });
	try {
		return Response.json(await reviewArticle(getAgentConfig(), id, decision), { headers: noStore });
	} catch (error) {
		if (error instanceof ArticleConflictError) return Response.json({ error: error.message }, { status: 409 });
		return errorResponse(error, "POST /api/admin/articles/[id]/review");
	}
};
