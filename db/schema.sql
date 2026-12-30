-- Learning Logs schema. Safe to run more than once (npm run db:migrate).

CREATE TABLE IF NOT EXISTS learning_logs (
  id          SERIAL PRIMARY KEY,
  log_date    DATE        NOT NULL,
  log_type    TEXT        NOT NULL DEFAULT 'single'
              CHECK (log_type IN ('single', 'daily', 'weekly', 'monthly')),
  title       TEXT        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  source      TEXT,                                   -- URL or book / course name
  image_url   TEXT,                                   -- public Vercel Blob URL
  tags        TEXT[]      NOT NULL DEFAULT '{}',      -- lowercase, e.g. {cli,linux}
  takeaways   JSONB       NOT NULL                    -- exactly 5 strings, in the order of
              CHECK (jsonb_typeof(takeaways) = 'array' AND jsonb_array_length(takeaways) = 5),
                                                      -- TAKEAWAY_LABELS in src/lib/learning-logs.ts
  tech_terms  JSONB       NOT NULL DEFAULT '[]'       -- [{"term": "...", "meaning": "..."}]
              CHECK (jsonb_typeof(tech_terms) = 'array'),
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Upgrade path for an older learning_logs table (created by an earlier prompt
-- with media_url and without updated_at). Additive only; no data is removed.
-- The old media_url column, if present, is unused.
ALTER TABLE learning_logs ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE learning_logs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- The old table used VARCHAR(255); widen to TEXT (lossless) so long source URLs fit.
ALTER TABLE learning_logs ALTER COLUMN title TYPE TEXT;
ALTER TABLE learning_logs ALTER COLUMN source TYPE TEXT;
ALTER TABLE learning_logs ALTER COLUMN log_type TYPE TEXT;
ALTER TABLE learning_logs ALTER COLUMN tags SET DEFAULT '{}';
ALTER TABLE learning_logs ALTER COLUMN tech_terms SET DEFAULT '[]';

CREATE INDEX IF NOT EXISTS learning_logs_date_idx
  ON learning_logs (log_date DESC, created_at DESC);

-- ---------------------------------------------------------------------------
-- Chatbot (RAG). See docs/chatbot/. All additive; the tables above are untouched.
-- ---------------------------------------------------------------------------

-- Topic 5: pgvector adds the "vector" column type and similarity search.
CREATE EXTENSION IF NOT EXISTS vector;

-- Topic 4: each learning log is split into chunks (one per takeaway, plus tech
-- terms and notes). Each chunk stores its text, its embedding, and a copy of the
-- log's metadata (date, type, tags) for filtering (topic 16).
CREATE TABLE IF NOT EXISTS log_chunks (
  id               BIGSERIAL   PRIMARY KEY,
  log_id           INTEGER     NOT NULL REFERENCES learning_logs (id) ON DELETE CASCADE,
  position         SMALLINT    NOT NULL,
  kind             TEXT        NOT NULL,             -- takeaway | terms | notes
  content          TEXT        NOT NULL,
  embedding        vector(768) NOT NULL,             -- topic 3
  embedding_model  TEXT        NOT NULL,             -- re-index when the model changes
  log_date         DATE        NOT NULL,
  log_type         TEXT        NOT NULL,
  tags             TEXT[]      NOT NULL DEFAULT '{}',
  -- Topic 6: full-text search vector, kept up to date by Postgres itself.
  tsv              tsvector    GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (log_id, position)
);

-- Topic 5: HNSW index for fast approximate nearest-neighbour search (cosine distance).
CREATE INDEX IF NOT EXISTS log_chunks_embedding_idx
  ON log_chunks USING hnsw (embedding vector_cosine_ops);
-- Topic 6: GIN index for fast keyword search.
CREATE INDEX IF NOT EXISTS log_chunks_tsv_idx ON log_chunks USING gin (tsv);

-- Topic 12: rate-limit counters. bucket = "hour:<hashed ip>", "day:<hashed ip>" or "global".
CREATE TABLE IF NOT EXISTS chat_usage (
  bucket        TEXT        NOT NULL,
  window_start  TIMESTAMPTZ NOT NULL,
  count         INTEGER     NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);

-- Topic 14: questions the bot couldn't answer ("gaps"), shown on the admin page.
CREATE TABLE IF NOT EXISTS chat_gaps (
  id            SERIAL      PRIMARY KEY,
  question      TEXT        NOT NULL,
  question_key  TEXT        NOT NULL UNIQUE,         -- lowercased, for counting repeats
  times_asked   INTEGER     NOT NULL DEFAULT 1,
  first_asked   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_asked    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Article agent (docs/article-agent/): AI-drafted articles from learning logs.
-- LangGraph saves its own run state (checkpoints) in the "langgraph" schema;
-- scripts/migrate.mjs creates those tables.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS articles (
  id                BIGSERIAL   PRIMARY KEY,
  log_id            INTEGER     REFERENCES learning_logs (id) ON DELETE SET NULL,
  thread_id         UUID        NOT NULL UNIQUE,  -- the LangGraph run for this article
  status            TEXT        NOT NULL DEFAULT 'drafting'
                    CHECK (status IN ('drafting', 'awaiting_review', 'publishing', 'published', 'rejected', 'unpublished', 'failed')),
  title             TEXT,
  subtitle          TEXT,
  slug              TEXT        UNIQUE,
  markdown          TEXT,
  linkedin_text     TEXT,
  critique          JSONB,
  post_to_linkedin  BOOLEAN     NOT NULL DEFAULT false,
  linkedin_post_urn TEXT,
  linkedin_error    TEXT,
  medium_url        TEXT,
  error             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS articles_log_id_idx ON articles (log_id);
CREATE INDEX IF NOT EXISTS articles_published_idx ON articles (published_at DESC) WHERE status = 'published';

-- Connected accounts (LinkedIn). The token is encrypted (AES-256-GCM).
CREATE TABLE IF NOT EXISTS integrations (
  name            TEXT        PRIMARY KEY,
  account_id      TEXT        NOT NULL,
  account_name    TEXT,
  token_encrypted TEXT        NOT NULL,
  expires_at      TIMESTAMPTZ,
  connected_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
