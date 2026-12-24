import "server-only";
import { factId, readLock } from "@crossbleed/core";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { idOf, Refuse } from "./api";
import { SITE } from "./auth";
import { ask, asTeam } from "./db";

const ISSUER = "https://token.actions.githubusercontent.com";
const keys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));
const secret = () => {
  const s = process.env.RUN_TOKEN_SECRET;
  if (!s || s.length < 32) throw new Refuse(503, "Uploads are not set up on this server");
  return new TextEncoder().encode(s);
};
const claims = z.object({
  repository: z.string(),
  repository_id: z.coerce.number().int(),
  ref: z.string(),
  sha: z.string(),
  event_name: z.string(),
  head_ref: z.string().optional(),
});

/** GitHub signs who is calling. There is no long-lived secret for anybody to steal. */
export type Kind = "check" | "strength";
export async function startRun(authorization: string | null, project: string, tool: string, kind: Kind = "check") {
  const token = /^Bearer (.+)$/.exec(authorization ?? "")?.[1];
  if (!token) throw new Refuse(401, "Send GitHub's identity token");
  const { payload } = await jwtVerify(token, keys, {
    issuer: ISSUER,
    audience: new URL(SITE).origin,
    algorithms: ["RS256"],
  }).catch(() => {
    throw new Refuse(401, "GitHub's identity token was not accepted");
  });
  return openRun(claims.parse(payload), project, tool, kind);
}
/** Split from the signature check so tests can call it with made-up claims. */
export async function openRun(c: z.infer<typeof claims>, project: string, tool: string, kind: Kind = "check") {
  const [p] = await ask<{ org_id: string; repo_id: number | null }>(
    "select org_id, repo_id from app.find_project($1)",
    [idOf(project)],
  );
  // the workflow file names the project, and the project remembers the first repo that did: both sides have to agree
  if (!p || (p.repo_id !== null && p.repo_id !== c.repository_id))
    throw new Refuse(403, "This project belongs to another repository");
  const pr = /^refs\/pull\/(\d+)\//.exec(c.ref)?.[1];
  const id = await asTeam(p.org_id, async (q) => {
    if (p.repo_id === null) {
      const bound = await q(
        "update project set repo_id = $2, repo = $3 where id = $1 and repo_id is null returning id",
        [project, c.repository_id, c.repository],
      );
      if (!bound.length) throw new Refuse(409, "Another repository claimed this project a moment ago");
    }
    const [r] = await q<{ id: string }>(
      "insert into run (org_id, project_id, commit_sha, branch, pull_request, tool, kind, heard_at) values ($1, $2, $3, $4, $5, $6, $7, now()) returning id",
      [p.org_id, project, c.sha, c.head_ref || c.ref.replace("refs/heads/", ""), pr ? Number(pr) : null, tool, kind],
    );
    return r.id;
  });
  return { id, token: await runToken(p.org_id, project, id) };
}
const runToken = (org: string, project: string, run: string) =>
  new SignJWT({ org, project })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(run)
    .setAudience("run")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(secret());
async function readRunToken(authorization: string | null, run: string) {
  const token = /^Bearer (.+)$/.exec(authorization ?? "")?.[1];
  if (!token) throw new Refuse(401, "Send the run's token");
  const { payload } = await jwtVerify(token, secret(), {
    audience: "run",
    subject: idOf(run),
    algorithms: ["HS256"],
  }).catch(() => {
    throw new Refuse(401, "This token is for another run, or it has expired");
  });
  return { org: String(payload.org), project: String(payload.project) };
}

export const Progress = z.object({
  steps: z
    .array(z.object({ step: z.string().max(20), detail: z.string().max(200), at: z.iso.datetime() }))
    .max(40)
    .default([]),
  failed: z.string().max(300).optional(),
});
/** A sign of life. The answer holds a fresh token, so only a run that is still talking keeps its access. */
export async function progressRun(authorization: string | null, run: string, p: z.infer<typeof Progress>) {
  const { org, project } = await readRunToken(authorization, run);
  const [r] = await asTeam(org, (q) =>
    q<{ id: string }>(
      "update run set steps = $2, heard_at = now(), problem = $3, status = case when $3::text is null then status else 'failed' end, finished_at = case when $3::text is null then finished_at else now() end where id = $1 and status = 'running' returning id",
      [run, JSON.stringify(p.steps), p.failed ?? null],
    ),
  );
  if (!r) throw new Refuse(409, "This run has already ended");
  return { token: await runToken(org, project, run) };
}

export const StrengthRows = z.object({
  rows: z.array(z.object({ rule: z.string().max(300), noticed: z.boolean(), by: z.string().max(300) })).max(2000),
});
export async function finishStrength(authorization: string | null, run: string, r: z.infer<typeof StrengthRows>) {
  const { org } = await readRunToken(authorization, run);
  const [saved] = await asTeam(org, (q) =>
    q(
      "update run set status = 'finished', finished_at = now(), result = $2 where id = $1 and status = 'running' and kind = 'strength' returning id",
      [run, JSON.stringify(r)],
    ),
  );
  return { stored: Boolean(saved) };
}

