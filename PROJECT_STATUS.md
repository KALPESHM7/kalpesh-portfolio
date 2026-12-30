# Project Status

_Last updated: 2026-12-30 · branch `feature/article-agent` (stacked on `feature/rag-chatbot`)_

Local working copy: `C:\kalpesh-portfolio` (the old copy inside OneDrive can't run: OneDrive locks
`node_modules`).

Read this first if you are an agent (Claude Code, Cline, …) picking up this repo.
Update it when you finish a piece of work.

## Overview

Personal portfolio of Kalpesh M. Astro 7, deployed on **Vercel** (project
`kalpesh-portfolio`, deploys from `main`; other branches get preview URLs).
Database: **Neon** Postgres (project `kalpesh-portfolio`, branch `production`).
Images: **Vercel Blob**.

The site is static except the routes that export `prerender = false`
(`/admin/*`, `/api/*`), which run as Vercel functions via `@astrojs/vercel`.

## Theme (2026-12-08)
Professional dark theme: deep navy background, emerald accent (`--accent`), soft blue
secondary (`--secondary`). All public
colours are CSS variables defined in `:root` in `src/pages/index.astro`; components use only
`var(--…)`. Change the palette there. Admin pages (`/admin/*`) still use the old light/blue styles.

## Feature: Article agent (2026-12-30, branch `feature/article-agent`)
Guide: `docs/article-agent/README.md`. A LangGraph graph turns a learning log into an article + LinkedIn
post; you review it on the admin page (human in the loop), then it's published at `/articles/<slug>`.
- **Code:** `src/lib/agent/` (graph, prompts, run, articles, linkedin, markdown), `src/pages/api/admin/articles/`,
  `src/pages/api/admin/linkedin/`, `src/pages/articles/`, Articles section + "Create an article" checkbox on the
  admin page, "Read the full article" on log cards, "Articles" in the navbar.
- **DB (migrated 2026-12-30, additive):** `articles`, `integrations` (encrypted LinkedIn token), LangGraph
  checkpoints in schema `langgraph`.
- **Config:** `site` and `maxDuration: 60` in astro.config.mjs; optional `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`,
  `LINKEDIN_API_VERSION`.
- **Medium:** API closed to new users, so it's a manual "Import to Medium" (canonical stays on the portfolio).
- **Tested:** draft → request changes → approve → unpublish → delete, checkbox on save, reject, retry after a
  failure (continues from the checkpoint), in the browser and by script with real AI; LinkedIn OAuth, token
  refresh, posting, text escaping and delete against a fake LinkedIn server; `npm run eval:articles` 4/4.
- **Not yet done:** a real LinkedIn app (needs a LinkedIn Page). Test it after the user creates one.

## Feature: RAG chatbot (2026-12-18, branch `feature/rag-chatbot`)
Full guide: `docs/chatbot/README.md` (setup, code map, evals). Learning path: `docs/chatbot/learning-path.md`.
- **Content moved to `src/data/profile.ts`**: Hero, About, Skills, Projects, Experience, Contact and
  the footer now read from it, and the chatbot sends it with every question. Edit content there.
- **Code:** `src/lib/rag/` (plain TS, also used by `scripts/rag-index.ts` and `scripts/eval.ts`),
  `src/pages/api/chat/` (streaming SSE endpoint + feedback), `src/pages/api/admin/chat/` (status,
  re-index, gaps), `src/components/ChatWidget.astro`.
- **DB (migrated 2026-12-18, additive):** `log_chunks` (pgvector 768 + tsvector), `chat_usage`
  (rate limits), `chat_gaps`. Logs are indexed on save (admin POST/PUT); chunks cascade on delete.
- **Stack:** Gemini `gemini-embedding-001` embeddings; LLM fallback Groq → Gemini → OpenRouter via
  the OpenAI SDK; Langfuse via its HTTP ingestion API; `CHAT_MODE` classic (default) or agentic.
- **Verified without AI keys:** type check, build, audit 0; DB indexing/hybrid search/filters/rate
  limit/gaps against Neon with fake embeddings; classic, follow-up rewrite, abstain, 429 fallback and
  agentic tool loop with mocked providers; chat widget (streaming, citations, source links to
  `#log-<id>` cards) on desktop and mobile with a mocked stream.
