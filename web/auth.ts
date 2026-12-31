import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: true }, max: 5 });

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt" },
  providers: [GitHub({
    clientId: process.env.AUTH_GITHUB_ID,
    clientSecret: process.env.AUTH_GITHUB_SECRET
  })],
  callbacks: {
    async jwt({ token, account, profile }) {
      if (account?.provider === "github" && profile && "id" in profile) {
        const githubId = String(profile.id);
        const login = String(profile.login ?? token.name ?? "github-user");
        token.githubLogin = login;
        const avatar = typeof profile.avatar_url === "string" ? profile.avatar_url : null;
        const result = await pool.query(
          `INSERT INTO users (github_id, github_login, github_avatar_url, last_login_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (github_id) DO UPDATE SET github_login=EXCLUDED.github_login,
             github_avatar_url=EXCLUDED.github_avatar_url, last_login_at=now(), updated_at=now()
           RETURNING id`,
          [githubId, login, avatar]
        );
        token.appUserId = result.rows[0].id;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        if (typeof token.appUserId === "string") (session.user as typeof session.user & { id: string }).id = token.appUserId;
        if (typeof token.githubLogin === "string") (session.user as typeof session.user & { githubLogin: string }).githubLogin = token.githubLogin;
      }
      return session;
    }
  }
});