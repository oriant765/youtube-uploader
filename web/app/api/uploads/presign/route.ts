import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { auth } from "@/auth";
import { hasActiveSubscription } from "@/lib/subscription";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Сначала войди через GitHub." }, { status: 401 });
  if (!(await hasActiveSubscription(session.user.id))) return NextResponse.json({ error: "Подписка не активна. Продли её, чтобы создавать новые задачи." }, { status: 402 });
  const account = await pool.query("SELECT id FROM youtube_accounts WHERE user_id=$1 LIMIT 1", [session.user.id]);
  if (!account.rows[0]) return NextResponse.json({ error: "Сначала подключи YouTube." }, { status: 400 });

  const body = await request.json().catch(() => null) as { filename?: string; contentType?: string; size?: number } | null;
  const filename = typeof body?.filename === "string" ? body.filename : "";
  const size = Number(body?.size);
  const contentType = typeof body?.contentType === "string" ? body.contentType : "application/octet-stream";
  if (!filename || filename.length > 240 || !Number.isFinite(size) || size <= 0 || size > 5 * 1024 * 1024 * 1024) {
    return NextResponse.json({ error: "Некорректный файл или размер больше 5 ГБ." }, { status: 400 });
  }
  const endpoint = process.env.HF_S3_ENDPOINT;
  const bucket = process.env.HF_S3_BUCKET;
  const accessKeyId = process.env.HF_S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.HF_S3_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return NextResponse.json({ error: "Хранилище не настроено в Vercel: нужны HF_S3_ENDPOINT, HF_S3_BUCKET, HF_S3_ACCESS_KEY_ID и HF_S3_SECRET_ACCESS_KEY." }, { status: 503 });
  }
  const safeName = filename.split(/[\\/]/).pop()!.replace(/[^a-zA-Z0-9._ -]/g, "_");
  const key = `uploads/${session.user.id}/${randomUUID()}/${safeName}`;
  const s3 = new S3Client({
    endpoint, region: process.env.HF_S3_REGION || "us-east-1", forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED"
  });
  const command = new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType });
  const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 3600 });
  return NextResponse.json({ uploadUrl, key, accountId: account.rows[0].id });
}
