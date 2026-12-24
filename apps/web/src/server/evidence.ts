import "server-only";
import { createHash } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { audit, projectAccess, Refuse } from "./api";
import { asTeam } from "./db";

const keys = () => {
  const seed = Buffer.from(process.env.EVIDENCE_SEED ?? "", "hex");
  if (seed.length !== 32) throw new Refuse(503, "Signing is not set up on this server");
  return ml_dsa65.keygen(new Uint8Array(seed));
};
export const publicKey = () => Buffer.from(keys().publicKey).toString("hex");

export async function signPack(project: string) {
  const a = await projectAccess(project, "reviewer");
  return asTeam(a.org, async (q) => {
    const [run] = await q<{
      id: string;
      commit_sha: string;
      finished_at: Date;
      result: { findings: { state: string }[]; gaps: unknown[]; closed: number; requests: number };
    }>(
      "select r.id, r.commit_sha, r.finished_at, r.result from run r join project p on p.id = r.project_id where r.project_id = $1 and r.status = 'finished' and r.kind = 'check' and r.result is not null and r.pull_request is null and r.branch = p.default_branch order by r.finished_at desc limit 1",
      [project],
    );
    if (!run) throw new Refuse(409, "There is no finished run on the default branch yet");
    const [p] = await q<{ name: string; repo: string }>("select name, repo from project where id = $1", [project]);
    const pack = JSON.stringify(
      {
        format: "crossbleed-evidence/1",
        project: p.name,
        repository: p.repo,
        commit: run.commit_sha,
        tested_at: run.finished_at,
        signed_at: new Date().toISOString(),
        requests: run.result.requests,
        proven_closed: run.result.closed,
        findings: run.result.findings.filter((f) => f.state !== "expected"),
        not_tested: run.result.gaps,
        limits: "Covers the pages, people and test data of this run. It does not prove that no other path exists.",
      },
      null,
      2,
    );
    const bytes = new TextEncoder().encode(pack);
    const signature = Buffer.from(ml_dsa65.sign(bytes, keys().secretKey)).toString("hex");
    const [e] = await q<{ id: string }>(
      "insert into evidence (org_id, project_id, run_id, pack, sha256, signature, created_by) values ($1, $2, $3, $4, $5, $6, $7) returning id",
      [a.org, project, run.id, pack, createHash("sha256").update(bytes).digest("hex"), signature, a.me!.id],
    );
    await audit(q, a.org, a.me!.id, "evidence.signed", { project, evidence: e.id });
    return e;
  });
}
