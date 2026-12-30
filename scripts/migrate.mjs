// Creates the tables in Neon (db/schema.sql) and LangGraph's checkpoint tables. Run: npm run db:migrate
// Reads DATABASE_URL from .env. Safe to run more than once.
import { readFile } from "node:fs/promises";
import { neon } from "@neondatabase/serverless";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";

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

// LangGraph checkpoint tables (article agent), in their own "langgraph" schema.
const saver = PostgresSaver.fromConnString(url.replace(/sslmode=(require|prefer|verify-ca)/, "sslmode=verify-full"), { schema: "langgraph" });
await saver.setup();
await saver.end();

const [{ count }] = await sql.query("SELECT count(*)::int AS count FROM learning_logs");
const [{ articles }] = await sql.query("SELECT count(*)::int AS articles FROM articles");
console.log(`✓ learning_logs is ready (${count} entries), articles: ${articles}, LangGraph checkpoints ready.`);