- **Tested with real keys (2026-12-18):** 4 logs indexed (27 chunks); `MIN_SIMILARITY` calibrated
  to 0.62; evals: retrieval 100% / 0 false positives, classic answers 18/18, agentic 16/18; real
  chat in the browser (desktop + mobile) incl. a follow-up question and contact links.
  Fixes from real testing: gpt-oss writes 【1】 citations (normalized), Gemini 3 needs tool-call
  thought signatures, the agent added wrong type filters (filters now optional + retried
  without), Groq's 8k tokens/min limit (two Groq models + one short retry).
- **Not yet done:** add `GEMINI_API_KEY` + `GROQ_API_KEY` in Vercel (Production + Preview)
  before merging; Langfuse keys optional (👍/👎 buttons only appear when Langfuse is on).

## Content update (2026-12-09)
- **Skills** (`src/components/Skills.astro`): six cards of work skills (Backend, Databases,
  Cloud & Serverless AWS, Security, Data & Quality, Tools) plus a full-width dashed
  "Currently Learning" card for the FDE course (`learning` object). Move a skill from
  `learning` into `skillCategories` once it's used in a real project.
- **Hero**: new description and a "Now:" pill; edit it when the current focus changes.
- **Experience**: bullets rewritten around the work stack (Flask, PL/pgSQL, AWS serverless,
  JWT/RSA/AES-GCM, SES, FCM, pandas, pytest, SonarQube).
- **Footer**: Connect links are round SVG icon buttons (aria-label + title on each).
- Next: Certificates section (waiting for the list: name, issuer, date, verify link),
  project case studies with live demos (portfolio chatbot, learning-logs → Medium agent).

## Feature: Learning Logs

