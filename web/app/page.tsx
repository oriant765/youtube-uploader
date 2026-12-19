import { auth } from "@/auth";
import { signIn, signOut } from "@/auth";

const button: React.CSSProperties = {display:"inline-block",padding:"12px 18px",borderRadius:10,border:"1px solid #d0d5dd",background:"white",fontWeight:600};

export default async function Home() {
  const session = await auth();
  return <main style={{maxWidth:1040,margin:"0 auto",padding:"32px 24px 24px"}}>
    <header style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:16}}>
      <a href="/" style={{fontSize:22,fontWeight:750,letterSpacing:"-.5px"}}>YouTube Uploader</a>
      <nav style={{display:"flex",gap:18,fontSize:14,color:"#667085"}}>
        <a href="/privacy">Конфиденциальность</a><a href="/terms">Условия</a>
        {session?.user ? <form action={async()=>{"use server";await signOut();}}><button style={button}>Выйти</button></form> : null}
      </nav>
    </header>
    <section style={{background:"linear-gradient(135deg,#101828,#263b61)",color:"white",borderRadius:24,padding:"64px  min(7vw,72px)",marginTop:52}}>
      <div style={{fontSize:13,fontWeight:700,color:"#b9c9e8",letterSpacing:1.5}}>VIDEO WORKFLOW, SIMPLIFIED</div>
      {session?.user ? <>
        <h1 style={{fontSize:42,lineHeight:1.1,letterSpacing:"-1.5px",maxWidth:700}}>Добро пожаловать, {session.user.name ?? "пользователь"}.</h1>
        <p style={{fontSize:17,lineHeight:1.7,color:"#d0d9e8",maxWidth:650}}>GitHub подключён. Теперь авторизуй свой YouTube-канал, чтобы связать его с личным аккаунтом.</p>
        <a href="/api/youtube/connect" style={{...button,background:"#e53935",color:"white",border:0,marginTop:12}}>Подключить YouTube</a>
      </> : <>
        <h1 style={{fontSize:48,lineHeight:1.08,letterSpacing:"-1.8px",maxWidth:720,margin:"18px 0"}}>Загружай видео. Планируй публикации. Управляй своим каналом.</h1>
        <p style={{fontSize:18,lineHeight:1.7,color:"#d0d9e8",maxWidth:660}}>Единое пространство для подготовки и публикации видео на YouTube. Подключай собственный канал и управляй публикациями через свой аккаунт.</p>
        <form action={async()=>{"use server";await signIn("github");}}><button style={{...button,background:"white",color:"#101828",border:0,marginTop:18}}>Войти через GitHub</button></form>
      </>}
    </section>
    <section style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))",gap:16,marginTop:24}}>
      {[
        ["01","Твой аккаунт","Каждый пользователь входит через собственный GitHub-аккаунт."],
        ["02","Твой YouTube-канал","Подключение Google выполняется отдельно для каждого пользователя."],
        ["03","Раздельные данные","Аккаунты и настройки пользователей хранятся отдельно."]
      ].map(([n,t,d])=><article key={n} style={{background:"white",border:"1px solid #e4e7ec",borderRadius:16,padding:22}}><div style={{fontSize:12,color:"#667085",fontWeight:700}}>{n}</div><h2 style={{fontSize:19,margin:"12px 0 8px"}}>{t}</h2><p style={{color:"#667085",lineHeight:1.6,margin:0}}>{d}</p></article>)}
    </section>
    <footer style={{display:"flex",justifyContent:"space-between",flexWrap:"wrap",gap:12,borderTop:"1px solid #e4e7ec",marginTop:48,paddingTop:20,color:"#667085",fontSize:13}}>
      <span>© 2026 YouTube Uploader</span><span>Контакт: oriant765@gmail.com</span>
    </footer>
  </main>;
}