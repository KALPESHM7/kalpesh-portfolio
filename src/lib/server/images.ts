import { del, put } from "@vercel/blob";
import { BLOB_READ_WRITE_TOKEN } from "astro:env/server";

function token(): string {
	if (!BLOB_READ_WRITE_TOKEN) {
		throw new Error("BLOB_READ_WRITE_TOKEN is not set. Connect a Blob store in Vercel → Storage, then copy the token to .env.");
	}
	return BLOB_READ_WRITE_TOKEN;
}

const EXTENSIONS: Record<string, string> = {
	"image/webp": "webp",
	"image/jpeg": "jpg",
	"image/png": "png",
};

export async function uploadImage(file: File): Promise<string> {
	const blob = await put(`learning-logs/image.${EXTENSIONS[file.type] ?? "img"}`, file, {
		access: "public",
		addRandomSuffix: true,
		contentType: file.type,
		token: token(),
	});
	return blob.url;
}

// Best effort: a leftover image costs a little storage, a failed save costs the entry.
export async function deleteImage(url: string | null | undefined) {
	if (!url) return;
	try {
		await del(url, { token: token() });
	} catch (error) {
		console.error("Could not delete image", url, error);
	}
}
