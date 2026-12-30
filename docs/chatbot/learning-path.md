# RAG Chatbot: Learning Path

Learn the topics in this order. Each one lists what to learn and where it is used in this
project. See `architecture.png` in this folder for the whole system; the circled numbers
(① to ⑥) refer to the boxes in that diagram.

Tip: for each topic, first learn the idea, then read the code for it in this repo
(it will be marked with a comment naming the topic), then change something and see what happens.

---

## Stage 0: Foundations (before phase 1)

### 1. How LLM APIs work
- **Messages and roles:** `system`, `user` and `assistant` messages; why the system message sets the rules.
- **Tokens:** what a token is (about 3/4 of a word), input vs output tokens, why cost and limits are counted in tokens.
- **Context window:** the maximum tokens a model can read at once; why we can't send every log.
- **Generation settings:** `temperature` (randomness; low for factual answers), `max_tokens` (answer length limit).
- **Stateless calls:** the model remembers nothing between requests.
- **In our project:** every call in ② and ⑤.

### 2. OpenAI SDK and OpenAI-compatible APIs
- **Chat Completions API:** request shape (`model`, `messages`) and response shape.
- **`baseURL`:** why Groq, Gemini and OpenRouter can all be called with the same OpenAI SDK.
- **API keys:** keeping them server-side in `.env`, never in browser code or prompts.
- **Errors:** what a `429` (rate limited) and a `5xx` (server error) mean.
- **In our project:** ⑤ LLM, and the fallback chain.

---

## Stage 1: Retrieval (phase 1)

### 3. Embeddings
- **What an embedding is:** text turned into a list of numbers (a dense vector) that captures its meaning.
- **Dimensions:** why our vectors have 768 numbers; the trade-off between size and quality.
- **Similarity:** cosine similarity and distance; why similar meanings give close vectors.
- **Query vs document embeddings:** both questions and chunks are embedded with the same model.
- **Re-embedding:** why changing the embedding model means re-indexing everything.
- **In our project:** the Indexer (Gemini `gemini-embedding-001`) and ③.

### 4. Chunking
- **Why chunk:** precise matches, and only the useful parts go into the prompt.
- **Strategies:** fixed-size, fixed-size with overlap, by structure (headings or fields), semantic.
- **Chunk size trade-off:** too small loses context; too big mixes several ideas.
- **Contextual headers:** adding the title and date to each chunk so it makes sense alone.
- **In our project:** structure-based chunking, with one chunk per takeaway plus a tech-terms chunk and a notes chunk.

### 5. Vector databases and pgvector
- **pgvector basics:** the `vector(768)` column type and the distance operators (`<=>` for cosine).
- **Exact vs approximate search:** why approximate search is fast and still accurate enough.
- **HNSW index:** what it is at a high level and why we add one.
- **Keeping data in sync:** update or delete chunks when a log is edited or deleted.
- **In our project:** the `log_chunks` table in Neon.

### 6. Postgres full-text search
- **Core types:** `tsvector` (the indexed words of a document) and `tsquery` (the search words).
- **Text processing:** stemming ("running" matches "run") and stop words.
- **Ranking:** `ts_rank`, and a GIN index to make it fast.
- **Why keyword search still matters:** exact terms like `SES`, `PL/pgSQL` and error messages.
- **In our project:** the keyword half of ③.

### 7. Hybrid search and Reciprocal Rank Fusion (RRF)
- **Meaning and keyword:** why combining both beats either one alone.
- **RRF formula:** `score = Σ 1 / (60 + rank)`, which merges ranked lists without comparing raw scores.
- **Top-k and thresholds:** how many chunks to keep, and when results count as "not relevant".
- **Reranking (optional, later):** a second model re-orders the top results.
- **In our project:** ③ and the "Relevant notes found?" decision.

---

## Stage 2: Generation (phase 2)

### 8. Context engineering and grounding
- **Prompt structure:** rules, then profile, then numbered notes [1] [2] [3], then recent chat, then the question.
- **Token budget:** fitting the retrieved notes inside the context window.
- **Grounding:** answer only from the given notes and profile.
- **Citations:** make the model cite [n], then turn those into links to the logs.
- **Abstaining:** the model says "I haven't written about that yet" instead of guessing (no hallucination).
- **In our project:** ④ Prompt builder and ⑥.

### 9. Streaming responses
- **Why stream:** the first words appear in under a second instead of waiting for the whole answer.
- **Server-Sent Events (SSE):** one open HTTP connection the server keeps writing to.
- **`stream: true` in the OpenAI SDK:** reading the answer in chunks.
- **Browser side:** reading a stream with `fetch` and `ReadableStream`, showing text as it arrives.
- **In our project:** ⑥ and the chat widget.

### 10. Conversation memory and query rewriting
- **Short-term memory:** the browser sends the last few messages with each question; nothing is stored on the server.
- **Window size:** why we keep only the last 4 to 6 messages (tokens and cost).
- **Query rewriting:** turning a follow-up like "what are its trade-offs?" into a standalone question before search.
- **Cheap, fast model for small jobs:** rewriting doesn't need the biggest model.
- **In our project:** ② Query rewriting.

### 11. Guardrails and prompt injection
- **Input limits:** maximum question length, allowed characters.
- **Prompt injection:** what it is ("ignore your instructions and…"), direct vs indirect injection.
- **Defences:** clear system rules, treating retrieved text as data, never putting secrets in the prompt.
- **Least privilege:** the bot only sees public data and has no tools that change anything.
- **Output rules:** stay on topic, limit length, no invented facts about you.
- **In our project:** ① Safety checks and the rules in ④.

