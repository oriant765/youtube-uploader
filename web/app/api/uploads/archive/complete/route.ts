import { NextRequest, NextResponse } from "next/server";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { auth } from "@/auth";
import { hasActiveSubscription } from "@/lib/subscription";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  if (!(await hasActiveSubscription(session.user.id))) return NextResponse.json({ error: "Подписка не активна. Продли её, чтобы создавать новые задачи." }, { status: 402 });
  const body = await request.json().catch(() => null) as { projectId?: string; key?: string } | null;
  const projectId = typeof body?.projectId === "string" ? body.projectId : "";
  const key = typeof body?.key === "string" ? body.key : "";
  if (!projectId || !key.startsWith(`archives/${session.user.id}/${projectId}/`)) {
    return NextResponse.json({ error: "Некорректный архив." }, { status: 400 });
  }
  const project = await pool.query(
    "SELECT archive_storage_key, archive_size FROM upload_projects WHERE id=$1 AND user_id=$2",
    [projectId, session.user.id]
  );
  if (!project.rows[0] || project.rows[0].archive_storage_key !== key) {
    return NextResponse.json({ error: "Проект или архив не найден." }, { status: 404 });
  }
  const endpoint = process.env.HF_S3_ENDPOINT;
  const bucket = process.env.HF_S3_BUCKET;
  const accessKeyId = process.env.HF_S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.HF_S3_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return NextResponse.json({ error: "Хранилище не настроено." }, { status: 503 });
  }
  const s3 = new S3Client({
    endpoint, region: process.env.HF_S3_REGION || "us-east-1", forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED"
  });
  const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (Number(head.ContentLength) !== Number(project.rows[0].archive_size)) {
    return NextResponse.json({ error: "Размер загруженного архива не совпадает с исходным." }, { status: 409 });
  }
  await pool.query(
    "UPDATE upload_projects SET stage='extracting', updated_at=now() WHERE id=$1 AND user_id=$2",
    [projectId, session.user.id]
  );
  return NextResponse.json({ ok: true, stage: "extracting" });
}
