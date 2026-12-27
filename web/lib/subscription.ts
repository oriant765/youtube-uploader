import { pool } from "@/lib/db";

export async function subscriptionFor(userId: string) {
  const result = await pool.query(
    `SELECT trial_started_at, access_until, access_type, resume_required,
            (access_until > now()) AS has_access
       FROM user_subscriptions WHERE user_id=$1`,
    [userId]
  );
  const row = result.rows[0];
  if (!row) return { hasAccess: false, accessUntil: null, accessType: null, resumeRequired: false };
  if (!row.has_access && row.access_until && !row.resume_required) {
    await pool.query(
      "UPDATE user_subscriptions SET resume_required=true, updated_at=now() WHERE user_id=$1 AND access_until <= now()",
      [userId]
    );
  }
  return {
    hasAccess: Boolean(row.has_access),
    accessUntil: row.access_until,
    accessType: row.access_type,
    resumeRequired: Boolean(row.resume_required) || !row.has_access
  };
}

export async function hasActiveSubscription(userId: string) {
  const result = await pool.query(
    "SELECT 1 FROM user_subscriptions WHERE user_id=$1 AND access_until > now() AND resume_required=false",
    [userId]
  );
  return result.rows.length > 0;
}
