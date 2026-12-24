import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Refuse } from "./api";
import { ask } from "./db";

const Event = z.object({
  action: z.string().max(100).optional(),
  repository: z.object({ id: z.number().int(), full_name: z.string().max(200) }).optional(),
});
/** GitHub signs the exact bytes it sent, so they are checked before anything is parsed. */
export async function githubEvent(headers: Headers, body: Buffer) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) throw new Refuse(503, "GitHub events are not set up on this server");
  const given = Buffer.from(headers.get("x-hub-signature-256") ?? "");
  const right = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  if (given.length !== right.length || !timingSafeEqual(given, right)) throw new Refuse(401, "Wrong signature");
  const id = headers.get("x-github-delivery");
  const name = headers.get("x-github-event");
  if (!id || id.length > 100 || !name) throw new Refuse(400, "Not a GitHub event");
  const e = Event.safeParse(JSON.parse(body.toString("utf8")));
  if (!e.success) throw new Refuse(400, "Not a GitHub event");
  const moved = name === "repository" && ["renamed", "transferred"].includes(e.data.action ?? "");
  const repo = moved ? e.data.repository : undefined;
  const [r] = await ask<{ fresh: boolean }>("select app.github_event($1, $2, $3, $4) as fresh", [
    id,
    name,
    repo?.id ?? null,
    repo?.full_name ?? null,
  ]);
  return { fresh: r.fresh };
}
