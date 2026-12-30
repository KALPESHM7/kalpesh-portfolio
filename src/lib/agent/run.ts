// Starting, resuming and retrying article runs. Each call is one HTTP request:
// it loads the run's saved state from Postgres (the checkpointer), runs the graph
// until it pauses for review or finishes, and saves again. Nothing has to stay
// running between your clicks, which is why this works on Vercel functions.

import { randomUUID } from "node:crypto";
import { Command } from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { database, type Sql } from "../rag/store.ts";
import { Trace } from "../rag/tracing.ts";
import { createArticle, deleteArticle, getArticle, transition, updateArticle, type Article, type ArticleStatus } from "./articles.ts";
import type { AgentConfig } from "./config.ts";
import { buildArticleGraph, type ReviewDecision } from "./graph.ts";
import { deletePost, sharePost } from "./linkedin.ts";

export class ArticleConflictError extends Error {}

// Postgres checkpointer, in its own "langgraph" schema (tables made by npm run db:migrate).
function checkpointer(config: AgentConfig) {
	const url = config.rag.databaseUrl.replace(/sslmode=(require|prefer|verify-ca)/, "sslmode=verify-full");
	return PostgresSaver.fromConnString(url, { schema: "langgraph" });
}

type GraphInput = { articleId: number; logId: number; postToLinkedIn: boolean } | Command | null;

async function run(config: AgentConfig, sql: Sql, article: Article, input: GraphInput, label: string): Promise<Article> {
	const saver = checkpointer(config);
	const trace = new Trace(config.rag, `article-${label}`, { articleId: article.id, logId: article.log_id }, ["article-agent", label], article.thread_id);
	try {
		const graph = buildArticleGraph({
			config,
			sql,
			checkpointer: saver,
			trace,
			shareOnLinkedIn: config.linkedin ? (post) => sharePost(sql, config.linkedin!, post) : undefined,
		});
		await graph.invoke(input as Parameters<typeof graph.invoke>[0], { configurable: { thread_id: article.thread_id }, recursionLimit: 30 });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`Article ${article.id} (${label}) failed`, error);
		await updateArticle(sql, article.id, { status: "failed", error: message.slice(0, 1000) });
	} finally {
		const latest = await getArticle(sql, article.id);
		await trace.flush({ status: latest?.status, title: latest?.title, error: latest?.error });
		await saver.end().catch(() => {});
	}
	return (await getArticle(sql, article.id))!;
}

// "Create article" on save: new row + new LangGraph thread, run until review.
export async function startArticle(config: AgentConfig, logId: number, postToLinkedIn = false): Promise<Article> {
	const sql = database(config.rag);
	const article = await createArticle(sql, { logId, threadId: randomUUID(), postToLinkedIn });
	return run(config, sql, article, { articleId: article.id, logId, postToLinkedIn }, "start");
}

// Approve / Request changes / Reject: resume the paused run with your decision.
export async function reviewArticle(config: AgentConfig, id: number, decision: ReviewDecision): Promise<Article> {
	const sql = database(config.rag);
	const next: ArticleStatus = decision.action === "approve" ? "publishing" : decision.action === "revise" ? "drafting" : "rejected";
	if (!(await transition(sql, id, ["awaiting_review"], next))) throw new ArticleConflictError("This article isn't waiting for review any more. Refresh the page.");
	const article = (await getArticle(sql, id))!;
	return run(config, sql, article, new Command({ resume: decision }), decision.action);
}

// After an error or a timeout: continue from the last saved step.
export async function retryArticle(config: AgentConfig, id: number): Promise<Article> {
	const sql = database(config.rag);
	const article = await getArticle(sql, id);
	if (!article) throw new ArticleConflictError("Article not found.");
	const stuck = article.status === "drafting" || article.status === "publishing";
	const old = Date.now() - new Date(article.updated_at).getTime() > 3 * 60_000;
	if (!(article.status === "failed" || (stuck && old))) throw new ArticleConflictError("Only failed (or stuck) articles can be retried.");
	const resumeStatus: ArticleStatus = article.slug || article.status === "publishing" ? "publishing" : "drafting";
	await updateArticle(sql, id, { status: resumeStatus, error: null });
	const saver = checkpointer(config);
	let started = false;
	try {
		started = Boolean(await saver.getTuple({ configurable: { thread_id: article.thread_id } }));
	} finally {
		await saver.end().catch(() => {});
	}
	// No checkpoint yet (it failed before the first step finished): start the run again.
	const input: GraphInput = started ? null : { articleId: id, logId: article.log_id!, postToLinkedIn: article.post_to_linkedin };
	return run(config, sql, article, input, "retry");
}

// Take an article down. Also deletes its LinkedIn post (Medium copies are deleted on Medium).
export async function unpublishArticle(config: AgentConfig, id: number): Promise<{ article: Article; warning?: string }> {
	const sql = database(config.rag);
	const article = await getArticle(sql, id);
	if (!article || article.status !== "published") throw new ArticleConflictError("Only published articles can be unpublished.");
	let warning: string | undefined;
	if (article.linkedin_post_urn) {
		try {
			if (!config.linkedin) throw new Error("LinkedIn settings are missing.");
			await deletePost(sql, config.linkedin, article.linkedin_post_urn);
			await updateArticle(sql, id, { linkedin_post_urn: null });
		} catch (error) {
			warning = `The article is unpublished, but the LinkedIn post couldn't be deleted: ${(error as Error).message}. Delete it on LinkedIn.`;
		}
	}
	await updateArticle(sql, id, { status: "unpublished" });
	return { article: (await getArticle(sql, id))!, warning };
}

export async function republishArticle(config: AgentConfig, id: number): Promise<Article> {
	const sql = database(config.rag);
	if (!(await transition(sql, id, ["unpublished"], "published"))) throw new ArticleConflictError("Only unpublished articles can be published again.");
	return (await getArticle(sql, id))!;
}

// Delete the article and its LangGraph history. Published articles must be unpublished first.
export async function removeArticle(config: AgentConfig, id: number): Promise<void> {
	const sql = database(config.rag);
	const article = await getArticle(sql, id);
	if (!article) return;
	if (article.status === "published") throw new ArticleConflictError("Unpublish the article before deleting it.");
	if ((article.status === "drafting" || article.status === "publishing") && Date.now() - new Date(article.updated_at).getTime() < 3 * 60_000) {
		throw new ArticleConflictError("The agent is still working on this article. Try again in a few minutes.");
	}
	const saver = checkpointer(config);
	try {
		await saver.deleteThread(article.thread_id);
	} finally {
		await saver.end().catch(() => {});
	}
	await deleteArticle(sql, id);
}