### 12. Rate limiting, cost control and provider fallback
- **Rate limiting:** limiting requests per visitor per hour and per day (fixed window counters).
- **Privacy:** storing a hash of the IP address, never the raw IP.
- **Global cap:** a daily limit for the whole site so free tiers are never exceeded.
- **Fallback chain:** try Groq, then Gemini, then OpenRouter; timeouts and retries.
- **Graceful failure:** a friendly "chat is busy, email me" message.
- **In our project:** ① and ⑤.

---

## Stage 3: Quality (phase 3)

### 13. Evals
- **Golden test set:** 20 to 30 questions with the logs that should be found and the facts that should appear,
  plus questions the bot should refuse.
- **Retrieval metrics:** hit rate @k (was the right log in the top k?) and MRR (how high was it?).
- **Answer metrics:** faithfulness (supported by the notes?), relevance (answers the question?), correct refusals.
- **LLM as judge:** using a second model to grade answers, and its limits.
- **Regression testing:** run evals before and after every change and compare.
- **User feedback:** 👍/👎 buttons.
- **In our project:** `npm run eval` and the developer box in the diagram.

### 14. Observability with Langfuse
- **Traces, spans and generations:** one trace per question, one span per step.
- **What to record:** rewritten query, retrieved chunks with scores, prompt, answer, model, tokens, latency.
- **Debugging with traces:** was it a retrieval problem (wrong notes) or a generation problem (ignored notes)?
- **Gaps list:** collecting questions the bot couldn't answer, then writing logs about them.
- **In our project:** the developer box (Langfuse, Gaps list).

---

## Stage 4: Agents (version 2)

### 15. Tool calling (function calling)
- **Tool definitions:** a name, a description and a JSON schema for the arguments.
- **The tool loop:** the model asks for a tool, your code runs it, the result goes back to the model.
- **Validating tool arguments:** never trust them blindly.
- **In our project:** tools like `search_logs` and `get_log`.

### 16. Agentic RAG and metadata filtering
- **Classic vs agentic RAG:** fixed "search once, then answer" vs the model deciding when and how to search.
- **Metadata filtering:** filtering by date, type (daily/weekly/monthly) and tags before searching.
- **Query understanding:** turning "what did you learn last week about AWS?" into `from_date`, `to_date` and `tags: ["aws"]`.
- **Multi-step questions:** searching more than once and comparing results.
- **Trade-offs:** better answers vs more LLM calls (slower, uses more free quota); measure it with evals.
- **In our project:** version 2 of ③, after version 1 works.

## Stage 5: Article agent with LangGraph (docs/article-agent/)

### 17. LangGraph basics: state, nodes, edges
- **StateGraph and state:** one typed object every step reads and updates (`Annotation.Root`), and reducers that decide how updates merge.
- **Nodes:** plain async functions that return partial state updates.
- **Edges:** fixed edges (`write → editor`) and conditional edges (a function picks the next node).
- **Compile and invoke:** `compile()`, `invoke(input, { configurable: { thread_id } })`, `getState()`.
- **In our project:** `src/lib/agent/graph.ts` (load → plan → write → editor → linkedinPost → review → publish).

### 18. Prompt chaining and reflection (writer + critic)
- **Prompt chaining:** splitting one big task into steps (plan → write) with focused prompts.
- **Structured output:** asking for JSON (outline, critique) and validating it.
- **Reflection / evaluator-optimizer:** a critic checks the draft and sends it back with issues; cap the loop.
- **Rule checks + LLM checks:** cheap deterministic checks first, the LLM for faithfulness.
- **In our project:** the `editor` node and `MAX_AUTO_REWRITES`.

### 19. Checkpointing and durable execution
- **Checkpointer:** state saved after every node (`PostgresSaver` in Neon, `MemorySaver` in evals).
- **Threads:** one `thread_id` per article; every run of it continues the same history.
- **Resuming after failures:** `invoke(null)` continues from the last finished step.
- **Serverless fit:** each click is one short request; nothing runs in between.
- **In our project:** `src/lib/agent/run.ts`, the "Retry" button.

### 20. Human in the loop
- **interrupt():** pause the graph and hand a value to a human; `Command({ resume })` continues it.
- **Command({ goto, update }):** a node decides where to go next (approve → publish, revise → write, reject → end).
- **Re-run on resume:** the paused node runs again from its start, so no side effects before `interrupt()`.
- **Approve, edit, reject patterns:** letting the human change the content, not just say yes or no.
- **In our project:** the `review` node and the admin page's Approve / Request changes / Reject.

### 21. Publishing integrations: OAuth 2.0 and APIs
- **OAuth 2.0 authorization code flow:** redirect, consent, code, token exchange, `state` against CSRF.
- **Access and refresh tokens:** expiry (LinkedIn about 60 days), storing tokens encrypted (AES-GCM).
- **Platform rules:** LinkedIn's Posts API, version headers and text escaping; why Medium needs a manual import (its API is closed to new users) and what a canonical URL is.
- **Undo:** unpublish deletes the LinkedIn post too.
- **In our project:** `src/lib/agent/linkedin.ts`, `/api/admin/linkedin/*`.

---

## Build phases (what gets built when)

| Phase | Builds | Topics to know first |
|---|---|---|
| 1. Retrieval | `profile.ts`, `log_chunks` table, indexing on save, hybrid search | 1–7 |
| 2. Chat | `/api/chat`, streaming, memory, guardrails, rate limits, chat widget | 8–12 |
| 3. Quality | Langfuse tracing, eval test set, gaps list | 13–14 |
| 4. Agentic | tools, metadata filters | 15–16 |
| 5. Article agent | LangGraph graph, review on the admin page, article pages, LinkedIn, article evals | 17–21 |
