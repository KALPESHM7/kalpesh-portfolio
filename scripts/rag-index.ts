// Builds the chatbot's search index (topic 5).
//   npm run rag:index          index entries that are new, edited, or stale
//   npm run rag:index -- --all re-index every entry (e.g. after changing chunking or the embedding model)
// Reads DATABASE_URL and GEMINI_API_KEY from .env.
import { ragConfig } from "../src/lib/rag/config.ts";
import { database, indexLog, logsNeedingIndex } from "../src/lib/rag/store.ts";

const config = ragConfig(process.env);
if (!config.databaseUrl || !config.geminiApiKey) {
	console.error("DATABASE_URL and GEMINI_API_KEY must be set in .env.");
	process.exit(1);
}

const sql = database(config);
const all = process.argv.includes("--all");
const logs = await logsNeedingIndex(sql, config, all);
if (!logs.length) {
	console.log("✓ Everything is already indexed.");
	process.exit(0);
}

let failed = 0;
for (const log of logs) {
	try {
		const chunks = await indexLog(sql, config, log);
		console.log(`✓ ${log.title}: ${chunks} chunks`);
	} catch (error) {
		failed++;
		console.error(`✗ ${log.title}: ${error instanceof Error ? error.message : error}`);
	}
}
console.log(`\nIndexed ${logs.length - failed} of ${logs.length} entries.`);
process.exit(failed ? 1 : 0);
