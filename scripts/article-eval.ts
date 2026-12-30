// Article agent evals (docs/article-agent/README.md).
//
//   npm run eval:articles              draft an article for every learning log and grade it
//   npm run eval:articles -- --log 9   only one log
//
// Each draft runs the real graph (load → plan → write → editor → linkedinPost) up
// to the review pause, in memory: nothing is saved to the articles table and
// nothing is published. Then every draft is graded:
//   - rule checks: length, sections, "Key takeaways", label headings, LinkedIn length/links
//   - an LLM judge (prefers Gemini, so Groq's quota stays for writing) scores
//     faithfulness, clarity, structure and the LinkedIn post from 1 to 5, and
//     lists any claim that isn't supported by the log.
// Results are saved in evals/results/ (not committed).

import { mkdir, writeFile } from "node:fs/promises";
import { MemorySaver } from "@langchain/langgraph";
import { agentConfig } from "../src/lib/agent/config.ts";
import { buildArticleGraph, type ArticleStateType } from "../src/lib/agent/graph.ts";
import { wordCount, withoutCode } from "../src/lib/agent/markdown.ts";
import { ARTICLE_WORDS, logText, parseJson } from "../src/lib/agent/prompts.ts";
import type { LearningLog } from "../src/lib/learning-logs.ts";
import { complete } from "../src/lib/rag/llm.ts";
import { database, getLogForChat } from "../src/lib/rag/store.ts";

const args = process.argv.slice(2);
const onlyLog = args.includes("--log") ? Number(args[args.indexOf("--log") + 1]) : null;

const config = agentConfig(process.env, "https://example.com");
if (!config.rag.databaseUrl || !config.rag.geminiApiKey) {
	console.error("DATABASE_URL and GEMINI_API_KEY must be set in .env.");
	process.exit(1);
}
const sql = database(config.rag);

const ids = onlyLog
	? [onlyLog]
	: ((await sql.query("SELECT id FROM learning_logs ORDER BY log_date DESC, id DESC")) as { id: number }[]).map((r) => r.id);

interface Judged {
	faithfulness: number;
	clarity: number;
	structure: number;
	linkedin: number;
	unsupported_claims: string[];
	summary: string;
}

function ruleChecks(state: ArticleStateType): string[] {
	const problems: string[] = [];
	const words = wordCount(state.draft?.markdown ?? "");
	const md = withoutCode(state.draft?.markdown ?? "");
	if (words < ARTICLE_WORDS.min || words > ARTICLE_WORDS.max) problems.push(`${words} words`);
	if ((md.match(/^## /gm) ?? []).length < 3) problems.push("< 3 sections");
	if (!/^## Key takeaways/im.test(md)) problems.push("no Key takeaways");
	if (/^## .*\b(Hook|Introduction|Conclusion|Wrap[- ]?up)\b/im.test(md)) problems.push("label heading");
	if (/<[a-z][^>]*>/i.test(md)) problems.push("raw HTML");
	if (state.linkedin.length > 1300) problems.push(`LinkedIn ${state.linkedin.length} chars`);
	if (/https?:\/\//.test(state.linkedin)) problems.push("URL in LinkedIn text");
	if (!/#\w/.test(state.linkedin)) problems.push("no hashtags");
	return problems;
}

async function judge(log: LearningLog, state: ArticleStateType): Promise<Judged> {
	const response = await complete(config.rag, {
		prefer: "gemini",
		json: true,
		temperature: 0,
		maxTokens: 700,
		messages: [
			{
				role: "system",
				content:
					'You grade blog articles generated from a developer\'s learning log. Score 1-5 (5 = excellent). faithfulness: every claim about the topic or the author is supported by the log or is widely known general knowledge; invented anecdotes, numbers, projects or links lower it sharply. clarity: a developer new to the topic can follow it. structure: intro, logical sections, key takeaways, no filler. linkedin: the post has a strong hook, useful points, no exaggeration. Reply with JSON only: {"faithfulness": n, "clarity": n, "structure": n, "linkedin": n, "unsupported_claims": ["..."], "summary": "one sentence"}',
			},
			{
				role: "user",
				content: `LEARNING LOG\n${logText(log)}\n\nTITLE: ${state.draft?.title}\nSUBTITLE: ${state.draft?.subtitle}\n\nARTICLE\n${state.draft?.markdown}\n\nLINKEDIN POST\n${state.linkedin}`,
			},
		],
	});
	return parseJson<Judged>(response.message.content);
}

const rows: Record<string, unknown>[] = [];
const details: Record<string, unknown>[] = [];
for (const id of ids) {
	const log = await getLogForChat(sql, id);
	if (!log) continue;
	const started = Date.now();
	try {
		const graph = buildArticleGraph({ config, sql, checkpointer: new MemorySaver(), persist: false });
		await graph.invoke({ articleId: 0, logId: id, postToLinkedIn: false }, { configurable: { thread_id: `eval-${id}-${started}` } });
		const state = (await graph.getState({ configurable: { thread_id: `eval-${id}-${started}` } })).values as ArticleStateType;
		const seconds = ((Date.now() - started) / 1000).toFixed(1);
		const problems = ruleChecks(state);
		const grade = await judge(log, state);
		const pass = problems.length === 0 && grade.faithfulness >= 4 && grade.clarity >= 4 && grade.structure >= 4;
		rows.push({
			log: log.title.slice(0, 28),
			result: pass ? "✓" : "✗",
			words: wordCount(state.draft?.markdown ?? ""),
			rewrites: state.autoRewrites,
			faith: grade.faithfulness,
			clarity: grade.clarity,
			struct: grade.structure,
			linkedin: grade.linkedin,
			rules: problems.join(", ") || "ok",
			sec: seconds,
		});
		details.push({ logId: id, title: state.draft?.title, subtitle: state.draft?.subtitle, critique: state.critique, problems, grade, markdown: state.draft?.markdown, linkedin: state.linkedin });
		if (grade.unsupported_claims?.length) console.log(`  ${log.title}: unsupported → ${grade.unsupported_claims.join(" | ")}`);
	} catch (error) {
		rows.push({ log: log.title.slice(0, 28), result: "✗ error", rules: String(error).slice(0, 80) });
	}
}

console.log("\nARTICLE AGENT\n");
console.table(rows);
const passed = rows.filter((r) => r.result === "✓").length;
const avg = (key: string) => (rows.reduce((s, r) => s + (Number(r[key]) || 0), 0) / Math.max(1, rows.filter((r) => r[key] !== undefined).length)).toFixed(1);
console.log(`Passed ${passed}/${rows.length} · avg faithfulness ${avg("faith")} · clarity ${avg("clarity")} · structure ${avg("struct")} · LinkedIn ${avg("linkedin")}`);

const dir = new URL("../evals/results/", import.meta.url);
await mkdir(dir, { recursive: true });
const file = new URL(`articles-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, dir);
await writeFile(file, JSON.stringify({ date: new Date().toISOString(), rows, details }, null, 2));
console.log(`\nSaved: ${file.pathname}`);
