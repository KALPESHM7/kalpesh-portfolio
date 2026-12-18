// Topics 5, 6, 7: storing chunks in Neon (pgvector) and searching them.

import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import type { LearningLog, LogType } from "../learning-logs.ts";
import { chunkLog } from "./chunking.ts";
import type { RagConfig } from "./config.ts";
import { embedTexts, toPgVector } from "./embeddings.ts";

export type Sql = NeonQueryFunction<false, false>;

const clients = new Map<string, Sql>();
export function database(config: RagConfig): Sql {
	if (!config.databaseUrl) throw new Error("DATABASE_URL is not set.");
	let client = clients.get(config.databaseUrl);
	if (!client) {
		client = neon(config.databaseUrl);
		clients.set(config.databaseUrl, client);
	}
	return client;
}

// ---------------------------------------------------------------------------
// Indexing: log → chunks → embeddings → log_chunks table
// ---------------------------------------------------------------------------

// Called after a log is created or edited (and by `npm run rag:index`).
// Replaces the log's old chunks in one transaction, so search never sees a half-indexed log.
export async function indexLog(sql: Sql, config: RagConfig, log: LearningLog): Promise<number> {
	const chunks = chunkLog(log);
	const vectors = chunks.length ? await embedTexts(chunks.map((c) => c.content), "document", config) : [];

	await sql.transaction([
		sql.query("DELETE FROM log_chunks WHERE log_id = $1", [log.id]),
		...chunks.map((chunk, i) =>
			sql.query(
				`INSERT INTO log_chunks (log_id, position, kind, content, embedding, embedding_model, log_date, log_type, tags)
				 VALUES ($1, $2, $3, $4, $5::vector, $6, $7, $8, $9::text[])`,
				[log.id, chunk.position, chunk.kind, chunk.content, toPgVector(vectors[i]), config.models.embedding, log.log_date, log.log_type, log.tags],
			),
		),
	]);
	return chunks.length;
}

// Logs that have no chunks yet, were edited after they were indexed, or were
// indexed with a different embedding model. `all` returns every log.
export async function logsNeedingIndex(sql: Sql, config: RagConfig, all = false): Promise<LearningLog[]> {
	const where = all
		? "TRUE"
		: `NOT EXISTS (SELECT 1 FROM log_chunks c WHERE c.log_id = l.id)
		   OR EXISTS (SELECT 1 FROM log_chunks c WHERE c.log_id = l.id
		              AND (c.created_at < l.updated_at OR c.embedding_model <> $1))`;
	return (await sql.query(
		`SELECT l.id, to_char(l.log_date, 'YYYY-MM-DD') AS log_date, l.log_type, l.title, l.source, l.image_url,
		        l.tags, l.takeaways, l.tech_terms, l.notes, l.created_at
		   FROM learning_logs l WHERE ${where} ORDER BY l.id`,
		all ? [] : [config.models.embedding],
	)) as LearningLog[];
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

// Topic 16: metadata filters (used by the agent in phase 4; classic mode passes none).
export interface SearchFilters {
	fromDate?: string; // YYYY-MM-DD
	toDate?: string;
	logTypes?: LogType[];
	tags?: string[];
}

export interface SearchHit {
	chunk_id: number;
	log_id: number;
	title: string;
	log_date: string;
	log_type: LogType;
	tags: string[];
	kind: string;
	content: string;
	score: number; // RRF score (higher = better)
	similarity: number | null; // cosine similarity from meaning search (0..1), null if only keyword matched
	semantic_rank: number | null;
	keyword_rank: number | null;
}

// How many candidates each search method contributes before they are merged.
const CANDIDATES = 20;
// Topic 7: the RRF constant. 60 is the value from the original RRF paper.
const RRF_K = 60;

// Topic 6: turn a question into a keyword query. Words are OR-ed ("docker | network")
// so a long question still matches chunks that contain only some of its words.
// Postgres removes stop words ("what", "the") and stems the rest ("networking" → "network").
export function keywordQuery(text: string): string | null {
	const words = text.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length > 1) ?? [];
	return words.length ? [...new Set(words)].slice(0, 30).join(" | ") : null;
}

