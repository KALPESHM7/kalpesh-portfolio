import { del, put } from "@vercel/blob";
import { BLOB_READ_WRITE_TOKEN } from "astro:env/server";

// Blob credentials:
// - Locally: BLOB_READ_WRITE_TOKEN from .env.
// - On Vercel: newer Blob stores connect with BLOB_STORE_ID + Vercel's OIDC token
//   (no BLOB_READ_WRITE_TOKEN). When no token is passed, @vercel/blob finds those
//   itself, and falls back to BLOB_READ_WRITE_TOKEN from the environment.
const auth = () => (BLOB_READ_WRITE_TOKEN ? { token: BLOB_READ_WRITE_TOKEN } : {});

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
		...auth(),
	});
	return blob.url;
}

// Best effort: a leftover image costs a little storage, a failed save costs the entry.
export async function deleteImage(url: string | null | undefined) {
	if (!url) return;
	try {
		await del(url, auth());
	} catch (error) {
		console.error("Could not delete image", url, error);
	}
}
