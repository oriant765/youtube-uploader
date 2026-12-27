import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { hasActiveSubscription } from "@/lib/subscription";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  if (!(await hasActiveSubscription(session.user.id))) return NextResponse.json({ error: "Подписка не активна. Продли её, чтобы создавать новые задачи." }, { status: 402 });
  const result = await pool.query(
    `SELECT p.id, p.archive_name, p.stage, p.total_videos, p.uploaded_videos,
            p.archive_size, p.last_error, p.created_at, p.updated_at,
            COALESCE(json_agg(json_build_object(
              'id', j.id, 'title', j.title, 'status', j.status,
              'scheduledAt', j.scheduled_at, 'videoId', j.youtube_video_id,
              'error', j.last_error
            ) ORDER BY j.scheduled_at, j.created_at) FILTER (WHERE j.id IS NOT NULL), '[]'::json) AS videos
       FROM upload_projects p
       LEFT JOIN upload_jobs j ON j.project_id = p.id AND j.user_id = p.user_id
      WHERE p.user_id = $1
      GROUP BY p.id
      ORDER BY p.created_at DESC
      LIMIT 20`,
    [session.user.id]
  );
  return NextResponse.json({ projects: result.rows });
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  const body = await request.json().catch(() => null) as { archiveName?: string; schedule?: string[] } | null;
  const archiveName = typeof body?.archiveName === "string" ? body.archiveName.trim().slice(0, 240) : "";
  const schedule = Array.isArray(body?.schedule) ? body.schedule : [];
  if (!archiveName || schedule.length < 1 || schedule.length > 1000 ||
      schedule.some(value => typeof value !== "string" || !Number.isFinite(new Date(value).getTime()))) {
    return NextResponse.json({ error: "Некорректное имя архива или расписание." }, { status: 400 });
  }
  const account = await pool.query("SELECT id FROM youtube_accounts WHERE user_id=$1 LIMIT 1", [session.user.id]);
  if (!account.rows[0]) return NextResponse.json({ error: "Сначала подключи YouTube." }, { status: 400 });
  const result = await pool.query(
    "INSERT INTO upload_projects (user_id, archive_name, stage, archive_schedule) VALUES ($1,$2,'archive_uploading',$3::jsonb) RETURNING id",
    [session.user.id, archiveName, JSON.stringify(schedule)]
  );
  return NextResponse.json({ projectId: result.rows[0].id });
}

export async function PATCH(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  const body = await request.json().catch(() => null) as { projectId?: string; stage?: string; error?: string | null } | null;
  if (!body?.projectId || body.stage !== "failed") {
    return NextResponse.json({ error: "Некорректное обновление проекта." }, { status: 400 });
  }
  const result = await pool.query(
    "UPDATE upload_projects SET stage='failed', last_error=$3, updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING id",
    [body.projectId, session.user.id, (body.error ?? "Не удалось загрузить архив.").slice(0, 4000)]
  );
  if (!result.rowCount) return NextResponse.json({ error: "Проект не найден." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