// Topic 7: HYBRID SEARCH.
// 1. semantic: the CANDIDATES chunks whose embeddings are closest to the question's (pgvector, cosine)
// 2. keyword:  the CANDIDATES chunks with the best full-text match (tsvector + ts_rank_cd)
// 3. merge both ranked lists with Reciprocal Rank Fusion: score = Σ 1 / (60 + rank)
//    A chunk ranked high by both methods wins. RRF uses ranks, not raw scores,
//    so the two very different scoring scales never have to be compared.
export async function hybridSearch(
	sql: Sql,
	question: string,
	queryVector: number[],
	options: { limit?: number; filters?: SearchFilters } = {},
): Promise<SearchHit[]> {
	const { limit = 12, filters = {} } = options;
	const filterSql = `
		($3::date IS NULL OR c.log_date >= $3::date)
		AND ($4::date IS NULL OR c.log_date <= $4::date)
		AND ($5::text[] IS NULL OR c.log_type = ANY($5::text[]))
		AND ($6::text[] IS NULL OR c.tags && $6::text[])`;

	return (await sql.query(
		`WITH semantic AS (
			SELECT c.id,
			       row_number() OVER (ORDER BY c.embedding <=> $1::vector) AS rank,
			       1 - (c.embedding <=> $1::vector) AS similarity
			  FROM log_chunks c
			 WHERE ${filterSql}
			 ORDER BY c.embedding <=> $1::vector
			 LIMIT ${CANDIDATES}
		),
		keyword AS (
			SELECT c.id,
			       row_number() OVER (ORDER BY ts_rank_cd(c.tsv, q) DESC) AS rank
			  FROM log_chunks c, to_tsquery('english', $2) AS q
			 WHERE $2::text IS NOT NULL AND c.tsv @@ q AND ${filterSql}
			 ORDER BY ts_rank_cd(c.tsv, q) DESC
			 LIMIT ${CANDIDATES}
		)
		SELECT c.id AS chunk_id, c.log_id, l.title, to_char(c.log_date, 'YYYY-MM-DD') AS log_date,
		       c.log_type, c.tags, c.kind, c.content,
		       COALESCE(1.0 / (${RRF_K} + s.rank), 0) + COALESCE(1.0 / (${RRF_K} + k.rank), 0) AS score,
		       s.similarity, s.rank AS semantic_rank, k.rank AS keyword_rank
		  FROM semantic s
		  FULL OUTER JOIN keyword k ON k.id = s.id
		  JOIN log_chunks c ON c.id = COALESCE(s.id, k.id)
		  JOIN learning_logs l ON l.id = c.log_id
		 ORDER BY score DESC
		 LIMIT $7`,
		[
			toPgVector(queryVector),
			keywordQuery(question),
			filters.fromDate ?? null,
			filters.toDate ?? null,
			filters.logTypes?.length ? filters.logTypes : null,
			filters.tags?.length ? filters.tags.map((t) => t.toLowerCase()) : null,
			limit,
		],
	)).map((row) => ({
		...row,
		score: Number(row.score),
		similarity: row.similarity === null ? null : Number(row.similarity),
		semantic_rank: row.semantic_rank === null ? null : Number(row.semantic_rank),
		keyword_rank: row.keyword_rank === null ? null : Number(row.keyword_rank),
	})) as SearchHit[];
}

// Topic 7: relevance threshold ("Relevant notes found?" in the diagram).
// Meaning search always returns *something*, even for unrelated questions, so a
// hit only counts if it is similar enough.
//
// Calibrated 2026-12-18 with gemini-embedding-001 on the 4 logs at the time:
// answerable questions scored 0.640–0.765, unanswerable ones (off-topic, prompt
// injection, topics not written about, profile-only questions) 0.501–0.612.
// 0.62 sits between the two. Keyword matches get no discount: the injection
// question keyword-matched the CLI log at 0.612.
// Re-check with `npm run eval` as logs are added (it prints the best similarity).
// Even when a weak note slips through, the prompt rules still make the LLM abstain or decline.
export const MIN_SIMILARITY = 0.62;

export function isRelevant(hit: SearchHit): boolean {
	return (hit.similarity ?? 0) >= MIN_SIMILARITY;
}

// Full log text for the agent's get_log tool (phase 4).
export async function getLogForChat(sql: Sql, id: number): Promise<LearningLog | null> {
	const rows = (await sql.query(
		`SELECT id, to_char(log_date, 'YYYY-MM-DD') AS log_date, log_type, title, source, image_url,
		        tags, takeaways, tech_terms, notes, created_at
		   FROM learning_logs WHERE id = $1`,
		[id],
	)) as LearningLog[];
	return rows[0] ?? null;
}

// List logs by metadata only, newest first (agent's list_logs tool, phase 4).
export async function listLogsForChat(sql: Sql, filters: SearchFilters, limit = 15) {
	return (await sql.query(
		`SELECT id, title, to_char(log_date, 'YYYY-MM-DD') AS log_date, log_type, tags
		   FROM learning_logs
		  WHERE ($1::date IS NULL OR log_date >= $1::date)
		    AND ($2::date IS NULL OR log_date <= $2::date)
		    AND ($3::text[] IS NULL OR log_type = ANY($3::text[]))
		    AND ($4::text[] IS NULL OR tags && $4::text[])
		  ORDER BY log_date DESC, created_at DESC
		  LIMIT $5`,
		[
			filters.fromDate ?? null,
			filters.toDate ?? null,
			filters.logTypes?.length ? filters.logTypes : null,
			filters.tags?.length ? filters.tags.map((t) => t.toLowerCase()) : null,
			limit,
		],
	)) as { id: number; title: string; log_date: string; log_type: LogType; tags: string[] }[];
}

export async function countChunks(sql: Sql): Promise<number> {
	const [{ chunks }] = (await sql.query("SELECT count(*)::int AS chunks FROM log_chunks")) as { chunks: number }[];
	return chunks;
}