const short = z.string().max(300);
const viewerFact = {
  viewer: short,
  whose: z.enum(["own company", "other company"]),
  can: z.enum(["read", "infer", "edit", "create", "delete", "link"]),
  what: short,
  where: short,
};
const note = z
  .object({
    kind: z.enum(["approved", "known"]),
    reason: short,
    by: short.optional(),
    date: short.optional(),
    until: short.optional(),
  })
  .nullish();
const check = z.enum(["mark", "swap", "witness", "rush", "wager", "outbox"]);
export const Result = z.object({
  at: z.iso.datetime(),
  pass: z.boolean(),
  findings: z
    .array(
      z.object({
        ...viewerFact,
        id: z.string().max(12),
        state: z.enum(["new", "expired", "approved", "known", "expected"]),
        outsider: z.boolean(),
        check: check.nullable(),
        note,
      }),
    )
    .max(20_000),
  lost: z.array(z.object({ ...viewerFact, note })).max(5000),
  closed: z.number().int().min(0),
  requests: z.number().int().min(0),
  rush: z.object({ requests: z.number().int().min(0), leaked: z.number().int().min(0) }),
  ms: z.record(z.string().max(20), z.number()),
  gaps: z.array(z.object({ viewer: short, where: short, check, reason: short })).max(20_000),
  nearMisses: z.array(z.object({ where: short, viewer: short, columns: z.array(short).max(200) })).max(2000),
  lock: z.string().max(1_500_000),
});
export type Result = z.infer<typeof Result>;

const blocking = (r: Result) =>
  r.findings.filter((f) => (f.whose === "other company" || f.outsider) && (f.state === "new" || f.state === "expired"))
    .length;

export async function finishRun(authorization: string | null, run: string, r: Result) {
  const { org, project } = await readRunToken(authorization, run);
  try {
    readLock(r.lock);
  } catch (e) {
    throw new Refuse(400, (e as Error).message);
  }
  const open = blocking(r);
  // the caller's own arithmetic is not trusted
  if (r.pass !== (open === 0)) throw new Refuse(400, "pass does not match the findings");
  return saveResult(org, project, run, r, new Date());
}

/** Stores a finished run. Only the default branch moves the history of openings and access. */
export function saveResult(org: string, project: string, run: string, r: Result, at: Date) {
  const open = blocking(r);
  return asTeam(org, async (q) => {
    const { lock: _, ...kept } = r;
    const [saved] = await q<{ branch: string; pull_request: number | null }>(
      "update run set status = 'finished', finished_at = $8, pass = $2, open_count = $3, closed_count = $4, gap_count = $5, requests = $6, result = $7 where id = $1 and status = 'running' and kind = 'check' returning branch, pull_request",
      [run, r.pass, open, r.closed, r.gaps.length, r.requests, JSON.stringify(kept), at],
    );
    if (!saved) return { stored: false }; // sent twice, stored once
    await q(
      "update run set result = null where project_id = $1 and started_at < now() - interval '90 days' and result is not null",
      [project],
    );
    const [p] = await q<{ default_branch: string }>("select default_branch from project where id = $1", [project]);
    if (saved.pull_request !== null || saved.branch !== p.default_branch) return { stored: true };
    // the default branch is what is really running, so only it moves the history
    const rows = JSON.stringify([
      ...new Map(
        r.findings.map((f) => [
          factId(f),
          {
            fact: factId(f),
            id: f.id,
            viewer: f.viewer,
            whose: f.whose,
            can: f.can,
            what: f.what,
            place: f.where,
            state: f.state,
            outsider: f.outsider,
            note: f.note ?? null,
            by: f.check,
          },
        ]),
      ).values(),
    ]);
    await q(
      "update access_line a set valid_until = $3 where project_id = $1 and valid_until is null and not exists (select 1 from jsonb_to_recordset($2) x(fact text, note jsonb) where x.fact = a.fact and x.note is not distinct from a.note)",
      [project, rows, at],
    );
    await q(
      `insert into access_line (org_id, project_id, fact, viewer, whose, can, what, place, outsider, note, valid_from) select $1::uuid, $2::uuid, x.fact, x.viewer, x.whose, x.can, x.what, x.place, x.outsider, x.note, $4::timestamptz
      from jsonb_to_recordset($3) x(fact text, viewer text, whose text, can text, what text, place text, outsider boolean, note jsonb) where not exists (select 1 from access_line a where a.project_id = $2 and a.fact = x.fact and a.valid_until is null)`,
      [org, project, rows, at],
    );
    await q(
      `insert into opening (org_id, project_id, fact, finding_id, viewer, whose, can, what, place, found_by, state, first_run, last_run, first_seen, last_seen) select $1::uuid, $2::uuid, x.fact, x.id, x.viewer, x.whose, x.can, x.what, x.place, x.by, x.state, $4::uuid, $4::uuid, $5::timestamptz, $5::timestamptz
      from jsonb_to_recordset($3) x(fact text, id text, viewer text, whose text, can text, what text, place text, by text, state text, outsider boolean) where x.whose = 'other company' or x.outsider
      on conflict (project_id, fact) do update set state = excluded.state, last_run = excluded.last_run, last_seen = excluded.last_seen, closed_at = null`,
      [org, project, rows, run, at],
    );
    await q(
      "update opening set state = 'closed', closed_at = $3 where project_id = $1 and closed_at is null and last_run is distinct from $2",
      [project, run, at],
    );
    return { stored: true };
  });
}
