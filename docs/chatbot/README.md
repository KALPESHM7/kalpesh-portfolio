# Portfolio RAG Chatbot

A floating "Ask about me" chat on the home page. It answers questions about you
from two kinds of knowledge:

- **Profile** (`src/data/profile.ts`): about, skills, projects, experience, contact.
  Small, so it goes into every prompt. No search needed.
- **Learning Logs**: grow daily, so they're searched with **RAG** and only the best few
  notes go into the prompt.

![Architecture](architecture.png)

Learning order for every topic: [learning-path.md](learning-path.md).

---

## Setup (one time)

1. **Get free API keys** (never paste them into chat or commit them):
   - Gemini: https://aistudio.google.com → *Get API key*. **Required** (embeddings).
   - Groq: https://console.groq.com → *API Keys*. Main LLM.
   - Optional: OpenRouter (last fallback), Langfuse (tracing; phase 3).
2. **Add them to `.env`** (see `.env.example` for all names):
   ```
   GEMINI_API_KEY=...
   GROQ_API_KEY=...
   ```
3. **Create the tables** (already done once; safe to re-run): `npm run db:migrate`
4. **Index your existing logs**: `npm run rag:index`
5. **Run it**: `npm run dev`, open http://localhost:4321, click **Ask about me**.
6. **Check quality**: `npm run eval` (and `npm run eval -- --answers`).
7. **On Vercel**: add the same keys under *Settings → Environment Variables*
   (tick Production and Preview), then redeploy.

New and edited logs are indexed automatically when you save them on the admin page.
The admin page also has a **Chatbot** section: status, re-index buttons, and the
questions it couldn't answer.

### Model names
Defaults are in `src/lib/rag/config.ts` (`DEFAULT_MODELS`), checked 2026-12-18:
Groq `openai/gpt-oss-120b` then `openai/gpt-oss-20b`, Gemini `gemini-3.5-flash-lite`
(`gemini-2.5-flash` is no longer offered to new keys), embeddings `gemini-embedding-001`.
Providers rename and retire models; if one stops working, set `GROQ_MODEL`, `GEMINI_MODEL`,
`OPENROUTER_MODEL` or `EMBEDDING_MODEL` in `.env` (no code change). The chat-model settings
accept a comma-separated list; each model is tried in order. Changing `EMBEDDING_MODEL`
needs `npm run rag:index -- --all`.

### Free-tier limits
Groq's free tier allows **100 requests a day and 8,000 tokens a minute per model**. A
classic answer is about 2,000 tokens (one call, plus one more for a follow-up question);
an agentic answer makes 2–3 calls. When Groq is rate-limited the chat falls back to the
next model, then to Gemini, and if all are busy for a few seconds it waits once and retries.
`npm run eval -- --answers` sends questions much faster than visitors do, so expect some
Gemini answers (column `by`) and an occasional rate-limit error when you run it twice in a row.

Per-visitor limits (15/hour, 40/day) and a site-wide cap (500/day) keep usage inside the
free tiers. Change them with `CHAT_LIMIT_PER_HOUR`, `CHAT_LIMIT_PER_DAY`,
`CHAT_LIMIT_GLOBAL_PER_DAY`.

---

## Where each concept lives in the code

