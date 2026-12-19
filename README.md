# YouTube Uploader Worker

Background worker for the YouTube Uploader service.

## Implemented in this scaffold
- Polls Neon PostgreSQL for due jobs using row-level locking.
- Downloads a video object from the private Hugging Face S3-compatible bucket.
- Uploads it through the YouTube Data API using a per-account OAuth refresh token.
- Decrypts refresh tokens with AES-256-GCM.
- Retries failures and exposes a /health endpoint.

This worker currently processes individual video jobs. ZIP intake/extraction, web UI, user authentication and OAuth consent/API endpoints are separate integration tasks and are not yet complete.

## Railway environment variables
See .env.example. The existing HF_S3_* variables are already configured. DATABASE_URL and TOKEN_ENCRYPTION_KEY were added to the Railway service. Before the worker can start, add YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET from a Google Cloud OAuth client.

Never commit real secrets.

## Database
The migration in migrations/001_initial.sql has been applied to the Neon production branch. It creates youtube_accounts and upload_jobs.

## Local run
npm install
npm run typecheck
npm start
