import type { Saved } from "./commands.ts";
import type { Say } from "./harness.ts";
import { VERSION } from "./version.ts";

export interface StrengthRow {
  rule: string;
  sql: string;
  noticed: boolean;
  by: string;
}
interface Cloud {
  id: string | null;
  said: string;
  step: Say;
  failed(why: string): Promise<void>;
  put(path: string, body: unknown): Promise<string>;
}

/**
 * Opens a run on Crossbleed cloud and reports each step while it works. GitHub signs who is calling, so there is no
 * secret to store. Nothing here can change the verdict: if the cloud is down, the check carries on.
 */
export async function follow(kind: "check" | "strength"): Promise<Cloud> {
  const base = process.env.CROSSBLEED_URL!.replace(/\/$/, "");
  const off = (said: string): Cloud => ({
    id: null,
    said,
    step: () => {},
    failed: async () => {},
    put: async () => said,
  });
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: secret } = process.env;
  const project = process.env.CROSSBLEED_PROJECT;
  if (!project) return off("Not uploading: set CROSSBLEED_PROJECT to the project number from your settings page.");
  if (!url || !secret) return off("Not uploading: this job has no `id-token: write` permission.");
  let id: string;
  let token: string;
  try {
    const signal = AbortSignal.timeout(15_000);
    const identity = await fetch(`${url}&audience=${encodeURIComponent(base)}`, {
      headers: { authorization: `Bearer ${secret}` },
      signal,
    });
    if (!identity.ok) throw new Error(`GitHub gave no identity (${identity.status})`);
    const { value } = (await identity.json()) as { value: string };
    const start = await fetch(`${base}/api/v1/runs`, {
      method: "POST",
      headers: { authorization: `Bearer ${value}`, "content-type": "application/json" },
      body: JSON.stringify({ project, version: VERSION, kind }),
      signal,
    });
    if (!start.ok) throw new Error(`the server said ${start.status}: ${(await start.text()).slice(0, 200)}`);
    ({ id, token } = (await start.json()) as { id: string; token: string });
  } catch (e) {
    return off(`Not uploading: ${(e as Error).message}. The check carries on.`);
  }
  const send = (path: string, method: string, body: unknown) =>
    fetch(`${base}/api/v1/runs/${id}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  const steps: { step: string; detail: string; at: string }[] = [];
  let sent = 0;
  let busy: Promise<void> = Promise.resolve();
  // Each answer carries a fresh 10-minute token, so a long run keeps its access.
  const report = (more: object = {}) => {
    sent = Date.now();
    busy = busy.then(async () => {
      const r = await send("", "PATCH", { steps: steps.slice(-40), ...more }).catch(() => null);
      if (r?.ok) token = ((await r.json()) as { token?: string }).token ?? token;
    });
    return busy;
  };
  let told = 0;
  const beat = setInterval(() => {
    // something new to say, or a sign of life once a minute
    if (told === steps.length && Date.now() - sent < 60_000) return;
    told = steps.length;
    void report();
  }, 2000);
  beat.unref();
  return {
    id,
    said: `Follow this run: ${base}/app/runs/${id}`,
    step: (step, detail) => {
      steps.push({ step: step.slice(0, 20), detail: detail.slice(0, 200), at: new Date().toISOString() });
      if (Date.now() - sent > 2000) {
        told = steps.length;
        void report();
      }
    },
    async failed(why) {
      clearInterval(beat);
      await report({ failed: why.split("\n")[0].slice(0, 300) });
    },
    async put(path, body) {
      clearInterval(beat);
      // a quick run may not have told its last steps yet
      if (told < steps.length) await report();
      await busy;
      const done = await send(path, "PUT", body);
      if (!done.ok) throw new Error(`the server said ${done.status}: ${(await done.text()).slice(0, 200)}`);
      return `Uploaded: ${base}/app/runs/${id}`;
    },
  };
}

/** Sends verdicts, page names and column names. No response bodies, no values, no secrets of the app. */
export function uploadRun(cloud: Cloud, s: Saved, lock: string): Promise<string> {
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
  return cloud.put("/result", {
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
  });
}
export async function uploadStrength(rows: StrengthRow[]): Promise<string> {
  const cloud = await follow("strength");
  if (!cloud.id) return cloud.said;
  // the rule and where it was noticed. The full query stays in CI.
  return cloud.put("/strength", { rows: rows.map(({ rule, noticed, by }) => ({ rule, noticed, by })) });
}
