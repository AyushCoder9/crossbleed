import type { Saved } from "./commands.ts";

/** Sends verdicts, page names and column names to Crossbleed cloud. No response bodies, no values, no secrets of the app. */
export async function uploadRun(s: Saved, lock: string): Promise<string> {
  const base = process.env.CROSSBLEED_URL!.replace(/\/$/, "");
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: secret } = process.env;
  const project = process.env.CROSSBLEED_PROJECT;
  if (!project) return "Not uploaded: set CROSSBLEED_PROJECT to the project number from your settings page.";
  if (!url || !secret) return "Not uploaded: this job has no `id-token: write` permission.";
  const identity = await fetch(`${url}&audience=${encodeURIComponent(base)}`, {
    headers: { authorization: `Bearer ${secret}` },
  });
  if (!identity.ok) throw new Error(`GitHub gave no identity (${identity.status})`);
  const { value } = (await identity.json()) as { value: string };
  const start = await fetch(`${base}/api/v1/runs`, {
    method: "POST",
    headers: { authorization: `Bearer ${value}`, "content-type": "application/json" },
    body: JSON.stringify({ project, version: "0.1.0" }),
  });
  if (!start.ok) throw new Error(`the server said ${start.status}: ${(await start.text()).slice(0, 200)}`);
  const { id, token } = (await start.json()) as { id: string; token: string };
  const clean = (f: Saved["verdict"]["all"][number]) => ({
    id: f.id,
    viewer: f.viewer,
    whose: f.whose,
    can: f.can,
    what: f.what,
    where: f.where,
    state: f.state,
    outsider: f.outsider,
    check: f.evidence?.check ?? null,
    note: f.note ?? null,
  });
  const body = {
    at: s.at,
    pass: s.verdict.pass,
    findings: s.verdict.all.map(clean),
    lost: s.verdict.lost,
    closed: s.result.closed,
    requests: s.result.requests,
    rush: s.result.rush,
    ms: s.result.ms,
    gaps: s.result.gaps.map(({ viewer, where, check, reason }) => ({ viewer, where, check, reason })),
    nearMisses: s.result.nearMisses.map(({ where, viewer, columns }) => ({ where, viewer, columns })),
    lock,
  };
  const done = await fetch(`${base}/api/v1/runs/${id}/result`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!done.ok) throw new Error(`the server said ${done.status}: ${(await done.text()).slice(0, 200)}`);
  return `Uploaded: ${base}/app/runs/${id}`;
}
