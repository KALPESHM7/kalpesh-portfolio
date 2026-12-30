// The `articles` table: one row per AI-drafted article. The LangGraph run
// (thread_id) does the work; this row is what the admin page and the public
// article pages read.

import type { Sql } from "../rag/store.ts";
import { slugify } from "./markdown.ts";

export const ARTICLE_STATUSES = ["drafting", "awaiting_review", "publishing", "published", "rejected", "unpublished", "failed"] as const;
export type ArticleStatus = (typeof ARTICLE_STATUSES)[number];

export interface Critique {
	pass: boolean;
	issues: string[];
}

export interface Article {
	id: number;
	log_id: number | null;
	log_title: string | null;
	thread_id: string;
	status: ArticleStatus;
	title: string | null;
	subtitle: string | null;
	slug: string | null;
	markdown: string | null;
	linkedin_text: string | null;
	critique: Critique | null;
	post_to_linkedin: boolean;
	linkedin_post_urn: string | null;
	linkedin_error: string | null;
	medium_url: string | null;
	error: string | null;
	created_at: string;
	updated_at: string;
	published_at: string | null;
	cover_image: string | null; // the learning log's image
}

export type ArticleFields = Partial<
	Pick<
		Article,
		| "status" | "title" | "subtitle" | "slug" | "markdown" | "linkedin_text" | "critique" | "post_to_linkedin"
		| "linkedin_post_urn" | "linkedin_error" | "medium_url" | "error" | "published_at"
	>
>;

const COLUMNS = `a.id, a.log_id, l.title AS log_title, a.thread_id, a.status, a.title, a.subtitle, a.slug, a.markdown,
	a.linkedin_text, a.critique, a.post_to_linkedin, a.linkedin_post_urn, a.linkedin_error, a.medium_url, a.error,
	a.created_at, a.updated_at, a.published_at, l.image_url AS cover_image`;
const FROM = "articles a LEFT JOIN learning_logs l ON l.id = a.log_id";

export async function createArticle(sql: Sql, input: { logId: number; threadId: string; postToLinkedIn: boolean }): Promise<Article> {
	const [row] = (await sql.query(
		`INSERT INTO articles (log_id, thread_id, post_to_linkedin) VALUES ($1, $2, $3) RETURNING id`,
		[input.logId, input.threadId, input.postToLinkedIn],
	)) as { id: number }[];
	return (await getArticle(sql, row.id))!;
}

export async function getArticle(sql: Sql, id: number): Promise<Article | null> {
	const rows = (await sql.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE a.id = $1`, [id])) as Article[];
	return rows[0] ?? null;
}

export async function listArticles(sql: Sql): Promise<Article[]> {
	return (await sql.query(`SELECT ${COLUMNS} FROM ${FROM} ORDER BY a.created_at DESC LIMIT 100`)) as Article[];
}

export async function listPublishedArticles(sql: Sql): Promise<Article[]> {
	return (await sql.query(
		`SELECT ${COLUMNS} FROM ${FROM} WHERE a.status = 'published' ORDER BY a.published_at DESC LIMIT 100`,
	)) as Article[];
}

export async function getPublishedArticle(sql: Sql, slug: string): Promise<Article | null> {
	const rows = (await sql.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE a.slug = $1 AND a.status = 'published'`, [slug])) as Article[];
	return rows[0] ?? null;
}

export async function updateArticle(sql: Sql, id: number, fields: ArticleFields): Promise<void> {
	const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
	if (!entries.length) return;
	const sets = entries.map(([key], i) => `${key} = $${i + 2}${key === "critique" ? "::jsonb" : ""}`);
	const values = entries.map(([key, value]) => (key === "critique" && value !== null ? JSON.stringify(value) : value));
	await sql.query(`UPDATE articles SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`, [id, ...values]);
}

// Atomic status change: only succeeds if the article is still in one of the
// expected states. Stops a double click from running the same step twice.
export async function transition(sql: Sql, id: number, from: ArticleStatus[], to: ArticleStatus): Promise<boolean> {
	const rows = (await sql.query(
		`UPDATE articles SET status = $3, error = NULL, updated_at = now() WHERE id = $1 AND status = ANY($2::text[]) RETURNING id`,
		[id, from, to],
	)) as unknown[];
	return rows.length > 0;
}

// A URL-friendly name that no other article uses: "what-is-mcp", "what-is-mcp-2", ...
export async function uniqueSlug(sql: Sql, title: string, articleId: number): Promise<string> {
	const base = slugify(title);
	const rows = (await sql.query(`SELECT slug FROM articles WHERE id <> $1 AND (slug = $2 OR slug LIKE $3)`, [articleId, base, `${base}-%`])) as {
		slug: string;
	}[];
	const taken = new Set(rows.map((r) => r.slug));
	if (!taken.has(base)) return base;
	for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export async function deleteArticle(sql: Sql, id: number): Promise<void> {
	await sql.query(`DELETE FROM articles WHERE id = $1`, [id]);
}

// For the public Learning Logs cards: log id → slug of its published article.
export async function publishedSlugsByLog(sql: Sql): Promise<Map<number, string>> {
	const rows = (await sql.query(
		`SELECT DISTINCT ON (log_id) log_id, slug FROM articles WHERE status = 'published' AND log_id IS NOT NULL ORDER BY log_id, published_at DESC`,
	)) as { log_id: number; slug: string }[];
	return new Map(rows.map((r) => [r.log_id, r.slug]));
}
