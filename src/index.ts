import http from "node:http";
import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createDecipheriv, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand, DeleteObjectsCommand
} from "@aws-sdk/client-s3";
import yauzl from "yauzl";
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

const bucket = env("HF_S3_BUCKET", "youtube-uploader-storage");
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
type ArchiveProject = {
  id: string;
  user_id: string;
  archive_name: string;
  archive_storage_key: string;
  archive_schedule: string[] | null;
};
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mpeg", ".mpg", ".avi", ".wmv", ".3gp", ".mkv"]);
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 5 * 1024 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 10000;
const MAX_VIDEO_COUNT = 1000;

function refreshToken(job: Job): string {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey, Buffer.from(job.token_iv, "base64"));
  decipher.setAuthTag(Buffer.from(job.token_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(job.refresh_token_encrypted, "base64")),
    decipher.final()
  ]).toString("utf8");
}

async function claimArchive(): Promise<ArchiveProject | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<ArchiveProject>(
      `SELECT id, user_id, archive_name, archive_storage_key, archive_schedule
         FROM upload_projects
        WHERE archive_storage_key IS NOT NULL
          AND (stage = 'extracting' OR (stage = 'unpacking' AND updated_at < now() - interval '30 minutes'))
        ORDER BY created_at
        LIMIT 1 FOR UPDATE SKIP LOCKED`
    );
    const project = result.rows[0];
    if (!project) {
      await client.query("COMMIT");
      return null;
    }
    await client.query(
      "UPDATE upload_projects SET stage='unpacking', updated_at=now(), last_error=NULL WHERE id=$1",
      [project.id]
    );
    await client.query("COMMIT");
    return project;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function claimJob(): Promise<Job | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<Job>(
      `SELECT j.*, a.refresh_token_encrypted, a.token_iv, a.token_tag
         FROM upload_jobs j
         JOIN youtube_accounts a ON a.id = j.youtube_account_id
        WHERE (
            (j.status = 'queued' AND j.scheduled_at <= now())
            OR (j.status = 'processing' AND j.locked_at < now() - interval '5 minutes')
          )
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
        started_at=CASE WHEN status='queued' THEN now() ELSE COALESCE(started_at, now()) END,
        attempts=attempts+1, last_error=NULL, updated_at=now()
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
  const file = join(dir, "archive.zip");
  try {
    const response = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!response.Body) throw new Error("Hugging Face Storage returned an empty object");
    await pipeline(response.Body as NodeJS.ReadableStream, createWriteStream(file));
    return { dir, file };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

function listZipEntries(file: string): Promise<{ zipfile: yauzl.ZipFile; entries: yauzl.Entry[] }> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, validateEntrySizes: true }, (error, zipfile) => {
      if (error || !zipfile) {
        reject(error ?? new Error("Не удалось открыть ZIP-архив."));
        return;
      }
      const entries: yauzl.Entry[] = [];
      let settled = false;
      zipfile.on("error", error => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      });
      zipfile.on("entry", entry => {
        entries.push(entry);
        if (entries.length > MAX_ARCHIVE_ENTRIES) {
          settled = true;
          zipfile.close();
          reject(new Error(`В архиве слишком много элементов (максимум ${MAX_ARCHIVE_ENTRIES}).`));
          return;
        }
        zipfile.readEntry();
      });
      zipfile.once("end", () => {
        if (!settled) {
          settled = true;
          resolve({ zipfile, entries });
        }
      });
      zipfile.readEntry();
    });
  });
}

function extractZipEntry(zipfile: yauzl.ZipFile, entry: yauzl.Entry, destination: string): Promise<void> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(error ?? new Error("Не удалось прочитать видео из архива."));
        return;
      }
      pipeline(stream, createWriteStream(destination)).then(() => resolve(), reject);
    });
  });
}

function isVideoEntry(entry: yauzl.Entry) {
  const name = entry.fileName;
  if (!name || name.endsWith("/") || name.startsWith("__MACOSX/") ||
      name.split(/[\\/]/).some(part => part.startsWith("."))) return false;
  const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
  if (unixType === 0o120000) return false;
  const dot = name.toLowerCase().lastIndexOf(".");
  return dot >= 0 && VIDEO_EXTENSIONS.has(name.toLowerCase().slice(dot));
}

function safeFilename(name: string) {
  const base = name.split(/[\\/]/).pop() || "video.bin";
  // Preserve Unicode letters, digits and YouTube title punctuation (including #).
  return base.replace(/[^\p{L}\p{N}._ #()-]/gu, "_").slice(0, 180) || "video.bin";
}

async function handleArchive(project: ArchiveProject) {
  let temp: { dir: string; file: string } | undefined;
  let zipfile: yauzl.ZipFile | undefined;
  try {
    log.info({ projectId: project.id, key: project.archive_storage_key }, "Downloading ZIP archive");
    temp = await fetchObject(project.archive_storage_key);
    const archiveInfo = await stat(temp.file);
    if (archiveInfo.size > MAX_ARCHIVE_BYTES) throw new Error("ZIP-архив превышает лимит 2 ГБ.");

    const listed = await listZipEntries(temp.file);
    zipfile = listed.zipfile;
    const videos = listed.entries.filter(isVideoEntry);
    if (!videos.length) throw new Error("В архиве не найдено поддерживаемых видеофайлов.");
    if (videos.length > MAX_VIDEO_COUNT) throw new Error(`В архиве больше ${MAX_VIDEO_COUNT} видео — раздели его на несколько архивов.`);
    const extractedBytes = videos.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
    if (extractedBytes > MAX_EXTRACTED_BYTES) throw new Error("Суммарный размер распакованных видео превышает 5 ГБ.");

    const account = await pool.query("SELECT id FROM youtube_accounts WHERE user_id=$1 LIMIT 1", [project.user_id]);
    if (!account.rows[0]) throw new Error("YouTube-канал больше не подключён.");

    await pool.query(
      "UPDATE upload_projects SET stage='uploading', total_videos=$2, uploaded_videos=(SELECT count(*) FROM upload_jobs WHERE project_id=$1), updated_at=now() WHERE id=$1",
      [project.id, videos.length]
    );

    for (let index = 0; index < videos.length; index++) {
      const entry = videos[index];
      const extractedFile = join(temp.dir, `video-${index}.bin`);
      await extractZipEntry(zipfile, entry, extractedFile);
      const fileInfo = await stat(extractedFile);
      if (fileInfo.size !== entry.uncompressedSize) throw new Error(`Размер файла ${entry.fileName} не совпадает с размером в ZIP.`);

      const filename = safeFilename(entry.fileName);
      const entryHash = createHash("sha256").update(entry.fileName).digest("hex");
      const key = `uploads/${project.user_id}/${project.id}/videos/${entryHash}-${filename}`;
      await s3.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: createReadStream(extractedFile),
        ContentLength: fileInfo.size, ContentType: "application/octet-stream"
      }));

      const title = filename.replace(/\.[^.]+$/, "").trim().slice(0, 100) || "Видео";
      const scheduledAt = project.archive_schedule?.[index] ?? new Date().toISOString();
      const inserted = await pool.query(
        `INSERT INTO upload_jobs
          (user_id, youtube_account_id, storage_key, original_filename, title, description,
           privacy_status, category_id, status, scheduled_at, project_id, archive_entry_key)
         VALUES ($1,$2,$3,$4,$5,'','public','20','queued',$6,$7,$8)
         ON CONFLICT (project_id, archive_entry_key) WHERE archive_entry_key IS NOT NULL DO NOTHING
         RETURNING id`,
        [project.user_id, account.rows[0].id, key, filename, title, scheduledAt, project.id, entry.fileName]
      );
      if (inserted.rowCount) {
        await pool.query(
          "UPDATE upload_projects SET uploaded_videos=(SELECT count(*) FROM upload_jobs WHERE project_id=$1), updated_at=now() WHERE id=$1",
          [project.id]
        );
      }
      await rm(extractedFile, { force: true });
      log.info({ projectId: project.id, index: index + 1, total: videos.length, filename }, "Archive video stored");
    }

    await pool.query(
      "UPDATE upload_projects SET stage='queued', total_videos=$2, uploaded_videos=(SELECT count(*) FROM upload_jobs WHERE project_id=$1), last_error=NULL, updated_at=now() WHERE id=$1",
      [project.id, videos.length]
    );
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: project.archive_storage_key }));
    log.info({ projectId: project.id, videos: videos.length }, "Archive extraction completed");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await pool.query(
      "UPDATE upload_projects SET stage='failed', last_error=$2, updated_at=now() WHERE id=$1",
      [project.id, message.slice(0, 4000)]
    );
    log.error({ projectId: project.id, error: message }, "Archive processing failed");
  } finally {
    if (zipfile) {
      try { zipfile.close(); } catch { /* already closed */ }
    }
    if (temp) await rm(temp.dir, { recursive: true, force: true });
  }
}

async function prepareForShorts(inputFile: string, dir: string): Promise<string> {
  const probe = await execFileAsync("ffprobe", [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height:format=duration", "-of", "json", inputFile
  ], { encoding: "utf8", maxBuffer: 1024 * 1024 });
  const metadata = JSON.parse(probe.stdout) as { streams?: Array<{ width?: number; height?: number }>; format?: { duration?: string } };
  const duration = Number(metadata.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Не удалось определить длительность видео.");
  if (duration > 180) throw new Error(`Видео длится ${Math.ceil(duration)} секунд. Для Shorts допускается не более 3 минут.`);
  const stream = metadata.streams?.[0];
  const width = Number(stream?.width);
  const height = Number(stream?.height);
  if (!width || !height) throw new Error("Не удалось определить разрешение видео.");

  const aspect = width / height;
  if (Math.abs(aspect - (9 / 16)) < 0.01) {
    log.info({ width, height }, "Video is already 9:16; conversion skipped");
    return inputFile;
  }

  const outputFile = join(dir, "shorts-9x16.mp4");
  log.info({ width, height, outputFile }, "Converting video to vertical 9:16 with blurred background");
  await execFileAsync("ffmpeg", [
    "-y", "-i", inputFile,
    "-filter_complex",
    "[0:v]split=2[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=30:10[bgblur];[fg]scale=1080:1920:force_original_aspect_ratio=decrease[foreground];[bgblur][foreground]overlay=(W-w)/2:(H-h)/2,setsar=1[v]",
    "-map", "[v]", "-map", "0:a?",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
    "-movflags", "+faststart", outputFile
  ], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
  return outputFile;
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

async function finalizeCompletedProject(projectId: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const projectResult = await client.query<{ total_videos: number; stage: string }>(
      "SELECT total_videos, stage FROM upload_projects WHERE id=$1 FOR UPDATE",
      [projectId]
    );
    const project = projectResult.rows[0];
    if (!project || project.stage === "completed" || project.total_videos <= 0) {
      await client.query("COMMIT");
      return false;
    }

    const jobsResult = await client.query<{ storage_key: string; status: string }>(
      "SELECT storage_key, status FROM upload_jobs WHERE project_id=$1",
      [projectId]
    );
    if (jobsResult.rows.length !== project.total_videos ||
        jobsResult.rows.some(job => job.status !== "uploaded")) {
      await client.query("COMMIT");
      return false;
    }

    const keys = [...new Set(jobsResult.rows.map(job => job.storage_key).filter(Boolean))];
    if (keys.length) {
      const deleted = await s3.send(new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: keys.map(Key => ({ Key })), Quiet: false }
      }));
      if (deleted.Errors?.length) {
        throw new Error("Не удалось очистить часть видео из storage: " +
          deleted.Errors.map(item => item.Key ?? item.Code ?? "unknown").join(", "));
      }
    }

    await client.query("DELETE FROM upload_jobs WHERE project_id=$1", [projectId]);
    await client.query(
      `UPDATE upload_projects
          SET stage='completed', uploaded_videos=total_videos,
              archive_schedule='[]'::jsonb, archive_storage_key=NULL,
              archive_size=NULL, last_error=NULL, updated_at=now()
        WHERE id=$1`,
      [projectId]
    );
    await client.query("COMMIT");
    log.info({ projectId, videos: keys.length }, "Project completed; temporary video data cleaned");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function handleJob(job: Job) {
  let temp: { dir: string; file: string } | undefined;
  let heartbeat: NodeJS.Timeout | undefined;
  try {
    log.info({ jobId: job.id, key: job.storage_key }, "Starting upload");
    // Keep the processing lease alive during long video conversions and YouTube uploads.
    heartbeat = setInterval(() => {
      pool.query(
        "UPDATE upload_jobs SET locked_at=now(), updated_at=now() WHERE id=$1 AND status='processing'",
        [job.id]
      ).catch(error => log.error({ jobId: job.id, error }, "Job heartbeat failed"));
    }, 60_000);
    heartbeat.unref();
    temp = await fetchObject(job.storage_key);
    const preparedFile = await prepareForShorts(temp.file, temp.dir);
    const videoId = await upload(job, preparedFile);
    await pool.query(
      `UPDATE upload_jobs SET status='uploaded', youtube_video_id=$2,
        completed_at=now(), locked_at=NULL, last_error=NULL, updated_at=now() WHERE id=$1`,
      [job.id, videoId]
    );
    if (job.project_id) {
      await pool.query(
        "UPDATE upload_projects SET stage='publishing', updated_at=now() WHERE id=$1",
        [job.project_id]
      );
      try {
        await finalizeCompletedProject(job.project_id);
      } catch (cleanupError) {
        log.error({ projectId: job.project_id, error: cleanupError }, "Project cleanup deferred; will retry");
      }
    }
    log.info({ jobId: job.id, videoId }, "Upload completed");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const terminal = job.attempts + 1 >= Math.min(job.max_attempts, Number(process.env.MAX_ATTEMPTS ?? 5));
    await pool.query(
      "UPDATE upload_jobs SET status=$2, last_error=$3, locked_at=NULL, updated_at=now() WHERE id=$1",
      [job.id, terminal ? "failed" : "queued", message.slice(0, 4000)]
    );
    if (job.project_id) await pool.query(
      "UPDATE upload_projects SET stage=$2, last_error=$3, updated_at=now() WHERE id=$1",
      [job.project_id, terminal ? "failed" : "queued", message.slice(0, 4000)]
    );
    log.error({ jobId: job.id, terminal, error: message }, "Upload failed");
  } finally {
    if (heartbeat) clearInterval(heartbeat);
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
      const pendingCleanup = await pool.query<{ id: string }>(
        `SELECT p.id
           FROM upload_projects p
          WHERE p.stage <> 'completed'
            AND p.total_videos > 0
            AND (SELECT count(*) FROM upload_jobs j WHERE j.project_id=p.id) = p.total_videos
            AND NOT EXISTS (
              SELECT 1 FROM upload_jobs j
               WHERE j.project_id=p.id AND j.status <> 'uploaded'
            )
          ORDER BY p.updated_at
          LIMIT 1`
      );
      if (pendingCleanup.rows[0]) {
        try {
          await finalizeCompletedProject(pendingCleanup.rows[0].id);
        } catch (cleanupError) {
          log.error({ projectId: pendingCleanup.rows[0].id, error: cleanupError }, "Project cleanup retry failed");
          await new Promise(resolve => setTimeout(resolve, Number(process.env.POLL_INTERVAL_MS ?? 5000)));
        }
        continue;
      }
      const archive = await claimArchive();
      if (archive) await handleArchive(archive);
      else {
        const job = await claimJob();
        if (job) await handleJob(job);
        else await new Promise(resolve => setTimeout(resolve, Number(process.env.POLL_INTERVAL_MS ?? 5000)));
      }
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
