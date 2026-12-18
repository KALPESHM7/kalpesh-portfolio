import type { APIRoute } from "astro";
import { isAdmin, unauthorized } from "../../../../lib/server/auth";
import { deleteLog, getLog, updateLog } from "../../../../lib/server/db";
import { deleteImage, uploadImage } from "../../../../lib/server/images";
import { errorResponse, noStore } from "../../../../lib/server/respond";
import { parseId, parseLogForm } from "../../../../lib/server/validate";
import { indexLogSafely } from "../../../../lib/server/rag";

export const prerender = false;

const notFound = () => Response.json({ error: "Entry not found." }, { status: 404 });

// Update an entry. A new "image" replaces the old one; remove_image=1 drops it.
export const PUT: APIRoute = async ({ params, request, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	let newImageUrl: string | null = null;
	try {
		const id = parseId(params.id);
		const { input, image, removeImage } = parseLogForm(await request.formData());

		const existing = await getLog(id);
		if (!existing) return notFound();

		if (image) newImageUrl = await uploadImage(image);
		const imageUrl = newImageUrl ?? (removeImage ? null : existing.image_url);

		const log = await updateLog(id, input, imageUrl);
		if (!log) {
			await deleteImage(newImageUrl);
			return notFound();
		}
		if (existing.image_url && existing.image_url !== imageUrl) {
			await deleteImage(existing.image_url);
		}
		const chat = await indexLogSafely(log); // chatbot search index
		return Response.json({ ...log, chat }, { headers: noStore });
	} catch (error) {
		await deleteImage(newImageUrl);
		return errorResponse(error, "PUT /api/admin/logs/[id]");
	}
};

export const DELETE: APIRoute = async ({ params, cookies }) => {
	if (!isAdmin(cookies)) return unauthorized();
	try {
		const deleted = await deleteLog(parseId(params.id));
		if (!deleted) return notFound();
		await deleteImage(deleted.image_url);
		// Its chatbot chunks are removed by the database (ON DELETE CASCADE).
		return new Response(null, { status: 204 });
	} catch (error) {
		return errorResponse(error, "DELETE /api/admin/logs/[id]");
	}
};
