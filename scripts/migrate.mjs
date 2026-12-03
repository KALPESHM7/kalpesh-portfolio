// Creates the learning_logs table in Neon. Run: npm run db:migrate
// Reads DATABASE_URL from .env. Safe to run more than once.
import { readFile } from "node:fs/promises";
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
if (!url) {
	console.error("DATABASE_URL is missing. Put it in .env first (see .env.example).");
	process.exit(1);
}

const sql = neon(url);
const schema = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");

// The HTTP driver runs one statement per call. Strip comments, split on ";".
const statements = schema
	.replace(/--.*$/gm, "")
	.split(";")
	.map((s) => s.trim())
	.filter(Boolean);

for (const statement of statements) {
	await sql.query(statement);
}

const [{ count }] = await sql.query("SELECT count(*)::int AS count FROM learning_logs");
console.log(`✓ learning_logs is ready (${count} entries).`);
