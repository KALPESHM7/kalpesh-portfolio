// Prompts for each node of the article graph (see graph.ts).

import { person } from "../../data/profile.ts";
import { LOG_TYPE_LABELS, TAKEAWAY_LABELS, type LearningLog } from "../learning-logs.ts";
import type { ChatCompletionMessageParam } from "../rag/llm.ts";

export interface Outline {
	title: string;
	subtitle: string;
	angle: string;
	sections: { heading: string; points: string[] }[];
}

export interface RelatedLog {
	title: string;
	log_date: string;
	url: string | null; // its published article, if any
}

export const ARTICLE_WORDS = { min: 600, max: 1500 };

// The whole learning log as plain text: the only source of facts for the article.
export function logText(log: LearningLog): string {
	const lines = [
		`Title: ${log.title}`,
		`Type: ${LOG_TYPE_LABELS[log.log_type]} · Date: ${log.log_date}${log.tags.length ? ` · Tags: ${log.tags.join(", ")}` : ""}`,
		log.source ? `Source: ${log.source}` : "",
		"",
		...log.takeaways.map((t, i) => (t.trim() ? `${TAKEAWAY_LABELS[i] ?? `Point ${i + 1}`}: ${t.trim()}` : "")).filter(Boolean),
	];
	if (log.tech_terms.length) lines.push("", "Tech terms:", ...log.tech_terms.map((t) => `- ${t.term}: ${t.meaning}`));
	if (log.notes?.trim()) lines.push("", `Notes: ${log.notes.trim()}`);
	return lines.filter((l, i, all) => l || all[i - 1]).join("\n");
}

const AUTHOR = `The author is ${person.name}, a ${person.role} (backend: Python, Flask, PostgreSQL, AWS serverless) who is learning AI engineering and writes short "learning in public" articles from his daily learning logs.`;

const FACT_RULES = `Facts: use ONLY the learning log, plus widely known general knowledge needed to explain it. Never invent personal experiences, anecdotes about his past ("I used to spend hours...", "at work I..."), projects, employers, numbers, benchmarks, quotes or links that are not in the log. Framing like "When I learned about X..." or "Here's how I think about it" is fine. If the log is thin on a point, explain the concept more simply instead of adding new claims.`;

export function planMessages(log: LearningLog, related: RelatedLog[]): ChatCompletionMessageParam[] {
	return [
		{
			role: "system",
			content: `You plan blog articles. ${AUTHOR}
Plan one article for Medium and his portfolio, based on the learning log below.
Audience: developers who are new to the topic. Goal: a clear, practical explainer in his own voice ("I learned...", "Here's how I think about it").
${FACT_RULES}
Reply with JSON only:
{"title": "specific, curiosity-sparking, max 70 characters, no clickbait", "subtitle": "one sentence, max 140 characters, says what the reader will understand", "angle": "the one idea the reader should leave with", "sections": [{"heading": "...", "points": ["...", "..."]}]}
The title and subtitle describe what the article EXPLAINS. Never claim he built, deployed, used or measured something ("How I built...") unless the log says so; "What I learned about...", "How X works" style is fine.
"sections" are the 3 to 5 BODY sections only: the article opens with a short untitled introduction and ends with "Key takeaways", which are added automatically, so don't list them. Headings are reader-facing (e.g. "How MCP Servers Expose Tools"), never labels like "Hook", "Introduction", "Conclusion" or "Wrap-up".`,
		},
		{
			role: "user",
			content: `LEARNING LOG\n${logText(log)}${related.length ? `\n\nRELATED LOGS HE WROTE BEFORE (may be mentioned briefly)\n${related.map((r) => `- ${r.title} (${r.log_date})`).join("\n")}` : ""}`,
		},
	];
}

export interface WriteInput {
	log: LearningLog;
	outline: Outline;
	related: RelatedLog[];
	previousDraft?: string;
	critiqueIssues?: string[];
	feedback?: string | null;
}

