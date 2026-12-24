import { Refuse, route } from "@/server/api";
import { githubEvent } from "@/server/github";

const MAX = 1_000_000;
export const POST = route(async (req) => {
  if (Number(req.headers.get("content-length") ?? 0) > MAX) throw new Refuse(413, "Too large");
  const body = Buffer.from(await req.arrayBuffer());
  if (body.length > MAX) throw new Refuse(413, "Too large");
  return githubEvent(req.headers, body);
}, false);
