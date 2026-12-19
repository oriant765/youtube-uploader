import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  const body = await request.json().catch(() => null) as { key?: string; filename?: string } | null;
  const key = typeof body?.key === "string" ? body.key : "";
  const filename = typeof body?.filename === "string" ? body.filename : "";
  if (!key.startsWith(`uploads/${session.user.id}/`) || !filename || filename.length > 240) {
    return NextResponse.json({ error: "Некорректные данные загрузки." }, { status: 400 });
  }
  const account = await pool.query("SELECT id FROM youtube_accounts WHERE user_id=$1 LIMIT 1", [session.user.id]);
  if (!account.rows[0]) return NextResponse.json({ error: "YouTube-канал не подключён." }, { status: 400 });
  const title = filename.replace(/\\.[^.]+$/, "").trim().slice(0, 100) || "Видео";
  const result = await pool.query(
    `INSERT INTO upload_jobs (user_id, youtube_account_id, storage_key, original_filename, title, description, privacy_status, category_id, status, scheduled_at)
     VALUES ($1,$2,$3,$4,$5,'','private','20','queued',now()) RETURNING id,title,status`,
    [session.user.id, account.rows[0].id, key, filename, title]
  );
  return NextResponse.json({ job: result.rows[0] });
}
