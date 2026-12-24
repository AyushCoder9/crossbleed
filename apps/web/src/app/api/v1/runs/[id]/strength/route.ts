import { bodyOf, route } from "@/server/api";
import { finishStrength, StrengthRows } from "@/server/ci";
export const PUT = route<{ id: string }>(
  async (req, { id }) => finishStrength(req.headers.get("authorization"), id, await bodyOf(req, StrengthRows)),
  false,
);
