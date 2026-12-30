// The article agent as a LangGraph graph.
//
//   START → load → plan → write → editor ─(fails, ≤ 2 rewrites)→ write
//                                  │
//                                  └─(passes)→ linkedinPost → prepareReview → review ⏸
//                                                                             │
//          approve → publish → END   ◀────────────────────────────────────────┤
//          request changes → write (with your feedback)  ◀────────────────────┤
//          reject → END              ◀────────────────────────────────────────┘
//
// LangGraph concepts used here (docs/article-agent/README.md explains each):
// - STATE: one object (ArticleState) that every node reads and returns updates to.
// - NODES: plain async functions (load, plan, write, ...).
// - EDGES: fixed (write → editor) and CONDITIONAL (editor → write or linkedinPost).
//   (Node names can't reuse state field names, hence "editor" and "linkedinPost".)
// - CHECKPOINTER: after every node the state is saved in Postgres, so a run can
//   stop (pause for review, a timeout, an error) and continue later from there.
// - INTERRUPT: review() calls interrupt(), which pauses the run until you click
//   Approve / Request changes / Reject on the admin page (human in the loop).
// - COMMAND: review() decides where to go next with new Command({ goto, update }).

import { Annotation, Command, END, interrupt, START, StateGraph, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { LearningLog } from "../learning-logs.ts";
import { embedTexts } from "../rag/embeddings.ts";
import { complete, type CompletionRequest } from "../rag/llm.ts";
import { getLogForChat, hybridSearch, isRelevant, type Sql } from "../rag/store.ts";
import type { Trace } from "../rag/tracing.ts";
import { getArticle, publishedSlugsByLog, uniqueSlug, updateArticle, type Critique } from "./articles.ts";
import type { AgentConfig } from "./config.ts";
import { wordCount, withoutCode } from "./markdown.ts";
import {
	ARTICLE_WORDS,
	cleanArticle,
	cleanLinkedIn,
	critiqueMessages,
	linkedinMessages,
	parseJson,
	planMessages,
	splitHeaderLines,
	writeMessages,
	type Outline,
	type RelatedLog,
} from "./prompts.ts";

export const MAX_AUTO_REWRITES = 2; // critic → writer loops before a human sees it

export interface Draft {
	title: string;
	subtitle: string;
	markdown: string;
}

// What the admin page sends back to resume the paused run.
export interface ReviewDecision {
	action: "approve" | "revise" | "reject";
	feedback?: string; // for "revise"
	title?: string; // your edits (any action)
	subtitle?: string;
	markdown?: string;
	linkedin_text?: string;
	post_to_linkedin?: boolean;
}

const replace = <T>(fallback: () => T) => Annotation<T>({ reducer: (_old, next) => next, default: fallback });

// STATE: everything the run knows. Saved by the checkpointer after every node.
export const ArticleState = Annotation.Root({
	articleId: Annotation<number>(),
	logId: Annotation<number>(),
	log: replace<LearningLog | null>(() => null),
	related: replace<RelatedLog[]>(() => []),
	outline: replace<Outline | null>(() => null),
	draft: replace<Draft | null>(() => null),
	critique: replace<Critique | null>(() => null),
	autoRewrites: replace<number>(() => 0),
	feedback: replace<string | null>(() => null),
	linkedin: replace<string>(() => ""),
	postToLinkedIn: replace<boolean>(() => false),
	published: replace<{ slug: string; url: string; linkedinUrn: string | null; linkedinError: string | null } | null>(() => null),
});
export type ArticleStateType = typeof ArticleState.State;

export interface GraphDeps {
	config: AgentConfig;
	sql: Sql;
	checkpointer?: BaseCheckpointSaver;
	trace?: Trace;
	persist?: boolean; // write progress to the articles table (false in evals)
	shareOnLinkedIn?: (post: { text: string; url: string; title: string; description: string }) => Promise<string>; // returns the post URN
}

export function buildArticleGraph(deps: GraphDeps) {
	const { config, sql, trace } = deps;
	const persist = deps.persist ?? true;

	// One LLM call, recorded in Langfuse as a "generation".
	async function llm(name: string, request: CompletionRequest) {
		const startTime = new Date();
		const result = await complete(config.rag, request);
		trace?.record({
			type: "generation",
			name,
			startTime,
			endTime: new Date(),
			input: request.messages,
			output: result.message.content,
			model: `${result.provider}/${result.model}`,
			usage: result.usage,
		});
		return result.message.content ?? "";
	}

	// Each node is also recorded as a "span" (timing + a short summary of its output).
	const traced =
		<T extends object>(name: string, run: (state: ArticleStateType) => Promise<T>, summary?: (result: T) => unknown) =>
		(state: ArticleStateType) =>
			trace ? trace.step(`node:${name}`, { articleId: state.articleId }, () => run(state), (r) => ({ output: summary?.(r) })) : run(state);

	// ① Load the log, and find related logs (reusing the chatbot's hybrid search).
	const load = traced(
		"load",
		async (state) => {
			const log = await getLogForChat(sql, state.logId);
			if (!log) throw new Error(`Learning log ${state.logId} no longer exists.`);
			if (persist) await updateArticle(sql, state.articleId, { status: "drafting" });
			let related: RelatedLog[] = [];
			try {
				const query = `${log.title} ${log.tags.join(" ")}`;
				const [vector] = await embedTexts([query], "query", config.rag);
				const hits = (await hybridSearch(sql, query, vector, { limit: 15 })).filter((h) => h.log_id !== log.id && isRelevant(h));
				const slugs = await publishedSlugsByLog(sql);
				const seen = new Set<number>();
				for (const hit of hits) {
					if (seen.has(hit.log_id) || seen.size >= 3) continue;
					seen.add(hit.log_id);
					const slug = slugs.get(hit.log_id);
					related.push({ title: hit.title, log_date: hit.log_date, url: slug ? `${config.siteUrl}/articles/${slug}` : null });
				}
			} catch (error) {
				related = []; // related logs are a bonus; never fail the article over them
				console.warn("Related-log search failed", error);
			}
			return { log, related };
		},
		(r) => ({ log: r.log.title, related: r.related.map((x) => x.title) }),
	);

	// ② Plan: title, subtitle, angle and section outline (JSON).
	const plan = traced(
		"plan",
		async (state) => {
			const text = await llm("plan", { messages: planMessages(state.log!, state.related), maxTokens: 1200, temperature: 0.5, json: true });
			const outline = parseJson<Outline>(text);
			if (!outline.title || !Array.isArray(outline.sections) || outline.sections.length < 2) throw new Error("The plan step returned an incomplete outline.");
			outline.sections = outline.sections.slice(0, 7).map((s) => ({ heading: String(s.heading), points: (s.points ?? []).map(String).slice(0, 6) }));
			return { outline };
		},
		(r) => r.outline,
	);

	// ③ Write (or rewrite) the article. On a rewrite it gets the previous draft,
	// the critic's issues and/or your feedback.
	const write = traced(
		"write",
		async (state) => {
			const outline = state.outline!;
			const title = state.draft?.title ?? outline.title;
			const rewriting = Boolean(state.draft && ((state.critique && !state.critique.pass) || state.feedback));
			const text = await llm(rewriting ? "rewrite" : "write", {
				messages: writeMessages({
					log: state.log!,
					outline: { ...outline, title },
					related: state.related,
					previousDraft: rewriting ? state.draft!.markdown : undefined,
					critiqueIssues: state.critique && !state.critique.pass ? state.critique.issues : undefined,
					feedback: state.feedback,
				}),
				maxTokens: 4000,
				temperature: 0.6,
			});
			const parts = rewriting ? splitHeaderLines(text) : { body: text };
			const newTitle = parts.title || title;
			const markdown = cleanArticle(parts.body, newTitle);
			if (wordCount(markdown) < 150) throw new Error("The write step returned an empty or very short article.");
			return { draft: { title: newTitle, subtitle: parts.subtitle || state.draft?.subtitle || outline.subtitle, markdown } };
		},
		(r) => ({ title: r.draft.title, words: wordCount(r.draft.markdown) }),
	);

	// ④ Critique: simple rule checks + an LLM editor (reflection pattern).
	const critique = traced(
		"critique",
		async (state) => {
			const { title, subtitle, markdown } = state.draft!;
			const issues: string[] = [];
			const words = wordCount(markdown);
			const prose = withoutCode(markdown); // "# comments" in code blocks aren't headings
			if (words < ARTICLE_WORDS.min) issues.push(`Too short (${words} words); aim for ${ARTICLE_WORDS.min}-${ARTICLE_WORDS.max - 300}.`);
			if (words > ARTICLE_WORDS.max) issues.push(`Too long (${words} words); cut to under ${ARTICLE_WORDS.max - 300}.`);
			if ((prose.match(/^## /gm) ?? []).length < 3) issues.push('Use at least 3 "## " section headings.');
			if (/^# /m.test(prose)) issues.push('Don\'t use "# " (H1) headings; the title is shown separately.');
			const labels = (prose.match(/^## .*\b(Hook|Introduction|Intro|Conclusion|Wrap[- ]?up)\b.*$/gim) ?? []);
			if (labels.length) issues.push(`Rename label-style headings: ${labels.map((h) => h.slice(3)).join(", ")}.`);
			if (!/^## Key takeaways/im.test(prose)) issues.push('End with a "## Key takeaways" list.');
			let editorPass = true;
			try {
				const text = await llm("critique", { messages: critiqueMessages(state.log!, title, subtitle, markdown), maxTokens: 800, temperature: 0, json: true });
				const verdict = parseJson<Critique>(text);
				editorPass = Boolean(verdict.pass);
				issues.push(...(verdict.issues ?? []).map(String).slice(0, 5));
			} catch (error) {
				issues.push(`(The automatic editor check was skipped: ${error instanceof Error ? error.message.slice(0, 100) : "error"})`);
			}
			const result: Critique = { pass: editorPass && !issues.some((i) => /^Too (short|long)|^Use at least|^Don't use|^Rename label|^End with/.test(i)), issues };
			return { critique: result, autoRewrites: result.pass ? state.autoRewrites : state.autoRewrites + 1 };
		},
		(r) => r.critique,
	);

	// CONDITIONAL EDGE: rewrite, or move on (after MAX_AUTO_REWRITES the human decides).
	const afterCritique = (state: ArticleStateType) =>
		state.critique?.pass || state.autoRewrites > MAX_AUTO_REWRITES ? "linkedinPost" : "write";

	// ⑤ The LinkedIn post that shares the article.
	const linkedin = traced(
		"linkedin",
		async (state) => {
			const text = await llm("linkedin", { messages: linkedinMessages(state.log!, state.draft!.title, state.draft!.markdown), maxTokens: 900, temperature: 0.7 });
			return { linkedin: cleanLinkedIn(text) };
		},
		(r) => ({ characters: r.linkedin.length }),
	);

	// ⑥a Save the draft for the admin page. Kept separate from review(): on resume,
	// LangGraph re-runs the paused node from its start, so the node that pauses
	// must have no side effects before interrupt().
	const prepareReview = traced("prepare-review", async (state) => {
		if (persist) {
			await updateArticle(sql, state.articleId, {
				status: "awaiting_review",
				title: state.draft!.title,
				subtitle: state.draft!.subtitle,
				markdown: state.draft!.markdown,
				linkedin_text: state.linkedin,
				critique: state.critique,
				error: null,
			});
		}
		return {};
	});

	// ⑥b HUMAN IN THE LOOP: pause here until you decide on the admin page.
	const review = (state: ArticleStateType) => {
		const decision = interrupt<{ articleId: number; title: string }, ReviewDecision>({ articleId: state.articleId, title: state.draft!.title });
		const draft: Draft = {
			title: decision.title?.trim() || state.draft!.title,
			subtitle: decision.subtitle?.trim() ?? state.draft!.subtitle,
			markdown: decision.markdown?.trim() || state.draft!.markdown,
		};
		if (decision.action === "approve") {
			return new Command({
				goto: "publish",
				update: {
					draft,
					linkedin: decision.linkedin_text?.trim() || state.linkedin,
					postToLinkedIn: decision.post_to_linkedin ?? state.postToLinkedIn,
					feedback: null,
				},
			});
		}
		if (decision.action === "revise") {
			return new Command({ goto: "write", update: { draft, feedback: decision.feedback?.trim() || "Improve the article.", critique: null, autoRewrites: 0 } });
		}
		return new Command({ goto: END, update: { draft } }); // rejected (the API route marks it)
	};

	// ⑦ Publish on the portfolio, then (optionally) share on LinkedIn.
	// Safe to re-run: it reuses the slug and never posts to LinkedIn twice.
	const publish = traced(
		"publish",
		async (state) => {
			const { title, subtitle, markdown } = state.draft!;
			if (!persist) return { published: { slug: "", url: "", linkedinUrn: null, linkedinError: null } };
			const article = await getArticle(sql, state.articleId);
			const slug = article?.slug ?? (await uniqueSlug(sql, title, state.articleId));
			const url = `${config.siteUrl}/articles/${slug}`;
			await updateArticle(sql, state.articleId, {
				status: "published",
				title,
				subtitle,
				markdown,
				slug,
				linkedin_text: state.linkedin,
				post_to_linkedin: state.postToLinkedIn,
				published_at: article?.published_at ?? new Date().toISOString(),
				error: null,
			});
			let linkedinUrn = article?.linkedin_post_urn ?? null;
			let linkedinError: string | null = null;
			if (state.postToLinkedIn && !linkedinUrn) {
				try {
					if (!deps.shareOnLinkedIn) throw new Error("LinkedIn is not connected.");
					linkedinUrn = await deps.shareOnLinkedIn({ text: state.linkedin, url, title, description: subtitle });
				} catch (error) {
					linkedinError = error instanceof Error ? error.message : String(error);
				}
				await updateArticle(sql, state.articleId, { linkedin_post_urn: linkedinUrn, linkedin_error: linkedinError });
			}
			return { published: { slug, url, linkedinUrn, linkedinError } };
		},
		(r) => r.published,
	);

	return new StateGraph(ArticleState)
		.addNode("load", load)
		.addNode("plan", plan)
		.addNode("write", write)
		.addNode("editor", critique)
		.addNode("linkedinPost", linkedin)
		.addNode("prepareReview", prepareReview)
		.addNode("review", review, { ends: ["publish", "write", END] })
		.addNode("publish", publish)
		.addEdge(START, "load")
		.addEdge("load", "plan")
		.addEdge("plan", "write")
		.addEdge("write", "editor")
		.addConditionalEdges("editor", afterCritique, ["write", "linkedinPost"])
		.addEdge("linkedinPost", "prepareReview")
		.addEdge("prepareReview", "review")
		.addEdge("publish", END)
		.compile({ checkpointer: deps.checkpointer });
}
