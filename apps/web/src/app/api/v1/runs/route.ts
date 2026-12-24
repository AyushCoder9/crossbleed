import { z } from "zod";
import { bodyOf, route } from "@/server/api";
import { startRun } from "@/server/ci";
export const POST = route(async (req) => {
  const b = await bodyOf(
    req,
    z.object({ project: z.uuid(), version: z.string().max(40), kind: z.enum(["check", "strength"]).optional() }),
  );
  return startRun(req.headers.get("authorization"), b.project, b.version, b.kind);
}, false);