export function writeMessages(input: WriteInput): ChatCompletionMessageParam[] {
	const { log, outline, related, previousDraft, critiqueIssues, feedback } = input;
	const links = related.filter((r) => r.url);
	const revision = previousDraft
		? `\n\nPREVIOUS DRAFT (revise it; keep what works)\n${previousDraft}${critiqueIssues?.length ? `\n\nEDITOR'S ISSUES TO FIX\n${critiqueIssues.map((i) => `- ${i}`).join("\n")}` : ""}${feedback ? `\n\nTHE AUTHOR'S REQUESTED CHANGES (most important)\n${feedback}` : ""}\n\nIf an issue or requested change concerns the title or subtitle, start your reply with "TITLE: <new title>" and/or "SUBTITLE: <new subtitle>" lines, then a blank line, then the article.`
		: "";
	return [
		{
			role: "system",
			content: `You write blog articles. ${AUTHOR}
Write the article in his voice: first person, friendly, clear, practical. Short paragraphs (2-4 sentences). Explain jargon the first time it appears.
${FACT_RULES}
Format: Markdown body only. Do NOT repeat the title. Start with 1-2 short introduction paragraphs WITHOUT a heading (hook the reader with the problem or question the concept answers). Then use "## " section headings that follow the outline (never headings like "Hook", "Introduction" or "Conclusion"), bullet lists where they help, and at most one short code block if the log involves code or commands. No HTML, no tables, no emojis in headings.
Length: ${ARTICLE_WORDS.min}-${ARTICLE_WORDS.max - 300} words.
${links.length ? `You may link to his earlier articles where relevant: ${links.map((l) => `[${l.title}](${l.url})`).join(", ")}.` : "Do not add any links."}
End with one short "## Key takeaways" bullet list (no separate conclusion section before it). Reply with the Markdown only.`,
		},
		{
			role: "user",
			content: `TITLE: ${outline.title}\nSUBTITLE: ${outline.subtitle}\nANGLE: ${outline.angle}\n\nOUTLINE\n${outline.sections
				.map((s) => `## ${s.heading}\n${s.points.map((p) => `- ${p}`).join("\n")}`)
				.join("\n\n")}\n\nLEARNING LOG (the only source of facts)\n${logText(log)}${revision}`,
		},
	];
}

export function critiqueMessages(log: LearningLog, title: string, subtitle: string, markdown: string): ChatCompletionMessageParam[] {
	return [
		{
			role: "system",
			content: `You are a strict editor checking a blog article before the author reviews it. ${AUTHOR}
Check:
1. Faithfulness: every claim (including the title and subtitle) is supported by the learning log or is widely known general knowledge. Flag invented personal experiences, projects, numbers, benchmarks, quotes or links.
2. Coverage: the core concept from the log is explained correctly.
3. Clarity: a developer new to the topic can follow it; jargon is explained.
4. Structure: an untitled introduction, "## " sections with reader-facing headings (not labels like "Hook" or "Conclusion"), one "## Key takeaways" list at the end and no duplicate conclusion.
Reply with JSON only: {"pass": true|false, "issues": ["specific, actionable problem", ...]}
pass = true only if there are no faithfulness problems and no serious clarity or structure problems. Minor style preferences are not issues. Max 5 issues.`,
		},
		{ role: "user", content: `LEARNING LOG\n${logText(log)}\n\nARTICLE TITLE: ${title}\nSUBTITLE: ${subtitle}\n\nARTICLE\n${markdown}` },
	];
}

export function linkedinMessages(log: LearningLog, title: string, markdown: string): ChatCompletionMessageParam[] {
	return [
		{
			role: "system",
			content: `You write LinkedIn posts that share a new blog article. ${AUTHOR}
Write in his voice (first person), plain text, no Markdown (no **, no #headings).
Structure: a strong first line (the hook; it's all people see before "see more"), a blank line, 3-5 short lines or "→ " bullets with the most useful insights, a blank line, one line inviting people to read the full article (the link is added automatically after your text, so don't write a URL or "link below"), then 3-5 hashtags on the last line (e.g. #AI #LearningInPublic).
${FACT_RULES}
Max 1200 characters. Reply with the post text only.`,
		},
		{ role: "user", content: `ARTICLE TITLE: ${title}\n\nARTICLE\n${markdown}\n\nLEARNING LOG\n${logText(log)}` },
	];
}

// LLMs sometimes wrap JSON in ``` fences or add a sentence around it.
export function parseJson<T>(text: string | null | undefined): T {
	const raw = (text ?? "").trim();
	const start = raw.indexOf("{");
	const end = raw.lastIndexOf("}");
	if (start === -1 || end <= start) throw new Error(`Expected JSON, got: ${raw.slice(0, 120)}`);
	return JSON.parse(raw.slice(start, end + 1)) as T;
}

// On a rewrite the writer may fix the title/subtitle: "TITLE: ..." / "SUBTITLE: ..." lines first.
export function splitHeaderLines(text: string): { title?: string; subtitle?: string; body: string } {
	const result: { title?: string; subtitle?: string; body: string } = { body: text.trim() };
	for (let i = 0; i < 2; i++) {
		const match = result.body.match(/^(TITLE|SUBTITLE):\s*(.+)\n+/i);
		if (!match) break;
		const value = match[2].trim().replace(/^["“]|["”]$/g, "");
		if (match[1].toUpperCase() === "TITLE") result.title = value.slice(0, 200);
		else result.subtitle = value.slice(0, 300);
		result.body = result.body.slice(match[0].length).trim();
	}
	return result;
}

// Models sometimes ignore "no title" or wrap the article in a ```markdown fence.
export function cleanArticle(markdown: string, title: string): string {
	let text = markdown.trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1").trim();
	const firstLine = text.split("\n", 1)[0];
	if (/^#\s/.test(firstLine) || firstLine.replace(/^#+\s*/, "").trim().toLowerCase() === title.toLowerCase()) {
		text = text.slice(firstLine.length).trim();
	}
	return text
		.replace(/【(\d+)】/g, "")
		.replace(/[ \t]+$/gm, "") // trailing spaces would become hard line breaks
		.replace(/\n{3,}/g, "\n\n");
}

export function cleanLinkedIn(text: string): string {
	return text
		.trim()
		.replace(/\*\*(.+?)\*\*/g, "$1")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/https?:\/\/\S+/g, "")
		.replace(/\n{3,}/g, "\n\n")
		.slice(0, 2800);
}
