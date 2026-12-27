import { NextRequest, NextResponse } from "next/server";
import { verifyAndSettleSubscriptionPayment } from "@/lib/yookassa";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const event = await request.json().catch(() => null);
  const paymentId = event?.object?.id;
  if (typeof paymentId !== "string" || !paymentId) {
    return NextResponse.json({ error: "Invalid event" }, { status: 400 });
  }

  // Notifications only trigger verification. The shared settlement function
  // retrieves the payment from YooKassa and validates the local order.
  if (!["payment.succeeded", "payment.canceled"].includes(event?.event)) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  try {
    const result = await verifyAndSettleSubscriptionPayment(paymentId, event);
    if (result.status === "not_found") {
      // Unknown notifications are harmless and must not grant access.
      return NextResponse.json({ ok: true, ignored: true });
    }
    return NextResponse.json({ ok: true, status: result.status, credited: result.credited });
  } catch (error) {
    console.error("YooKassa webhook verification failed", error);
    // Non-2xx asks YooKassa to retry; browser-side polling is a second recovery path.
    return NextResponse.json({ error: "Payment verification temporarily unavailable" }, { status: 503 });
  }
}
