import type { APIRoute } from "astro";
import { checkPassword, startSession } from "../../../lib/server/auth";

export const prerender = false;

export const POST: APIRoute = async ({ request, cookies, redirect, url }) => {
	const form = await request.formData();
	const password = String(form.get("password") ?? "");

	if (!checkPassword(password)) {
		// Slow down password guessing.
		await new Promise((resolve) => setTimeout(resolve, 1000));
		return redirect("/admin/login?error=1", 303);
	}

	startSession(cookies, url.protocol === "https:");
	return redirect("/admin/learning-logs", 303);
};
