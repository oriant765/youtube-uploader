import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  const result = await pool.query(
    `UPDATE user_subscriptions SET resume_required=false, resume_requested_at=now(), updated_at=now()
      WHERE user_id=$1 AND access_until > now() RETURNING access_until`,
    [session.user.id]
  );
  if (!result.rowCount) return NextResponse.json({ error: "Подписка не активна. Сначала оплати продление." }, { status: 409 });
  return NextResponse.json({ ok: true, accessUntil: result.rows[0].access_until });
}
