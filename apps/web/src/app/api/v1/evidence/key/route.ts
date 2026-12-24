import { route } from "@/server/api";
import { publicKey } from "@/server/evidence";
export const GET = route(async () => ({ algorithm: "ML-DSA-65", publicKey: publicKey() }));
