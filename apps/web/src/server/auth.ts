import "server-only";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { anonymous } from "better-auth/plugins";
import { headers } from "next/headers";
import { cache } from "react";
import { ask, cloudReady, pool } from "./db";

export const SITE =
  process.env.SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "http://localhost:4610");
const hosted = SITE.startsWith("https://");
const github =
  process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
    ? { clientId: process.env.GITHUB_CLIENT_ID, clientSecret: process.env.GITHUB_CLIENT_SECRET }
    : null;
export const hasGitHub = Boolean(github);

export const auth = betterAuth({
  appName: "Crossbleed",
  baseURL: SITE,
  secret: process.env.BETTER_AUTH_SECRET ?? "not-configured-not-configured-not-configured",
  database: pool,
  ...(github ? { socialProviders: { github } } : {}),
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  advanced: {
    useSecureCookies: hosted,
    ipAddress: { ipAddressHeaders: ["x-vercel-forwarded-for", "x-forwarded-for"] },
  },
  rateLimit: {
    enabled: hosted,
    storage: "database",
    window: 60,
    max: 200,
    customRules: { "/sign-in/anonymous": { window: 600, max: 40 } },
  },
  plugins: [
    anonymous({
      emailDomainName: "guest.crossbleed.invalid",
      disableDeleteAnonymousUser: true,
      onLinkAccount: async ({ anonymousUser, newUser }) => {
        await ask("select app.move_guest($1, $2)", [anonymousUser.user.id, newUser.user.id]);
      },
    }),
    passkey({ rpName: "Crossbleed", rpID: new URL(SITE).hostname, origin: SITE }),
    nextCookies(),
  ],
});

export interface Me {
  id: string;
  name: string;
  guest: boolean;
}
export const whoami = cache(async (): Promise<Me | null> => {
  const from = await headers(); // first, so a page that asks who is looking is never prepared ahead of time
  if (!cloudReady) return null;
  const s = await auth.api.getSession({ headers: from });
  return s
    ? { id: s.user.id, name: s.user.name, guest: Boolean((s.user as { isAnonymous?: boolean }).isAnonymous) }
    : null;
});
export type Role = "owner" | "reviewer" | "member" | "auditor";
export const myTeams = (user: string) =>
  ask<{ id: string; name: string; role: Role }>("select * from app.my_teams($1)", [user]);
