import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { DATABASE_URL } from "astro:env/server";
import type { LearningLog } from "../learning-logs";
import type { LogInput } from "./validate";

let client: NeonQueryFunction<false, false> | null = null;

function sql() {
	if (!DATABASE_URL) {
		throw new Error("DATABASE_URL is not set. Add it to .env (local) or Vercel → Settings → Environment Variables.");
	}
	client ??= neon(DATABASE_URL);
	return client;
}

const COLUMNS = `
	id,
	to_char(log_date, 'YYYY-MM-DD') AS log_date,
	log_type,
	title,
	source,
	image_url,
	tags,
	takeaways,
	tech_terms,
	notes,
	created_at`;

export async function listLogs(): Promise<LearningLog[]> {
	return (await sql().query(
		`SELECT ${COLUMNS} FROM learning_logs ORDER BY log_date DESC, created_at DESC`,
	)) as LearningLog[];
}

export async function getLog(id: number): Promise<LearningLog | null> {
	const rows = (await sql().query(`SELECT ${COLUMNS} FROM learning_logs WHERE id = $1`, [id])) as LearningLog[];
	return rows[0] ?? null;
}

function params(input: LogInput, imageUrl: string | null) {
	return [
		input.log_date,
		input.log_type,
		input.title,
		input.source,
		imageUrl,
		input.tags,
		JSON.stringify(input.takeaways),
		JSON.stringify(input.tech_terms),
		input.notes,
	];
}

export async function insertLog(input: LogInput, imageUrl: string | null): Promise<LearningLog> {
	const rows = (await sql().query(
		`INSERT INTO learning_logs
			(log_date, log_type, title, source, image_url, tags, takeaways, tech_terms, notes)
		 VALUES ($1, $2, $3, $4, $5, $6::text[], $7::jsonb, $8::jsonb, $9)
		 RETURNING ${COLUMNS}`,
		params(input, imageUrl),
	)) as LearningLog[];
	return rows[0];
}

export async function updateLog(id: number, input: LogInput, imageUrl: string | null): Promise<LearningLog | null> {
	const rows = (await sql().query(
		`UPDATE learning_logs SET
			log_date = $1, log_type = $2, title = $3, source = $4, image_url = $5,
			tags = $6::text[], takeaways = $7::jsonb, tech_terms = $8::jsonb, notes = $9,
			updated_at = now()
		 WHERE id = $10
		 RETURNING ${COLUMNS}`,
		[...params(input, imageUrl), id],
	)) as LearningLog[];
	return rows[0] ?? null;
}

export async function deleteLog(id: number): Promise<LearningLog | null> {
	const rows = (await sql().query(`DELETE FROM learning_logs WHERE id = $1 RETURNING ${COLUMNS}`, [id])) as LearningLog[];
	return rows[0] ?? null;
}
