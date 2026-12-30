// Topic 3: Embeddings.
//
// Turns text into a list of 768 numbers that captures its meaning, using Google's
// Gemini embedding model (free tier). Texts with similar meaning get vectors that
// point in a similar direction, which is what the search in store.ts compares.
//
// Both the chunks (documents) and the visitor's question (query) are embedded with
// the SAME model. Gemini embeds them slightly differently on purpose ("task type"),
// which improves search quality.

import { EMBEDDING_DIMENSIONS, type RagConfig } from "./config.ts";

export type EmbedKind = "document" | "query";

const BATCH_SIZE = 100; // Gemini's batch limit per request

export async function embedTexts(texts: string[], kind: EmbedKind, config: RagConfig): Promise<number[][]> {
	if (!config.geminiApiKey) throw new Error("GEMINI_API_KEY is not set.");
	const model = config.models.embedding;
	const vectors: number[][] = [];

	for (let start = 0; start < texts.length; start += BATCH_SIZE) {
		const batch = texts.slice(start, start + BATCH_SIZE);
		const response = await fetch(
			`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json", "x-goog-api-key": config.geminiApiKey },
				body: JSON.stringify({
					requests: batch.map((text) => ({
						model: `models/${model}`,
						content: { parts: [{ text }] },
						taskType: kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
						outputDimensionality: EMBEDDING_DIMENSIONS,
					})),
				}),
				signal: AbortSignal.timeout(20_000),
			},
		);
		if (!response.ok) {
			const detail = (await response.text()).slice(0, 300);
			throw new Error(`Gemini embedding failed (${response.status}): ${detail}`);
		}
		const data = (await response.json()) as { embeddings?: { values: number[] }[] };
		if (!data.embeddings || data.embeddings.length !== batch.length) {
			throw new Error("Gemini embedding returned an unexpected response.");
		}
		vectors.push(...data.embeddings.map((e) => normalize(e.values)));
	}
	return vectors;
}

// Gemini only normalizes full-size (3072) vectors. Shortened ones must be scaled
// to length 1 so cosine similarity compares direction (meaning), not length.
function normalize(vector: number[]): number[] {
	const length = Math.hypot(...vector);
	return length ? vector.map((v) => v / length) : vector;
}

// pgvector accepts vectors as text like "[0.1,0.2,...]".
export const toPgVector = (vector: number[]) => `[${vector.join(",")}]`;
