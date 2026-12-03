import { ValidationError } from "./validate";

// Admin-only error responses. Validation problems are shown to you as-is;
// anything else is logged (Vercel → Logs) and its message returned, since only
// a signed-in admin can reach these routes.
export function errorResponse(error: unknown, where: string) {
	if (error instanceof ValidationError) {
		return Response.json({ error: error.message }, { status: 400 });
	}
	console.error(where, error);
	const message = error instanceof Error ? error.message : "Unexpected error.";
	return Response.json({ error: message }, { status: 500 });
}

export const noStore = { "Cache-Control": "no-store" };
