// POST /api/chat: the chatbot endpoint (see docs/chatbot/architecture.png).
// Body: { messages: [{ role: "user" | "assistant", content: string }, ...] }
// Response: a Server-Sent Events stream (topic 9) with these events:
//   meta    { traceId }            sent first
//   delta   { text }               pieces of the answer, in order
//   sources [{ n, log_id, ... }]   the learning logs the answer cited
//   done    {}                     finished
//   error   { message }            something failed (shown to the visitor)
import type { APIRoute } from "astro";
import { contact } from "../../../data/profile";
import { missingChatSettings } from "../../../lib/rag/config";
import { InputError, checkRateLimit, hashIp, parseChatInput, recordGap } from "../../../lib/rag/guard";
import { AllProvidersFailedError } from "../../../lib/rag/llm";
import { runChat } from "../../../lib/rag/pipeline";
import { Trace } from "../../../lib/rag/tracing";
import { getRag } from "../../../lib/server/rag";

export const prerender = false;

const json = (body: unknown, status: number) =>
	Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const LIMIT_MESSAGES = {
	hour: "You've asked a lot of questions this hour. Please try again a bit later.",
	day: "You've reached today's question limit. Please come back tomorrow.",
	global: "The chat has reached its daily limit. Please try again tomorrow.",
};

function visitorIp(request: Request, clientAddress: () => string): string {
	try {
		return clientAddress();
	} catch {
		return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
	}
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
	const { config, sql } = getRag();

	const missing = missingChatSettings(config);
	if (missing.length) {
		console.error("Chatbot is missing settings:", missing.join(", "));
		return json({ error: "The chat isn't set up yet." }, 503);
	}

	// ① Safety checks (topic 11): only short, well-formed chats get through.
	let input: ReturnType<typeof parseChatInput>;
	try {
		input = parseChatInput(await request.json());
	} catch (error) {
		return json({ error: error instanceof InputError ? error.message : "Invalid request." }, 400);
	}

	// ① Rate limits (topic 12). The IP is hashed with a server secret, never stored raw.
	try {
		const limit = await checkRateLimit(sql, config, hashIp(visitorIp(request, () => clientAddress), config.databaseUrl));
		if (!limit.allowed) return json({ error: LIMIT_MESSAGES[limit.reason!] }, 429);
	} catch (error) {
		console.error("Rate limit check failed", error);
		return json({ error: "The chat is unavailable right now." }, 503);
	}

	const trace = new Trace(config, "portfolio-chat", { question: input.question, history: input.history }, [config.mode]);
	const encoder = new TextEncoder();

	const body = new ReadableStream({
		async start(controller) {
			const send = (event: string, data: unknown) => {
				try {
					controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
				} catch {
					// The visitor closed the chat; keep going so the trace is still saved.
				}
			};
			send("meta", { traceId: trace.enabled ? trace.id : null });

			try {
				const result = await runChat({
					config,
					sql,
					question: input.question,
					history: input.history,
					trace,
					onDelta: (text) => send("delta", { text }),
				});
				send("sources", result.sources.map(({ n, log_id, title, log_date, log_type }) => ({ n, log_id, title, log_date, log_type })));
				send("done", {});

				// Topic 14: remember questions the bot couldn't answer.
				if (result.abstained) await recordGap(sql, input.question).catch((e) => console.error("recordGap failed", e));

				await trace.flush(result.answer, {
					mode: result.mode,
					provider: result.provider,
					model: result.model,
					searchQueries: result.searchQueries,
					abstained: result.abstained,
					cited: result.sources.map((s) => s.title),
				});
			} catch (error) {
				console.error("Chat failed", error);
				const busy = error instanceof AllProvidersFailedError;
				send("error", {
					message: busy
						? `The chat is busy right now. Please try again in a minute, or email ${contact.email}.`
						: `Something went wrong. Please try again, or email ${contact.email}.`,
				});
				await trace.flush(null, { error: String(error) });
			} finally {
				try {
					controller.close();
				} catch {
					// already closed
				}
			}
		},
	});

	return new Response(body, {
		headers: {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Accel-Buffering": "no",
		},
	});
};
