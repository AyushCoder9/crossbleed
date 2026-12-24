import { createHmac, randomBytes } from "node:crypto";
import pg from "pg";

/** For Crossbleed's own check only: signs a planted person in and prints their cookie. It needs the server's secret and database. */
const [user] = process.argv.slice(2);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const token = randomBytes(24).toString("base64url");
await db.query(
  `insert into session (id, token, "userId", "expiresAt") values ($1, $2, $3, now() + interval '1 hour')`,
  [randomBytes(12).toString("hex"), token, user],
);
await db.end();
console.log(
  `better-auth.session_token=${encodeURIComponent(
    `${token}.${createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "")
      .update(token)
      .digest("base64")}`,
  )}`,
);
