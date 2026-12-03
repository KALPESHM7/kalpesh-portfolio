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
