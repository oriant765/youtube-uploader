import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const shopId = process.env.YOOKASSA_SHOP_ID;
  const secret = process.env.YOOKASSA_SECRET_KEY;
  if (!shopId || !secret) return NextResponse.json({ error: "Payment provider is not configured" }, { status: 503 });
  const event = await request.json().catch(() => null);
  const paymentId = event?.object?.id;
  if (typeof paymentId !== "string") return NextResponse.json({ error: "Invalid event" }, { status: 400 });

  // YooKassa notifications are treated only as a signal. Verify the payment directly
  // against the YooKassa API before granting access.
  const verified = await fetch("https://api.yookassa.ru/v3/payments/" + encodeURIComponent(paymentId), {
    headers: { "Authorization": "Basic " + Buffer.from(shopId + ":" + secret).toString("base64") }
  });
  const payment = await verified.json();
  if (!verified.ok) return NextResponse.json({ error: "Could not verify payment" }, { status: 502 });

  const local = await pool.query(
    "SELECT id, user_id, amount, currency, status FROM subscription_payments WHERE yookassa_payment_id=$1",
    [paymentId]
  );
  if (!local.rows[0]) return NextResponse.json({ ok: true, ignored: true });
  const row = local.rows[0];
  if (payment.metadata?.userId !== row.user_id ||
      payment.amount?.currency !== "RUB" ||
      payment.amount?.value !== "69.00" ||
      Number(row.amount) !== 69 || row.currency !== "RUB") {
    return NextResponse.json({ error: "Payment details mismatch" }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (payment.status === "succeeded") {
      const updated = await client.query(
        `UPDATE subscription_payments SET status='succeeded', paid_at=COALESCE(paid_at,now()), raw_event=$2
          WHERE id=$1 AND status <> 'succeeded' RETURNING user_id`,
        [row.id, JSON.stringify(event)]
      );
      if (updated.rowCount) {
        await client.query(
          `INSERT INTO user_subscriptions (user_id, access_until, access_type, resume_required, updated_at)
           VALUES ($1, now() + interval '14 days', 'paid', true, now())
           ON CONFLICT (user_id) DO UPDATE SET
             access_until=GREATEST(COALESCE(user_subscriptions.access_until,now()),now()) + interval '14 days',
             access_type='paid', resume_required=CASE WHEN COALESCE(user_subscriptions.access_until,now()) <= now() THEN true ELSE user_subscriptions.resume_required END, resume_requested_at=NULL, updated_at=now()`,
          [row.user_id]
        );
      }
    } else if (payment.status === "canceled") {
      await client.query(
        "UPDATE subscription_payments SET status='canceled', raw_event=$2 WHERE id=$1 AND status='pending'",
        [row.id, JSON.stringify(event)]
      );
    }
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
