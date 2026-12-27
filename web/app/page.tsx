import { auth, signIn, signOut } from "@/auth";
import { revalidatePath } from "next/cache";
import { pool } from "@/lib/db";
import ThemeToggle from "@/components/theme-toggle";
import ZipUploader from "@/components/zip-uploader";
import ProjectsPanel from "@/components/projects-panel";
import SubscriptionPanel from "@/components/subscription-panel";

async function disconnectYouTube() {
 "use server";
 const session = await auth();
 if (!session?.user?.id) return;
 await pool.query("DELETE FROM youtube_accounts WHERE user_id=$1", [session.user.id]);
 revalidatePath("/");
}

export default async function Home(){
 const session=await auth();
 const connectedChannel = session?.user?.id
  ? (await pool.query(
      "SELECT channel_title FROM youtube_accounts WHERE user_id=$1 LIMIT 1",
      [session.user.id]
    )).rows[0]?.channel_title as string | undefined
  : undefined;
 return <div className="shell">
  <header className="topbar"><a className="brand" href="/"><span className="brand-mark">◉</span><span>YOUTUBE</span><span className="brand-accent">UPLOADER</span></a>
   <div className="top-actions"><a className="nav-link" href="/privacy">Конфиденциальность</a><a className="nav-link" href="/terms">Условия</a><ThemeToggle/>
   {session?.user?<form action={async()=>{"use server";await signOut();}}><button className="btn">Выйти</button></form>:<form action={async()=>{"use server";await signIn("github");}}><button className="btn primary">Войти через GitHub</button></form>}</div>
  </header>
  <main>
   <section className="hero"><div className="eyebrow"><span className="dot"/> ORIANT · VIDEO WORKFLOW</div>
    {session?.user?<><h1>С возвращением,<br/>{session.user.name??"пользователь"}.</h1><p>Твой аккаунт GitHub подключён. Управляй пакетной публикацией видео на своём YouTube-канале.</p></>:<><h1>Видео. Публикации.<br/>Под твоим контролем.</h1><p>Подготовка и публикация видео на YouTube в одном месте. Подключай собственный канал, управляй очередью и планируй публикации.</p></>}
   </section>
   <section className="dashboard-section">
    {session?.user && connectedChannel && <div className="dashboard-section-heading"><div className="eyebrow"><span className="dot"/> ACCOUNT · NEW TASK</div><h2>Аккаунт и создание задачи</h2><p>Управляй подключением YouTube и создавай новую задачу публикации.</p></div>}
   <section className="hero-panel">{session?.user?connectedChannel?<><h2>YouTube подключён</h2><p>Канал <strong>{connectedChannel}</strong> успешно связан с твоим аккаунтом.</p><div className="eyebrow"><span className="dot"/> ПОДКЛЮЧЕНИЕ АКТИВНО</div><form action={disconnectYouTube}><button className="btn">Отключить YouTube</button></form></>:<><h2>Подключение YouTube</h2><p>Авторизуй свой Google-аккаунт, чтобы связать личный YouTube-канал с сервисом.</p><a className="btn primary" href="/api/youtube/connect">Подключить YouTube</a><div className="access-notice"><h3>Нужен доступ к сервису?</h3><p>Если ты только вошёл через GitHub, напиши адрес своей электронной почты в Telegram или на почту поддержки. После подтверждения тебе откроется доступ к сервису.</p><div className="footer-support"><a href="https://t.me/oriant_oda" target="_blank" rel="noopener noreferrer">Telegram @oriant_oda</a><a href="mailto:oriant765@hotmail.com">oriant765@hotmail.com</a></div></div></>:<><h2>Начни со своего аккаунта</h2><p>Войди через GitHub. После входа можно будет подключить отдельный YouTube-канал. Данные разных пользователей разделены.</p><form action={async()=>{"use server";await signIn("github");}}><button className="btn primary">Войти через GitHub</button></form></>}</section>
   {session?.user && connectedChannel && <><SubscriptionPanel/><ZipUploader/></>}
   </section>
   {session?.user && connectedChannel && <ProjectsPanel/>}
  </main>
  <footer>
   <span>© ORIANT · YOUTUBE UPLOADER</span>
   <div className="footer-support">
    <span>Возникли ошибки или вопросы? Обращайтесь:</span>
    <a href="https://t.me/oriant_oda" target="_blank" rel="noopener noreferrer">Telegram @oriant_oda</a>
    <a href="mailto:oriant765@hotmail.com">oriant765@hotmail.com</a>
   </div>
  </footer>
 </div>;
}
