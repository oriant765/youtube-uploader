import { auth } from "@/auth";
import { signIn, signOut } from "@/auth";

export default async function Home() {
  const session = await auth();
  return <main style={{maxWidth: 920, margin: "72px auto", padding: 24}}>
    <header style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
      <strong style={{fontSize:24}}>YouTube Uploader</strong>
      {session?.user ? <form action={async () => { "use server"; await signOut(); }}>
        <button style={buttonStyle}>Выйти</button>
      </form> : null}
    </header>
    <section style={{background:"white",border:"1px solid #e4e7ec",borderRadius:18,padding:36,marginTop:40}}>
      {session?.user ? <>
        <h1 style={{fontSize:32,marginTop:0}}>Привет, {session.user.name ?? "пользователь"}!</h1>
        <p>Аккаунт GitHub подключён. Следующий шаг — привязать YouTube-канал.</p>
        <a href="/api/youtube/connect" style={{...buttonStyle,display:"inline-block",background:"#d92d20",color:"white",border:0}}>Подключить YouTube</a>
      </> : <>
        <h1 style={{fontSize:34,marginTop:0}}>Управляй публикациями на YouTube</h1>
        <p style={{color:"#667085",lineHeight:1.6}}>Войди через GitHub, подключи свой YouTube-канал и загружай видео с расписанием. Данные каждого пользователя хранятся отдельно.</p>
        <form action={async () => { "use server"; await signIn("github"); }}>
          <button style={{...buttonStyle,background:"#172033",color:"white",border:0}}>Войти через GitHub</button>
        </form>
      </>}
    </section>
  </main>;
}
const buttonStyle: React.CSSProperties = {display:"inline-block",padding:"12px 18px",borderRadius:10,border:"1px solid #d0d5dd",background:"white",fontWeight:600};