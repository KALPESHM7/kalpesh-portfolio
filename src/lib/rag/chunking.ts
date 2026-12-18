// Topic 4: Chunking.
//
// Strategy: chunking BY STRUCTURE. A learning log is already split into fields by
// the admin form, so each field becomes its own chunk instead of cutting text at
// a fixed size:
//   - one chunk per takeaway (5)   → each holds one idea, so search matches it precisely
//   - one chunk for the tech terms
//   - one chunk for the notes (if any)
//
// Contextual header: every chunk starts with the log's title, type, date and tags,
// so a chunk still makes sense when it is read on its own (by the embedding model
// and by the LLM).

import { LOG_TYPE_LABELS, TAKEAWAY_LABELS, type LearningLog } from "../learning-logs.ts";

export type ChunkKind = "takeaway" | "terms" | "notes";

export interface Chunk {
	position: number; // order inside the log
	kind: ChunkKind;
	content: string;
}

export function chunkHeader(log: Pick<LearningLog, "title" | "log_type" | "log_date" | "tags">): string {
	const tags = log.tags.length ? ` · tags: ${log.tags.join(", ")}` : "";
	return `${log.title} (${LOG_TYPE_LABELS[log.log_type]}, ${log.log_date}${tags})`;
}

export function chunkLog(log: LearningLog): Chunk[] {
	const header = chunkHeader(log);
	const chunks: Chunk[] = [];

	log.takeaways.forEach((text, i) => {
		if (!text.trim()) return;
		chunks.push({ position: chunks.length, kind: "takeaway", content: `${header}\n${TAKEAWAY_LABELS[i] ?? `Point ${i + 1}`}: ${text.trim()}` });
	});

	if (log.tech_terms.length) {
		const terms = log.tech_terms.map(({ term, meaning }) => `- ${term}: ${meaning}`).join("\n");
		chunks.push({ position: chunks.length, kind: "terms", content: `${header}\nTech terms:\n${terms}` });
	}

	if (log.notes?.trim()) {
		chunks.push({ position: chunks.length, kind: "notes", content: `${header}\nNotes: ${log.notes.trim()}` });
	}

	return chunks;
}
