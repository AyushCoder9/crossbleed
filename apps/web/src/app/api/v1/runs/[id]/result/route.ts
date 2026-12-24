import { bodyOf, route } from "@/server/api";
import { finishRun, Result } from "@/server/ci";
export const PUT = route<{ id: string }>(
  async (req, { id }) => finishRun(req.headers.get("authorization"), id, await bodyOf(req, Result)),
  false,
);