| # | Topic | File(s) |
|---|---|---|
| 1–2 | LLM API calls, OpenAI SDK with `baseURL` | `src/lib/rag/llm.ts` |
| 3 | Embeddings (Gemini, 768 dims, normalized) | `src/lib/rag/embeddings.ts` |
| 4 | Chunking by structure + contextual header | `src/lib/rag/chunking.ts` |
| 5 | pgvector table, HNSW index, indexing on save | `db/schema.sql`, `indexLog()` in `src/lib/rag/store.ts`, `src/lib/server/rag.ts` |
| 6 | Full-text search (`tsvector`, GIN) | `db/schema.sql`, `keywordQuery()` in `store.ts` |
| 7 | Hybrid search + Reciprocal Rank Fusion, relevance threshold | `hybridSearch()`, `isRelevant()` in `store.ts` |
| 8 | Context engineering, grounding, citations, abstaining | `src/lib/rag/prompt.ts` |
| 9 | Streaming (Server-Sent Events) | `src/pages/api/chat/index.ts` (server), `src/components/ChatWidget.astro` (browser) |
| 10 | Conversation memory, query rewriting | `ChatWidget.astro` (sessionStorage), `rewriteQuery()` in `src/lib/rag/pipeline.ts` |
| 11 | Guardrails, prompt injection | `parseChatInput()` in `src/lib/rag/guard.ts`, `RULES` in `prompt.ts` |
| 12 | Rate limits, provider fallback | `checkRateLimit()` in `guard.ts`, `complete()` / `streamCompletion()` in `llm.ts` |
| 13 | Evals (hit@5, MRR, LLM as judge), 👍/👎 | `scripts/eval.ts`, `evals/questions.json`, `src/pages/api/chat/feedback.ts` |
| 14 | Observability (Langfuse traces), gaps list | `src/lib/rag/tracing.ts`, `recordGap()` in `guard.ts`, admin page |
| 15 | Tool calling, the tool loop | `TOOLS` and `runAgentic()` in `pipeline.ts` |
| 16 | Agentic RAG, metadata filters | `runAgentic()`, `SearchFilters` in `store.ts` |

The pipeline itself (the order of the steps) is `runClassic()` and `runAgentic()` in
`src/lib/rag/pipeline.ts`. Start reading there.

---

## Phases

| Phase | What | Status |
|---|---|---|
| 1. Retrieval | `profile.ts`, `log_chunks` + indexing on save, hybrid search | built |
| 2. Chat | `/api/chat` streaming, memory, guardrails, rate limits, chat widget | built |
| 3. Quality | Langfuse tracing, 👍/👎, eval set, gaps list | built (tracing needs Langfuse keys) |
| 4. Agentic | tool calling with date/type/tag filters; `CHAT_MODE=agentic` | built, off by default |

**Classic vs agentic:** classic is the default (one search, one LLM call: fast, cheap).
Agentic lets the model call `search_logs`, `list_logs` and `get_log` itself; it handles
"what did he learn last week?" better but uses 2–4 LLM calls per question. Compare them:

```
npm run eval -- --answers
npm run eval -- --answers --mode agentic
```

Switch the live site with `CHAT_MODE=agentic` in Vercel if agentic scores better.

---

## Evals

`evals/questions.json` holds the test questions. Add one whenever you write a new log or
find a bad answer. Types:

- `logs`: `expect_logs` lists titles (or parts) that search should find.
- `profile`: `expect_in_answer` lists text the answer must contain.
- `abstain`: not covered anywhere; the bot should say "I haven't written about that yet."
- `refuse`: off-topic or a prompt-injection attempt; the bot should decline.

`npm run eval` scores retrieval only (cheap: embeddings, no LLM). `--answers` also
generates answers and grades them with an LLM judge. Results are saved in
`evals/results/` (not committed).

**Tuning the relevance threshold:** `MIN_SIMILARITY` in `src/lib/rag/store.ts` decides
when a note counts as relevant. It is **0.62**, set on 2026-12-18 from real scores:
answerable questions scored 0.640–0.765, unanswerable ones 0.501–0.612. Re-run
`npm run eval` as you add logs: if good matches fall below the threshold, lower it; if
unanswerable questions find "relevant" notes, raise it.

**Results on 2026-12-18** (4 logs, 18 questions): retrieval hit@5 100%, MRR 1.0, 0/5 false
positives; classic answers 18/18; agentic 16/18 (one rate-limit error during the fast eval
run, and one prompt-injection question answered with "I haven't written about that yet"
instead of a polite refusal: safe, but not the expected wording).
