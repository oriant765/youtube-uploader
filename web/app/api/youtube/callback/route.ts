import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { auth } from "@/auth";
import { pool } from "@/lib/db";
import { encryptRefreshToken } from "@/lib/token-crypto";

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/", request.url));
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const state = params.get("state");
  const savedState = request.cookies.get("youtube_oauth_state")?.value;
  if (!code || !state || !savedState || state !== savedState) {
    return NextResponse.json({ error: "Invalid or expired OAuth state." }, { status: 400 });
  }
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const redirectUri = process.env.YOUTUBE_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    return NextResponse.json({ error: "YouTube OAuth is not configured." }, { status: 503 });
  }
  try {
    const oauth = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    const { tokens } = await oauth.getToken(code);
    oauth.setCredentials(tokens);
    const youtube = google.youtube({ version: "v3", auth: oauth });
    const channelResponse = await youtube.channels.list({ part: ["id", "snippet"], mine: true, maxResults: 1 });
    const channel = channelResponse.data.items?.[0];
    if (!channel?.id) throw new Error("Не удалось определить YouTube-канал Google-аккаунта.");
    await pool.query(
      "INSERT INTO youtube_channel_owners (channel_id,user_id) VALUES ($1,$2) ON CONFLICT (channel_id) DO NOTHING",
      [channel.id, session.user.id]
    );
    const owner = await pool.query("SELECT user_id FROM youtube_channel_owners WHERE channel_id=$1", [channel.id]);
    if (owner.rows[0]?.user_id !== session.user.id) {
      throw new Error("Этот YouTube-канал уже привязан к другому аккаунту сервиса.");
    }
    const existing = await pool.query(
      "SELECT refresh_token_encrypted, token_iv, token_tag FROM youtube_accounts WHERE user_id=$1",
      [session.user.id]
    );
    const refreshToken = tokens.refresh_token;
    if (!refreshToken && existing.rowCount === 0) {
      throw new Error("Google не вернул refresh token. Повторите подключение и подтвердите доступ.");
    }
    const encrypted = refreshToken ? encryptRefreshToken(refreshToken) : null;
    await pool.query("ALTER TABLE youtube_accounts ADD COLUMN IF NOT EXISTS channel_thumbnail_url TEXT");
    const channelThumbnail = channel.snippet?.thumbnails?.high?.url ?? channel.snippet?.thumbnails?.medium?.url ?? channel.snippet?.thumbnails?.default?.url ?? null;
    await pool.query(
      `INSERT INTO youtube_accounts
        (user_id, channel_id, channel_title, channel_thumbnail_url, refresh_token_encrypted, token_iv, token_tag, scopes, connected_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),now())
       ON CONFLICT (user_id) DO UPDATE SET
         channel_id=EXCLUDED.channel_id, channel_title=EXCLUDED.channel_title, channel_thumbnail_url=EXCLUDED.channel_thumbnail_url,
         refresh_token_encrypted=COALESCE(EXCLUDED.refresh_token_encrypted, youtube_accounts.refresh_token_encrypted),
         token_iv=COALESCE(EXCLUDED.token_iv, youtube_accounts.token_iv),
         token_tag=COALESCE(EXCLUDED.token_tag, youtube_accounts.token_tag),
         scopes=EXCLUDED.scopes, updated_at=now()`,
      [session.user.id, channel.id, channel.snippet?.title ?? "YouTube channel", channelThumbnail,
       encrypted?.encrypted ?? existing.rows[0]?.refresh_token_encrypted,
       encrypted?.iv ?? existing.rows[0]?.token_iv,
       encrypted?.tag ?? existing.rows[0]?.token_tag,
       tokens.scope?.split(" ") ?? []]
    );
    // Start the one-time 24-hour trial only after a YouTube channel is successfully connected.
    await pool.query(
      `INSERT INTO user_subscriptions (user_id, trial_started_at, access_until, access_type)
       VALUES ($1, now(), now() + interval '24 hours', 'trial')
       ON CONFLICT (user_id) DO NOTHING`,
      [session.user.id]
    );
    const response = NextResponse.redirect(new URL("/", request.url));
    response.cookies.delete("youtube_oauth_state");
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "YouTube connection failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}