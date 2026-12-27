import { pool } from "@/lib/db";

const YOOKASSA_API = "https://api.yookassa.ru/v3";

type VerifiedResult = { status: string; credited: boolean };

async function fetchYooKassaPayment(paymentId: string) {
  const shopId = process.env.YOOKASSA_SHOP_ID;
  const secret = process.env.YOOKASSA_SECRET_KEY;
  if (!shopId || !secret) throw new Error("YooKassa credentials are not configured");

  const response = await fetch(`${YOOKASSA_API}/payments/${encodeURIComponent(paymentId)}`, {
    headers: {
      Authorization: "Basic " + Buffer.from(shopId + ":" + secret).toString("base64"),
      Accept: "application/json"
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`YooKassa verification failed: HTTP ${response.status}`);
  return response.json();
}

/**
 * Webhook and browser polling both use this exact settlement path.
 * A YooKassa event is only a wake-up signal; only the payment fetched from
 * YooKassa itself can grant subscription time.
 */
export async function verifyAndSettleSubscriptionPayment(
  providerPaymentId: string,
  rawEvent: unknown = null
): Promise<VerifiedResult> {
  const payment = await fetchYooKassaPayment(providerPaymentId);
  const localResult = await pool.query(
    `SELECT id, user_id, amount, currency, status
       FROM subscription_payments
      WHERE yookassa_payment_id=$1
      LIMIT 1`,
    [providerPaymentId]
  );
  const local = localResult.rows[0];
  if (!local) return { status: "not_found", credited: false };

  // Bind the provider payment to the exact local order and account.
  if (
    String(payment.metadata?.localPaymentId ?? "") !== String(local.id) ||
    String(payment.metadata?.userId ?? "") !== String(local.user_id) ||
    payment.amount?.value !== "69.00" ||
    payment.amount?.currency !== "RUB" ||
    Number(local.amount) !== 69 ||
    local.currency !== "RUB"
  ) {
    throw new Error("YooKassa payment does not match the stored order");
  }

  if (payment.status === "canceled") {
    await pool.query(
      `UPDATE subscription_payments
          SET status='canceled', raw_event=COALESCE($2::jsonb, raw_event)
        WHERE id=$1 AND status <> 'succeeded' AND paid_at IS NULL`,
      [local.id, rawEvent == null ? null : JSON.stringify(rawEvent)]
    );
    return { status: "canceled", credited: false };
  }

  if (payment.status !== "succeeded" || payment.paid !== true) {
    return { status: payment.status || "pending", credited: false };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      `SELECT id, user_id, amount, currency, paid_at, status
         FROM subscription_payments
        WHERE id=$1 AND yookassa_payment_id=$2
        FOR UPDATE`,
      [local.id, providerPaymentId]
    );
    const row = locked.rows[0];
    if (!row) throw new Error("Local payment order disappeared during settlement");
    if (Number(row.amount) !== 69 || row.currency !== "RUB" || String(row.user_id) !== String(local.user_id)) {
      throw new Error("Stored subscription payment data mismatch");
    }

    if (!row.paid_at && row.status !== "succeeded") {
      const marked = await client.query(
        `UPDATE subscription_payments
            SET status='succeeded', paid_at=now(), raw_event=COALESCE($2::jsonb, raw_event)
          WHERE id=$1 AND paid_at IS NULL AND status <> 'succeeded'
          RETURNING user_id`,
        [row.id, rawEvent == null ? null : JSON.stringify(rawEvent)]
      );
      if (marked.rowCount) {
        await client.query(
          `INSERT INTO user_subscriptions (user_id, access_until, access_type, resume_required, updated_at)
           VALUES ($1, now() + interval '14 days', 'paid', true, now())
           ON CONFLICT (user_id) DO UPDATE SET
             access_until=GREATEST(COALESCE(user_subscriptions.access_until,now()),now()) + interval '14 days',
             access_type='paid',
             resume_required=CASE
               WHEN COALESCE(user_subscriptions.access_until,now()) <= now() THEN true
               ELSE user_subscriptions.resume_required
             END,
             resume_requested_at=NULL,
             updated_at=now()`,
          [row.user_id]
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const finalState = await pool.query(
    "SELECT status, paid_at FROM subscription_payments WHERE id=$1",
    [local.id]
  );
  return {
    status: finalState.rows[0]?.status || "pending",
    credited: Boolean(finalState.rows[0]?.paid_at)
  };
}