### What it does
- **Public section** (`#learning-logs` on the home page, between Projects and
  Experience, linked in the navbar). Read-only, no admin links.
  - Filter chips: All, Recaps, and the 8 most-used tags.
  - Two horizontal sliders (Recaps in green cards, then Daily Logs): 3 cards visible on
    desktop, 2 on tablet, 1 (with the next peeking) on phones. ‹ › arrow buttons (hidden when
    everything fits), swipe/trackpad scroll, and ←/→ keys when a row is focused. Each card shows its date.
  - Each row loads the latest 5; a "+N View all →" card at the end shows the rest.
  - Images sit in a fixed 16:10 frame and are shown whole (object-fit: contain), not cropped.
  - Each card: type badge, title, source (link if it's a URL), image,
    first 2 takeaways + "Show all 5 takeaways", tech-term chips with a
    tooltip on hover/focus/tap, tags, collapsible notes.
- **Admin page** `/admin/learning-logs` (sign in at `/admin/login`).
  - Form fields match the writing template: date (today or earlier, in
    Asia/Kolkata time), type, title, source, tags, image, 5 labelled
    takeaways, tech terms (add/remove rows), notes.
  - Image is resized in the browser to ≤1600 px wide WebP before upload.
  - List of all entries with **Edit** and **Delete**.

### Files
| Path | Purpose |
|---|---|
| `src/components/LearningLogs.astro` | Public section; fetches `/api/logs` in the browser and renders with DOM APIs (no `innerHTML`) |
| `src/pages/admin/login.astro` | Password sign-in page |
| `src/pages/admin/learning-logs.astro` | Admin form + entries list |
| `src/pages/api/logs.ts` | `GET` public list (CDN-cached 60 s) |
| `src/pages/api/admin/login.ts` / `logout.ts` | `POST` sign in / sign out |
| `src/pages/api/admin/logs/index.ts` | `GET` list (uncached), `POST` create |
| `src/pages/api/admin/logs/[id].ts` | `PUT` update, `DELETE` remove (also deletes the image) |
| `src/lib/learning-logs.ts` | Shared types, takeaway labels, limits, timezone (browser + server) |
| `src/lib/server/db.ts` | Neon queries (`@neondatabase/serverless`, HTTP driver) |
| `src/lib/server/auth.ts` | Password check + signed HttpOnly session cookie (7 days) |
| `src/lib/server/images.ts` | Vercel Blob upload/delete |
| `src/lib/server/validate.ts` | Server-side validation of the form |
| `db/schema.sql` | Table definition (idempotent) |
| `scripts/migrate.mjs` | Applies `db/schema.sql` → `npm run db:migrate` |

### API
All admin routes need the `admin_session` cookie; otherwise `401`.
Write requests are multipart form data; Astro's `checkOrigin` rejects cross-site posts.

| Method | Route | Notes |
|---|---|---|
| GET | `/api/logs` | Public. Array of entries, newest first |
| POST | `/api/admin/login` | Form field `password`; redirects |
| POST | `/api/admin/logout` | Clears cookie; redirects |
| GET | `/api/admin/logs` | Same data, never cached |
| POST | `/api/admin/logs` | Fields: `log_date`, `log_type`, `title`, `source`, `tags` (comma-separated), `takeaway_0`…`takeaway_4`, repeated `term`/`meaning`, `notes`, optional `image` file |
| PUT | `/api/admin/logs/:id` | Same fields; new `image` replaces old; `remove_image=1` drops it |
| DELETE | `/api/admin/logs/:id` | 204 |

### Database: `learning_logs`
`id`, `log_date DATE`, `log_type` (`single|daily|weekly|monthly`), `title`,
`source`, `image_url`, `tags TEXT[]`, `takeaways JSONB` (exactly 5 strings, in
the order of `TAKEAWAY_LABELS`), `tech_terms JSONB` (`[{term, meaning}]`),
`notes`, `created_at`, `updated_at`. Index on `(log_date DESC, created_at DESC)`.

### Environment variables
Defined in `astro.config.mjs` (`env.schema`), read via `astro:env/server`.
Template: `.env.example`. **Never commit `.env`.**

| Name | Where to get it |
|---|---|
| `DATABASE_URL` | Neon → Connect → pooled connection string |
| `ADMIN_PASSWORD` | You choose; ≥ 12 characters (changing it signs out all sessions) |
| `BLOB_READ_WRITE_TOKEN` | **Local `.env` only.** Vercel → Storage → Blob store → `.env.local` tab. On Vercel the connected store adds `BLOB_STORE_ID` instead, and `@vercel/blob` authenticates with Vercel's OIDC token (see `src/lib/server/images.ts`); no token variable is needed there |

Set them in `.env` locally and in Vercel → Settings → Environment Variables
(Production **and** Preview).

## How to run
```sh
npm install
cp .env.example .env      # then fill in the three values
npm run db:migrate        # once, creates the table in Neon
npm run dev               # http://localhost:4321  (admin: /admin/login)
npm run check             # type check
npm run build
```

## Verified (2026-12-03, locally, without a database)
- `npm run build` and `npm run check` pass; `npm audit` reports 0 vulnerabilities
  (transitive fixes pinned via `overrides` in `package.json`).
- Auth: admin page redirects to login; wrong password rejected; forged cookie
  rejected; cross-site POST rejected (403).
- Validation: future date, bad type, missing takeaway, term without meaning,
  non-image upload all return 400 with a clear message.
- Public section rendered with sample data (desktop + mobile width): filters,
  recaps, date groups, top-5 + View all, escaping of `<script>` titles and
  `javascript:` sources.

## Not yet done / next steps
- [x] `.env` filled in locally (2026-12-03).
- [x] `npm run db:migrate` run against Neon. Note: Neon already had an empty `learning_logs` table from an
      earlier Cline attempt (`media_url`, no `updated_at`, no CHECKs). The migration upgraded it additively
      (added `image_url`, `updated_at`, defaults); the unused `media_url` column remains. Dropping and
      recreating it would also add the CHECK constraints; only do that while the table is empty.
- [x] The old table's `VARCHAR(255)` columns (`title`, `source`, `log_type`) widened to `TEXT`; a long
      source URL failed with "value too long for type character varying(255)". Source limit is now 2000 chars.
- [x] Login page has a show/hide password (eye) button. Admin image field: "✕ Remove image" button
      (clears a newly picked file; when editing, deletes the saved image on "Save changes").
- [x] End-to-end against Neon (no image): create, public list, update, delete, 404 on missing id all pass.
- [x] Blob store is **public** (a private store rejects uploads with "Cannot use public access on a
      private store"; the first one was private and was replaced).
- [x] End-to-end with images: upload, replace (old blob deleted), remove_image=1, delete entry
      (blob deleted). Store and table left empty after testing.
- [ ] Add the three env vars in Vercel, push the branch, test the preview URL, then merge to `main`.
- [ ] Optional later: chatbot over the logs (takeaways + tech terms are structured for it),
      login rate limiting beyond the 1 s delay, pagination if entries grow past a few hundred.
