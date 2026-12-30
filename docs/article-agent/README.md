# Article agent (LangGraph)

Turns a learning log into a blog article and a LinkedIn post. **You review everything
before it goes live.**

```
Save a log with ✍ "Create an article" ticked (or click ✍ Article on any entry)
  → the agent drafts it (about 15-40 s)
  → you review it on the admin page: edit, Request changes, Approve, or Reject
  → Approve publishes it on your portfolio (/articles/...) and, optionally, LinkedIn
  → Medium: one-click "Import to Medium" (about 30 s, manual)
```

Learning order for the concepts: stage 5 of [../chatbot/learning-path.md](../chatbot/learning-path.md).

## The graph

```mermaid
flowchart LR
  START((start)) --> load[load<br/>log + related logs]
  load --> plan[plan<br/>title, outline]
  plan --> write[write<br/>article]
  write --> editor{editor<br/>rule checks + LLM critic}
  editor -- "issues (max 2 rewrites)" --> write
  editor -- ok --> linkedinPost[linkedinPost]
  linkedinPost --> prepareReview[prepareReview<br/>save draft]
  prepareReview --> review[/review ⏸ you decide/]
  review -- approve --> publish[publish<br/>portfolio + LinkedIn]
  review -- "request changes" --> write
  review -- reject --> END((end))
  publish --> END
```

Every step's result is saved in Neon (the **checkpointer**), so the run can stop and
continue later: while it waits for your review, after a timeout, or after an error
(the **Retry** button continues from the last finished step).

## Setup

1. **Database** (already done once; safe to re-run): `npm run db:migrate`. This creates
   `articles`, `integrations` and LangGraph's checkpoint tables (schema `langgraph`).
2. **Keys:** it uses the chatbot's `GEMINI_API_KEY` and `GROQ_API_KEY`. Nothing new is
   needed unless you want LinkedIn.
3. **Site address:** `site` in `astro.config.mjs` (now `https://kalpesh-portfolio-two.vercel.app`).
   Article links, canonical URLs and LinkedIn posts use it. Change it if you add a domain.

### LinkedIn (optional)

1. Go to https://www.linkedin.com/developers/apps and click **Create app**. LinkedIn asks for
   a **LinkedIn Page** to link the app to. If you don't have one, create a simple page
   for yourself (it's free) or use your company's page if you're allowed to.
2. In the app's **Products** tab, add **Share on LinkedIn** and **Sign In with LinkedIn using
   OpenID Connect**. Both are self-serve.
3. In the **Auth** tab:
   - Copy **Client ID** and **Primary Client Secret** into `.env` as `LINKEDIN_CLIENT_ID` and
     `LINKEDIN_CLIENT_SECRET` (never paste them anywhere else).
   - Under **Authorized redirect URLs** add both:
     - `http://localhost:4321/api/admin/linkedin/callback`
     - `https://kalpesh-portfolio-two.vercel.app/api/admin/linkedin/callback`
4. Restart `npm run dev`. On the admin page, under **Articles**, click **Connect LinkedIn**.
5. On Vercel, add the same two variables (Production, plus Preview if you test there), then
   connect once on the live admin page.

The connection lasts about 60 days. When it expires, the admin page says so and you click
**Reconnect LinkedIn**. If LinkedIn gives the app a refresh token, renewal is automatic.

### Medium

Medium stopped giving out API tokens to new users, so automatic posting isn't possible.
After you approve an article, click **Import to Medium**: the article link is copied and
Medium's import page opens. Paste the link, click Import, check the draft and publish.
Medium marks your portfolio as the original (canonical) source, so search engines credit
your site. Optionally paste the Medium link back on the admin page; the article page then
shows "Also on Medium".

## Undo ("revoke")

| What | How |
|---|---|
| Don't want an article | **Reject** it (nothing was published), then **Delete** |
| Take a published article down | **Unpublish**: the page shows "not found" within about 5 minutes (CDN cache) and its LinkedIn post is deleted. **Publish again** brings it back |
| Medium copy | Delete it on Medium (the app can't reach Medium) |
| Stop LinkedIn sharing | **Disconnect** on the admin page. To revoke on LinkedIn's side too: LinkedIn → Settings → Data privacy → Permitted services |
| Turn the feature off | Just don't tick "Create an article". Nothing runs on its own |

## Costs (all free tiers)

- One article is about 5-7 LLM calls (plan, write, editor, maybe 1-2 rewrites, LinkedIn post).
  Groq's free tier has 100 requests a day per model, with Gemini as fallback, so even
  several articles a day fit.
- LinkedIn's Share API, Neon, Vercel and Medium import cost nothing.
- Article pages are cached by Vercel's CDN, so visitors rarely touch the database.

## Evals

```
npm run eval:articles              # draft and grade an article for every log (nothing is saved)
npm run eval:articles -- --log 9   # one log
```

Rule checks (length, sections, Key takeaways, LinkedIn length and hashtags) plus an LLM
judge scoring faithfulness, clarity, structure and the LinkedIn post from 1 to 5, and
listing unsupported claims. Results go to `evals/results/articles-*.json`.

**2026-12-30 (4 logs):** 4/4 passed. Average faithfulness 4.8, clarity 5.0, structure
5.0, LinkedIn 5.0. Drafts take 6-20 s.

## Where each concept lives in the code

| Concept | File |
|---|---|
| State, nodes, edges, conditional edge, Command | `src/lib/agent/graph.ts` |
| Prompts (plan, write, editor, LinkedIn) and fact rules | `src/lib/agent/prompts.ts` |
| Checkpointer, start / resume / retry, unpublish | `src/lib/agent/run.ts` |
| Human in the loop (interrupt + resume) | `review` in `graph.ts`, `src/pages/api/admin/articles/[id]/review.ts`, admin page |
| Articles table | `src/lib/agent/articles.ts`, `db/schema.sql` |
| Safe Markdown rendering (LLM output is untrusted) | `src/lib/agent/markdown.ts` |
| LinkedIn OAuth, encrypted token, posts | `src/lib/agent/linkedin.ts`, `src/pages/api/admin/linkedin/` |
| Public pages | `src/pages/articles/`, `src/components/ArticleLayout.astro` |
| Langfuse tracing (one trace per run, grouped by article) | `traced()` and `llm()` in `graph.ts` |
| Evals | `scripts/article-eval.ts` |
