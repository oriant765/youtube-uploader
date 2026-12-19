CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS youtube_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  channel_id text,
  channel_title text,
  refresh_token_encrypted text NOT NULL,
  token_iv text NOT NULL,
  token_tag text NOT NULL,
  scopes text[] NOT NULL DEFAULT ARRAY[]::text[],
  connected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS upload_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  youtube_account_id uuid NOT NULL REFERENCES youtube_accounts(id) ON DELETE CASCADE,
  storage_key text NOT NULL,
  original_filename text NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  privacy_status text NOT NULL DEFAULT 'private'
    CHECK (privacy_status IN ('private', 'unlisted', 'public')),
  category_id text NOT NULL DEFAULT '20',
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'uploaded', 'failed', 'cancelled')),
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  youtube_video_id text,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  last_error text,
  locked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS upload_jobs_ready_idx
  ON upload_jobs (scheduled_at, created_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS upload_jobs_user_idx
  ON upload_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS upload_jobs_stale_idx
  ON upload_jobs (locked_at) WHERE status = 'processing';
