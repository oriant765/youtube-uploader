import { Pool } from "pg";
const globalForPg = globalThis as typeof globalThis & { youtubeUploaderPool?: Pool };
export const pool = globalForPg.youtubeUploaderPool ?? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: true },
  max: 5,
  connectionTimeoutMillis: 10000
});
if (process.env.NODE_ENV !== "production") globalForPg.youtubeUploaderPool = pool;