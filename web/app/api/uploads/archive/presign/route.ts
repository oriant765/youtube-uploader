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
  const body = await request.json().catch(() => null) as { projectId?: string; size?: number } | null;
  const projectId = typeof body?.projectId === "string" ? body.projectId : "";
  const size = Number(body?.size);
  if (!projectId || !Number.isSafeInteger(size) || size <= 0 || size > 2 * 1024 * 1024 * 1024) {
    return NextResponse.json({ error: "Некорректный архив или размер больше 2 ГБ." }, { status: 400 });
  }
  const endpoint = process.env.HF_S3_ENDPOINT;
  const bucket = process.env.HF_S3_BUCKET;
  const accessKeyId = process.env.HF_S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.HF_S3_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return NextResponse.json({ error: "Хранилище не настроено в Vercel: нужны HF_S3_ENDPOINT, HF_S3_BUCKET, HF_S3_ACCESS_KEY_ID и HF_S3_SECRET_ACCESS_KEY." }, { status: 503 });
  }
  const key = `archives/${session.user.id}/${projectId}/${randomUUID()}.zip`;
  const saved = await pool.query(
    "UPDATE upload_projects SET archive_storage_key=$3, archive_size=$4, stage='archive_uploading', updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING id",
    [projectId, session.user.id, key, size]
  );
  if (!saved.rowCount) return NextResponse.json({ error: "Проект не найден." }, { status: 404 });
  const s3 = new S3Client({
    endpoint, region: process.env.HF_S3_REGION || "us-east-1", forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED"
  });
  const command = new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: "application/zip" });
  const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 3600 });
  return NextResponse.json({ uploadUrl, key });
}
