import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { subscriptionFor } from "@/lib/subscription";

export const runtime = "nodejs";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Необходим вход." }, { status: 401 });
  const subscription = await subscriptionFor(session.user.id);
  return NextResponse.json(subscription);
}
