import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { audit, bodyOf, route, teamAccess } from "@/server/api";
import { SITE } from "@/server/auth";
import { asTeam } from "@/server/db";
export const POST = route<{ id: string }>(async (req, { id }) => {
  const b = await bodyOf(req, z.object({ role: z.enum(["reviewer", "member", "auditor"]) }));
  const a = await teamAccess(id, "owner");
  const token = randomBytes(24).toString("base64url");
  await asTeam(a.org, async (q) => {
    await q(
      "insert into invite (org_id, token_hash, role, created_by, expires_at) values ($1, $2, $3, $4, now() + interval '7 days')",
      [a.org, createHash("sha256").update(token).digest("hex"), b.role, a.me.id],
    );
    await audit(q, a.org, a.me.id, "member.invited", { role: b.role });
  });
  return { link: `${SITE}/join/${token}` };
});
