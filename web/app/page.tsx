import { auth, signIn, signOut } from "@/auth";
import ThemeToggle from "@/components/theme-toggle";

export default async function Home(){
 const session=await auth();
 return <div className="shell">
  <header className="topbar"><a className="brand" href="/"><span className="brand-mark">◉</span><span>ORIANT</span><span className="brand-accent">UPLOADER</span></a>
   <div className="top-actions"><a className="nav-link" href="/privacy">Конфиденциальность</a><a className="nav-link" href="/terms">Условия</a><ThemeToggle/>
   {session?.user?<form action={async()=>{"use server";await signOut();}}><button className="btn">Выйти</button></form>:<form action={async()=>{"use server";await signIn("github");}}><button className="btn primary">Войти через GitHub</button></form>}</div>
  </header>
  <main>
   <section className="hero"><div className="eyebrow"><span className="dot"/> ORIANT · VIDEO WORKFLOW</div>
    {session?.user?<><h1>С возвращением,<br/>{session.user.name??"пользователь"}.</h1><p>Твой аккаунт GitHub подключён. Следующий шаг — авторизовать YouTube-канал.</p></>:<><h1>Видео. Публикации.<br/>Под твоим контролем.</h1><p>Подготовка и публикация видео на YouTube в одном месте. Подключай собственный канал, управляй очередью и планируй публикации.</p></>}
   </section>
   <section className="hero-panel">{session?.user?<><h2>Подключение YouTube</h2><p>Авторизуй свой Google-аккаунт, чтобы связать личный YouTube-канал с сервисом.</p><a className="btn primary" href="/api/youtube/connect">Подключить YouTube</a></>:<><h2>Начни со своего аккаунта</h2><p>Войди через GitHub. После входа можно будет подключить отдельный YouTube-канал. Данные разных пользователей разделены.</p><form action={async()=>{"use server";await signIn("github");}}><button className="btn primary">Войти через GitHub</button></form></>}</section>
   <div className="section-head"><h2>Возможности платформы</h2><span style={{fontSize:11,color:"var(--muted)"}}>ORIANT CONTROL PANEL STYLE</span></div>
   <section className="feature-grid">
    <article className="feature"><small>01 / ACCOUNT</small><h3>Личный аккаунт</h3><p>Вход через GitHub и отдельный профиль пользователя.</p></article>
    <article className="feature"><small>02 / YOUTUBE</small><h3>Свой YouTube-канал</h3><p>Безопасное подключение Google и публикация от имени своего канала.</p></article>
    <article className="feature"><small>03 / WORKFLOW</small><h3>Очередь и расписание</h3><p>Подготовка видео и управление будущими публикациями.</p></article>
   </section>
  </main>
  <footer><span>© ORIANT · YOUTUBE UPLOADER</span><span>Личный центр управления публикациями</span></footer>
 </div>;
}