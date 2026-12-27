import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { hasActiveSubscription } from "@/lib/subscription";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  if (!(await hasActiveSubscription(session.user.id))) return NextResponse.json({ error: "Подписка не активна. Продли её, чтобы создавать новые задачи." }, { status: 402 });
  const body = await request.json().catch(() => null) as { key?: string; filename?: string; scheduledAt?: string; projectId?: string } | null;
  const key = typeof body?.key === "string" ? body.key : "";
  const filename = typeof body?.filename === "string" ? body.filename : "";
  const projectId = typeof body?.projectId === "string" ? body.projectId : "";
  const scheduledAt = typeof body?.scheduledAt === "string" ? new Date(body.scheduledAt) : null;
  if (!key.startsWith(`uploads/${session.user.id}/`) || !filename || filename.length > 240 ||
      !projectId || !scheduledAt || !Number.isFinite(scheduledAt.getTime()) ||
      scheduledAt.getTime() < Date.now() - 366 * 24 * 60 * 60 * 1000 ||
      scheduledAt.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) {
    return NextResponse.json({ error: "Некорректные данные загрузки или время публикации." }, { status: 400 });
  }
  const account = await pool.query("SELECT id FROM youtube_accounts WHERE user_id=$1 LIMIT 1", [session.user.id]);
  if (!account.rows[0]) return NextResponse.json({ error: "YouTube-канал не подключён." }, { status: 400 });
  const title = filename.replace(/\.[^.]+$/, "").trim().slice(0, 100) || "Видео";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const project = await client.query(
      "SELECT id FROM upload_projects WHERE id=$1 AND user_id=$2 FOR UPDATE",
      [projectId, session.user.id]
    );
    if (!project.rows[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Проект не найден." }, { status: 404 });
    }
    const result = await client.query(
      `INSERT INTO upload_jobs (user_id, youtube_account_id, storage_key, original_filename, title, description, privacy_status, category_id, status, scheduled_at, project_id)
       VALUES ($1,$2,$3,$4,$5,'','private','20','queued',$6,$7) RETURNING id,title,status,scheduled_at`,
      [session.user.id, account.rows[0].id, key, filename, title, scheduledAt.toISOString(), projectId]
    );
    await client.query(
      `UPDATE upload_projects SET uploaded_videos=uploaded_videos+1,
         stage=CASE WHEN uploaded_videos+1 >= total_videos THEN 'queued' ELSE 'uploading' END,
         updated_at=now() WHERE id=$1`,
      [projectId]
    );
    await client.query("COMMIT");
    return NextResponse.json({ job: result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
