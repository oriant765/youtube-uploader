import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { pool } from "@/lib/db";
import { subscriptionFor } from "@/lib/subscription";
import { verifyAndSettleSubscriptionPayment } from "@/lib/yookassa";

export const runtime = "nodejs";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });

  // Like Twitch Highlights, the browser can recover a payment if the user
  // returns from YooKassa but the webhook was delayed or never delivered.
  // Only this user's recent pending orders are eligible for polling.
  const pending = await pool.query(
    `SELECT id, yookassa_payment_id
       FROM subscription_payments
      WHERE user_id=$1 AND status='pending' AND yookassa_payment_id IS NOT NULL
      LIMIT 10`,
    [session.user.id]
  );

  for (const row of pending.rows) {
    try {
      await verifyAndSettleSubscriptionPayment(row.yookassa_payment_id);
    } catch (error) {
      // A temporary YooKassa outage must not mark the order failed.
      console.error("Could not poll YooKassa payment status", row.id, error);
    }
  }

  const [subscription, latestPayment] = await Promise.all([
    subscriptionFor(session.user.id),
    pool.query(
      `SELECT status, paid_at
         FROM subscription_payments
        WHERE user_id=$1
        ORDER BY paid_at DESC NULLS LAST, id DESC
        LIMIT 1`,
      [session.user.id]
    )
  ]);

  return NextResponse.json({
    ...subscription,
    latestPayment: latestPayment.rows[0]
      ? { status: latestPayment.rows[0].status, paidAt: latestPayment.rows[0].paid_at }
      : null
  });
}
