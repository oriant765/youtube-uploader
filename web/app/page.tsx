import { auth, signIn, signOut } from "@/auth";
import { revalidatePath } from "next/cache";
import { pool } from "@/lib/db";
import ThemeToggle from "@/components/theme-toggle";
import ZipUploader from "@/components/zip-uploader";
import ProjectsPanel from "@/components/projects-panel";
import SubscriptionPanel from "@/components/subscription-panel";
import ChannelAvatar from "@/components/channel-avatar";

async function disconnectYouTube() {
  "use server";
  const session = await auth();
  if (!session?.user?.id) return;
  await pool.query("DELETE FROM youtube_accounts WHERE user_id=$1", [session.user.id]);
  revalidatePath("/");
}

export default async function Home() {
  const session = await auth();
  if (session?.user?.id) {
    await pool.query("ALTER TABLE youtube_accounts ADD COLUMN IF NOT EXISTS channel_thumbnail_url TEXT");
  }
  const githubLogin = (session?.user as ({ githubLogin?: string; name?: string | null } | undefined))?.githubLogin ?? session?.user?.name ?? "пользователь";
  const connectedAccount = session?.user?.id
    ? (await pool.query(
        "SELECT channel_title, channel_thumbnail_url FROM youtube_accounts WHERE user_id=$1 LIMIT 1",
        [session.user.id]
      )).rows[0]
    : undefined;
  const connectedChannel = connectedAccount?.channel_title as string | undefined;
  const connectedChannelAvatar = connectedAccount?.channel_thumbnail_url as string | undefined;
  const connected = Boolean(session?.user && connectedChannel);

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Oriant YouTube Uploader">
          <span className="brand-mark"><span /></span>
          <span className="brand-word">ORI<span>ANT</span></span>
          <span className="brand-divider" />
          <span className="brand-product">VIDEO UPLOADER</span>
        </a>
        <div className="top-actions">
          <span className="topbar-status" aria-label="Система онлайн"><i /></span>
          <a className="nav-link" href="/privacy">Конфиденциальность</a>
          <a className="nav-link" href="/terms">Условия</a>
          <ThemeToggle />
          {session?.user
            ? <form action={async () => { "use server"; await signOut(); }}><button className="btn" type="submit">Выйти</button></form>
            : <form action={async () => { "use server"; await signIn("github"); }}><button className="btn primary" type="submit">Войти</button></form>}
        </div>
      </header>
      <main className="main-content">
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span className="dot" /> ORIANT WORKSPACE</div>
            {session?.user ? <>
              <h1>Привет,<br /><em>{githubLogin}.</em></h1>
              <p>Привет, {session.user.name ?? "пользователь"}. Управляй публикациями, расписанием и обработкой видео в одном пространстве.</p>
            </> : <>
              <h1>Публикуй<br /><em>без рутины.</em></h1>
              <p>Пакетная загрузка, умное расписание и автоматическая публикация Shorts на YouTube. Всё в одном рабочем пространстве.</p>
            </>}
            <div className="hero-meta"><span>UPLOAD</span><span>PROCESS</span><span>PUBLISH</span></div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
            <div className="art-core">{connectedChannelAvatar ? <ChannelAvatar className="channel-avatar-orbit" src={connectedChannelAvatar} /> : <div className="youtube-mark"><span /></div>}</div>
            <span className="art-tag tag-top">AUTOMATED / 24·7</span>
            <span className="art-tag tag-bottom">ORIANT</span>
            <span className="art-cross cross-a">+</span><span className="art-cross cross-b">+</span>
          </div>
        </section>
        <div className="workspace-label">
          <div><span className="section-kicker">WORKSPACE</span></div>
          <span className="workspace-date">{connected ? "КАНАЛ ПОДКЛЮЧЁН" : "НАЧНИ РАБОТУ"}</span>
        </div>
        <section className="dashboard-section">
          {session?.user && connectedChannel && <div className="dashboard-section-heading">
            <div><div className="eyebrow"><span className="dot" /> ACCOUNT STATUS</div><h2>Подключение активно</h2><p>Твой YouTube-канал готов к пакетной публикации.</p></div>
            <span className="connection-pill"><i /> LIVE</span>
          </div>}
          <section className="hero-panel">
            {session?.user ? connectedChannel ? <>
              <div className="account-card">
                <div className="account-icon"><ChannelAvatar className="channel-avatar-image" src={connectedChannelAvatar} alt="Аватар YouTube-канала" /></div>
                <div className="account-copy"><span className="field-label">CONNECTED CHANNEL</span><h2>{connectedChannel}</h2><p>Канал успешно связан с твоим аккаунтом.</p></div>
                <span className="account-check">✓</span>
              </div>
              <form action={disconnectYouTube}><button className="btn danger" type="submit">Отключить YouTube</button></form>
            </> : <>
              <div className="connect-layout"><div><div className="eyebrow"><span className="dot" /> STEP 01 / CONNECT</div><h2>Подключи свой канал</h2><p>Авторизуй Google-аккаунт, чтобы связать личный YouTube-канал с сервисом и открыть инструменты публикации.</p><a className="btn primary" href="/api/youtube/connect">Подключить YouTube <span className="btn-arrow">↗</span></a></div><div className="connect-mark">YT<span>↗</span></div></div>
              <div className="access-notice"><h3>Нужен доступ к сервису?</h3><p>Если ты только вошёл через GitHub, напиши адрес своей электронной почты в Telegram или на почту поддержки. После подтверждения тебе откроется доступ к сервису.</p><div className="footer-support"><a href="https://t.me/oriant_oda" target="_blank" rel="noopener noreferrer">Telegram @oriant_oda</a><a href="mailto:oriant765@hotmail.com">oriant765@hotmail.com</a></div></div>
            </> : <>
              <div className="connect-layout"><div><div className="eyebrow"><span className="dot" /> GET STARTED</div><h2>Добро пожаловать в Video Studio</h2><p>Войди через GitHub, чтобы подключить YouTube-канал и начать управлять пакетными публикациями. Данные каждого пользователя изолированы.</p><form action={async () => { "use server"; await signIn("github"); }}><button className="btn primary" type="submit">Войти через GitHub <span className="btn-arrow">↗</span></button></form></div><div className="connect-mark">ORI<span>+</span></div></div>
            </>}
          </section>
          {connected && <div className="tools-grid"><SubscriptionPanel /><ZipUploader /></div>}
        </section>
        {connected && <ProjectsPanel />}
      </main>
      <footer>
        <div className="footer-brand"><span className="brand-mark"><span /></span><span>ORI<span>ANT</span> / VIDEO STUDIO</span></div>
        <div className="footer-support"><span>Нужна помощь?</span><a href="https://t.me/oriant_oda" target="_blank" rel="noopener noreferrer">Telegram @oriant_oda</a><a href="mailto:oriant765@hotmail.com">oriant765@hotmail.com</a></div>
        <span className="footer-copy">© ORIANT 2026</span>
      </footer>
    </div>
  );
}
