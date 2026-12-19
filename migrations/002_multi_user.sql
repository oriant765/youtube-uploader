CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  github_id bigint NOT NULL UNIQUE,
  github_login text NOT NULL,
  github_avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_github_login_idx ON users (github_login);
ALTER TABLE youtube_accounts
  ADD CONSTRAINT youtube_accounts_user_fk
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE upload_jobs
  ADD CONSTRAINT upload_jobs_user_fk
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
CREATE TABLE user_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  timezone text NOT NULL DEFAULT 'UTC',
  schedule_interval_minutes integer NOT NULL DEFAULT 60 CHECK (schedule_interval_minutes > 0),
  schedule_paused boolean NOT NULL DEFAULT false,
  daily_quiet_start time,
  daily_quiet_end time,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);