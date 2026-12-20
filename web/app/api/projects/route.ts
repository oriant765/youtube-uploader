import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  const result = await pool.query(
    `SELECT p.id, p.archive_name, p.stage, p.total_videos, p.uploaded_videos,
            p.last_error, p.created_at, p.updated_at,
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
  const body = await request.json().catch(() => null) as { archiveName?: string } | null;
  const archiveName = typeof body?.archiveName === "string" ? body.archiveName.trim().slice(0, 240) : "";
  if (!archiveName) return NextResponse.json({ error: "Не указано имя архива." }, { status: 400 });
  const result = await pool.query(
    "INSERT INTO upload_projects (user_id, archive_name, stage) VALUES ($1,$2,'extracting') RETURNING id",
    [session.user.id, archiveName]
  );
  return NextResponse.json({ projectId: result.rows[0].id });
}

export async function PATCH(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  const body = await request.json().catch(() => null) as { projectId?: string; stage?: string; totalVideos?: number; error?: string | null } | null;
  const allowed = new Set(["extracting", "uploading", "queued", "failed"]);
  if (!body?.projectId || typeof body.stage !== "string" || !allowed.has(body.stage)) {
    return NextResponse.json({ error: "Некорректное обновление проекта." }, { status: 400 });
  }
  const total = Number.isInteger(body.totalVideos) && Number(body.totalVideos) >= 0 ? Number(body.totalVideos) : null;
  const result = await pool.query(
    `UPDATE upload_projects SET stage=$3,
       total_videos=COALESCE($4,total_videos),
       last_error=$5, updated_at=now()
     WHERE id=$1 AND user_id=$2 RETURNING id`,
    [body.projectId, session.user.id, body.stage, total, body.error ?? null]
  );
  if (!result.rowCount) return NextResponse.json({ error: "Проект не найден." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
