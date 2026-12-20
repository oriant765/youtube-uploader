import http from "node:http";
import { createReadStream, createWriteStream } from "node:fs";
import { createDecipheriv } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { google } from "googleapis";
import pg from "pg";
import pino from "pino";

const log = pino({ level: process.env.LOG_LEVEL ?? "info" });
const { Pool } = pg;
const env = (key: string, fallback?: string) => {
  const value = process.env[key] ?? fallback;
  if (!value) throw new Error("Missing environment variable: " + key);
  return value;
};

const encryptionKey = Buffer.from(env("TOKEN_ENCRYPTION_KEY"), "base64");
if (encryptionKey.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must decode to 32 bytes");

const pool = new Pool({
  connectionString: env("DATABASE_URL"),
  ssl: { rejectUnauthorized: true },
  max: 5,
  connectionTimeoutMillis: 10000
});

const s3 = new S3Client({
  endpoint: env("HF_S3_ENDPOINT", "https://oriant765002.s3.hf.co"),
  region: env("HF_S3_REGION", "us-east-1"),
  forcePathStyle: true,
  credentials: {
    accessKeyId: env("HF_S3_ACCESS_KEY_ID"),
    secretAccessKey: env("HF_S3_SECRET_ACCESS_KEY")
  },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED"
});

type Job = {
  id: string;
  project_id: string | null;
  youtube_account_id: string;
  storage_key: string;
  original_filename: string;
  title: string;
  description: string;
  tags: string[];
  privacy_status: "private" | "unlisted" | "public";
  category_id: string;
  attempts: number;
  max_attempts: number;
  refresh_token_encrypted: string;
  token_iv: string;
  token_tag: string;
};

function refreshToken(job: Job): string {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey, Buffer.from(job.token_iv, "base64"));
  decipher.setAuthTag(Buffer.from(job.token_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(job.refresh_token_encrypted, "base64")),
    decipher.final()
  ]).toString("utf8");
}

async function claimJob(): Promise<Job | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<Job>(
      `SELECT j.*, a.refresh_token_encrypted, a.token_iv, a.token_tag
         FROM upload_jobs j
         JOIN youtube_accounts a ON a.id = j.youtube_account_id
        WHERE j.status = 'queued' AND j.scheduled_at <= now()
          AND j.attempts < j.max_attempts
        ORDER BY j.scheduled_at, j.created_at
        LIMIT 1 FOR UPDATE OF j SKIP LOCKED`
    );
    const job = result.rows[0];
    if (!job) {
      await client.query("COMMIT");
      return null;
    }
    await client.query(
      `UPDATE upload_jobs SET status='processing', locked_at=now(),
        started_at=COALESCE(started_at, now()), attempts=attempts+1, updated_at=now()
        WHERE id=$1`,
      [job.id]
    );
    if (job.project_id) await client.query("UPDATE upload_projects SET stage = $2, updated_at = now() WHERE id = $1", [job.project_id, "publishing"]);
    await client.query("COMMIT");
    return job;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function fetchObject(key: string) {
  const dir = await mkdtemp(join(tmpdir(), "yt-upload-"));
  const file = join(dir, "media.bin");
  try {
    const response = await s3.send(new GetObjectCommand({
      Bucket: env("HF_S3_BUCKET", "youtube-uploader-storage"),
      Key: key
    }));
    if (!response.Body) throw new Error("Hugging Face Storage returned an empty object");
    await pipeline(response.Body as NodeJS.ReadableStream, createWriteStream(file));
    return { dir, file };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

async function upload(job: Job, file: string): Promise<string> {
  const auth = new google.auth.OAuth2(env("YOUTUBE_CLIENT_ID"), env("YOUTUBE_CLIENT_SECRET"));
  auth.setCredentials({ refresh_token: refreshToken(job) });
  const youtube = google.youtube({ version: "v3", auth });
  const response = await youtube.videos.insert({
    part: ["snippet", "status"],
    requestBody: {
      snippet: {
        title: job.title.slice(0, 100),
        description: job.description,
        tags: job.tags ?? [],
        categoryId: job.category_id || "20"
      },
      status: { privacyStatus: job.privacy_status, selfDeclaredMadeForKids: false }
    },
    media: { body: createReadStream(file) }
  });
  if (!response.data.id) throw new Error("YouTube API returned no video ID");
  return response.data.id;
}

async function handleJob(job: Job) {
  let temp: { dir: string; file: string } | undefined;
  try {
    log.info({ jobId: job.id, key: job.storage_key }, "Starting upload");
    temp = await fetchObject(job.storage_key);
    const videoId = await upload(job, temp.file);
    await pool.query(
      `UPDATE upload_jobs SET status='uploaded', youtube_video_id=$2,
        completed_at=now(), locked_at=NULL, last_error=NULL, updated_at=now() WHERE id=$1`,
      [job.id, videoId]
    );
    if (job.project_id) await pool.query("UPDATE upload_projects p SET stage = CASE WHEN EXISTS (SELECT 1 FROM upload_jobs WHERE project_id=p.id AND status=$2) THEN $3 WHEN EXISTS (SELECT 1 FROM upload_jobs WHERE project_id=p.id AND status=$4) THEN $5 ELSE $6 END, updated_at=now() WHERE p.id=$1", [job.project_id, "processing", "publishing", "queued", "queued", "completed"]);
    log.info({ jobId: job.id, videoId }, "Upload completed");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const terminal = job.attempts + 1 >= Math.min(job.max_attempts, Number(process.env.MAX_ATTEMPTS ?? 5));
    await pool.query(
      `UPDATE upload_jobs SET status=$2, last_error=$3, locked_at=NULL, updated_at=now() WHERE id=$1`,
      [job.id, terminal ? "failed" : "queued", message.slice(0, 4000)]
    );
    if (job.project_id) await pool.query("UPDATE upload_projects SET stage=$2, last_error=$3, updated_at=now() WHERE id=$1", [job.project_id, terminal ? "failed" : "queued", message.slice(0, 4000)]);
    log.error({ jobId: job.id, terminal, error: message }, "Upload failed");
  } finally {
    if (temp) await rm(temp.dir, { recursive: true, force: true });
  }
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "youtube-uploader-worker" }));
  } else {
    res.writeHead(404);
    res.end("Not found");
  }
});

let stopping = false;
process.on("SIGTERM", () => { stopping = true; server.close(); });
process.on("SIGINT", () => { stopping = true; server.close(); });

async function main() {
  await pool.query("SELECT 1");
  server.listen(Number(process.env.PORT ?? 3000), "0.0.0.0");
  log.info("Worker started");
  while (!stopping) {
    try {
      const job = await claimJob();
      if (job) await handleJob(job);
      else await new Promise(resolve => setTimeout(resolve, Number(process.env.POLL_INTERVAL_MS ?? 5000)));
    } catch (error) {
      log.error({ error }, "Worker loop error");
      await new Promise(resolve => setTimeout(resolve, Number(process.env.POLL_INTERVAL_MS ?? 5000)));
    }
  }
}

main().catch(error => {
  log.fatal({ error }, "Worker failed to start");
  process.exit(1);
});
