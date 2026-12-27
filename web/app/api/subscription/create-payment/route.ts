import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { auth } from "@/auth";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  const shopId = process.env.YOOKASSA_SHOP_ID;
  const secret = process.env.YOOKASSA_SECRET_KEY;
  if (!shopId || !secret) return NextResponse.json({ error: "Оплата пока не настроена. Обратись в поддержку." }, { status: 503 });
  const channel = await pool.query("SELECT 1 FROM youtube_accounts WHERE user_id=$1", [session.user.id]);
  if (!channel.rowCount) return NextResponse.json({ error: "Сначала подключи YouTube-канал." }, { status: 409 });

  const idempotencyKey = randomUUID();
  const saved = await pool.query(
    `INSERT INTO subscription_payments (user_id, idempotency_key, amount, currency)
     VALUES ($1,$2,69.00,'RUB') RETURNING id`,
    [session.user.id, idempotencyKey]
  );
  try {
    const baseUrl = process.env.NEXTAUTH_URL || process.env.AUTH_URL;
    if (!baseUrl) throw new Error("NEXTAUTH_URL is not configured");
    const response = await fetch("https://api.yookassa.ru/v3/payments", {
      method: "POST",
      headers: {
        "Authorization": "Basic " + Buffer.from(shopId + ":" + secret).toString("base64"),
        "Content-Type": "application/json",
        "Idempotence-Key": idempotencyKey
      },
      body: JSON.stringify({
        amount: { value: "69.00", currency: "RUB" },
        capture: true,
        confirmation: { type: "redirect", return_url: new URL("/?payment=return", baseUrl).toString() },
        description: "Оплата подписки в сервисе YouTube Uploader 14 дней",
        metadata: { userId: session.user.id, localPaymentId: saved.rows[0].id }
      })
    });
    const data = await response.json();
    if (!response.ok || !data.id || !data.confirmation?.confirmation_url) {
      throw new Error(data.description || "YooKassa не смогла создать платёж.");
    }
    await pool.query(
      "UPDATE subscription_payments SET yookassa_payment_id=$2, confirmation_url=$3 WHERE id=$1",
      [saved.rows[0].id, data.id, data.confirmation.confirmation_url]
    );
    return NextResponse.json({ confirmationUrl: data.confirmation.confirmation_url });
  } catch (error) {
    await pool.query("UPDATE subscription_payments SET status='canceled' WHERE id=$1", [saved.rows[0].id]);
    const message = error instanceof Error ? error.message : "Не удалось создать платёж.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
