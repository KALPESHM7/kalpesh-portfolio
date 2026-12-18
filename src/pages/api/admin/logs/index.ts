import type { APIRoute } from "astro";
import { isAdmin, unauthorized } from "../../../../lib/server/auth";
import { insertLog, listLogs } from "../../../../lib/server/db";
import { deleteImage, uploadImage } from "../../../../lib/server/images";
import { errorResponse, noStore } from "../../../../lib/server/respond";
import { parseLogForm } from "../../../../lib/server/validate";
import { indexLogSafely } from "../../../../lib/server/rag";

export const prerender = false;

// Uncached list for the admin page.
export const GET: APIRoute = async ({ cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	try {
		return Response.json(await listLogs(), { headers: noStore });
	} catch (error) {
		return errorResponse(error, "GET /api/admin/logs");
	}
};

// Create an entry. Body: multipart form (see admin page), optional "image" file.
export const POST: APIRoute = async ({ request, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	let imageUrl: string | null = null;
	try {
		const { input, image } = parseLogForm(await request.formData());
		if (image) imageUrl = await uploadImage(image);
		const log = await insertLog(input, imageUrl);
		const chat = await indexLogSafely(log); // chatbot search index
		return Response.json({ ...log, chat }, { status: 201, headers: noStore });
	} catch (error) {
		await deleteImage(imageUrl); // don't leave an orphaned upload behind
		return errorResponse(error, "POST /api/admin/logs");
	}
};
