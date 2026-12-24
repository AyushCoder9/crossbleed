import { idOf, projectAccess, Refuse, route } from "@/server/api";
import { ask } from "@/server/db";
import { publicKey } from "@/server/evidence";
export const GET = route<{ id: string }>(async (_, { id }) => {
  const [r] = await ask<{ p: string | null }>("select app.project_of_evidence($1) as p", [idOf(id)]);
  if (!r?.p) throw new Refuse(404, "Not found");
  const a = await projectAccess(r.p);
  if (!a.role) throw new Refuse(404, "Not found");
  const [e] = await a.read((q) =>
    q<{ pack: string; signature: string }>("select pack, signature from evidence where id = $1", [id]),
  );
  return new Response(
    JSON.stringify({ pack: e.pack, algorithm: "ML-DSA-65", signature: e.signature, publicKey: publicKey() }, null, 2),
    {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="crossbleed-evidence-${id.slice(0, 8)}.json"`,
        "cache-control": "private, no-store",
      },
    },
  );
});
