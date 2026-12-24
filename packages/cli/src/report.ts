import { appendFileSync } from "node:fs";
import { factId, type Judged, type LockLine, routeId, sentence, type Verdict } from "@crossbleed/core";
import type { Saved } from "./commands.ts";

const html = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Names from the app under test may be hostile: no mentions, no markup, no way out of the code span. */
const md = (s: unknown) =>
  `\`${String(s ?? "")
    .replace(/[`\r\n]/g, " ")
    .replace(/@/g, "@\u200b")
    .slice(0, 300)}\``;
const plainMd = (s: string) =>
  s
    .split("`")
    .map((p, i) => (i % 2 ? md(p) : p.replace(/[<>&[\]*_@]/g, (c) => `&#${c.charCodeAt(0)};`)))
    .join("");

/** Until the npm name is ours, telling people to run `npx crossbleed` could run somebody else's code. */
const NPX = "npx https://crossbleed.vercel.app/crossbleed.tgz";

export const summaryLine = (s: Saved) =>
  `${s.verdict.blocking.length} open, ${s.result.closed} proven closed, ${s.result.gaps.length} not tested`;

export function terminal(s: Saved, colour: boolean): string {
  const c = (code: number, t: string) => (colour ? `\u001b[${code}m${t}\u001b[0m` : t);
  const v = s.verdict;
  const out: string[] = [""];
  for (const f of v.blocking) {
    out.push(
      `${c(35, "open")}  ${c(1, f.id)}  ${sentence(f)}${f.state === "expired" ? " (its approval has expired)" : ""}`,
    );
    if (f.evidence)
      out.push(
        `      ${f.evidence.request.method} ${f.evidence.request.path} as ${f.evidence.viewer} replied ${f.evidence.status}`,
        `      ${f.evidence.proof}`,
      );
    if (f.evidence?.sql) out.push(`      query: ${f.evidence.sql.slice(0, 220)}`);
    out.push(`      repeat it: crossbleed replay ${f.id}`);
  }
  for (const l of v.lost)
    out.push(`${c(33, "lost")}  ${l.viewer} can no longer ${l.can} their own ${l.what} through ${l.where}`);
  for (const n of s.result.nearMisses.slice(0, 5))
    out.push(
      `${c(33, "near")}  ${n.where} was handed rows of companies ${n.companies.join(", ")} and hid them`,
      `      query: ${n.sql.slice(0, 220)}`,
    );
  const gaps = s.result.gaps;
  for (const g of gaps.slice(0, 8)) out.push(`${c(2, "gap ")}  ${g.where} as ${g.viewer}: ${g.reason}`);
  if (gaps.length > 8) out.push(`      and ${gaps.length - 8} more in the report`);
  if (v.added.length)
    out.push(
      `${v.added.length} new facts about people's own data. Run \`crossbleed update\` to add them to the lock file.`,
    );
  out.push(
    "",
    `${v.pass ? c(32, "Closed.") : c(35, "Open.")} ${summaryLine(s)}. ${s.result.requests} requests in ${(Object.values(s.result.ms).reduce((a, b) => a + b, 0) / 1000).toFixed(1)} s.`,
  );
  if (s.result.rush.requests) {
    const { requests, leaked } = s.result.rush;
    out.push(
      leaked
        ? `Under load, ${leaked} of ${requests} replies held someone else's data.`
        : `Under load, 0 of ${requests} replies leaked. That is 95% confidence the real rate here is below 1 in ${Math.floor(1 / (1 - 0.05 ** (1 / requests)))}.`,
    );
  }
  return out.join("\n");
}

export const COMMENT_MARK = "<!-- crossbleed -->";
export function markdown(s: Saved, more: { touched?: string[]; approvedHere?: LockLine[] } = {}): string {
  const v = s.verdict;
  const n = v.blocking.length;
  const out = [
    COMMENT_MARK,
    n
      ? `### Crossbleed: this change opens ${n} ${n === 1 ? "path" : "paths"} between customers`
      : "### Crossbleed: no new path between customers",
  ];
  if (more.touched?.length)
    out.push(
      `**This pull request also changes the check itself:** ${more.touched.map(md).join(", ")}. The rules from the base branch were used.`,
    );
  if (more.approvedHere?.length)
    out.push(
      `**Approved in this pull request, please review:**\n${more.approvedHere.map((l) => `- ${plainMd(sentence(l))} Reason: ${md(l.note?.reason)}`).join("\n")}`,
    );
  for (const f of v.blocking.slice(0, 10)) {
    out.push(`**${f.id}** ${plainMd(sentence(f))}`);
    const e = f.evidence;
    if (e)
      out.push(
        [
          `- Request: ${md(`${e.request.method} ${e.request.path}`)}, replied ${e.status}`,
          `- Proof: ${md(e.proof)}`,
          e.sql ? `- Query: ${md(e.sql)}` : "",
          `- Repeat it: \`${NPX} replay ${f.id}\``,
        ]
          .filter(Boolean)
          .join("\n"),
      );
  }
  if (n > 10) out.push(`And ${n - 10} more in the run's report.`);
  if (v.lost.length)
    out.push(
      `**Owners lost access:**\n${v.lost
        .slice(0, 10)
        .map((l) => `- ${md(l.viewer)} can no longer ${l.can} their own ${md(l.what)} through ${md(l.where)}`)
        .join("\n")}`,
    );
  if (s.result.nearMisses.length)
    out.push(`${s.result.nearMisses.length} near misses: pages that were handed other customers' rows and hid them.`);
  out.push(`${s.result.closed} paths proven closed, ${s.result.gaps.length} not tested.`);
  if (n)
    out.push(`If this access is meant to exist, run \`${NPX} approve <id> "reason"\` and commit \`crossbleed.lock\`.`);
  return out.join("\n\n");
}

export function toGitHub(s: Saved, text: string) {
  const esc = (t: string) => t.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  for (const f of s.verdict.blocking.slice(0, 10))
    console.log(`::error title=Crossbleed ${f.id}::${esc(sentence(f).replaceAll("`", ""))}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

/** One comment per pull request, updated in place. Pull requests from forks have no permission to comment, which is fine. */
export async function comment(text: string): Promise<string> {
  const {
    GITHUB_TOKEN: token,
    GITHUB_REPOSITORY: repo,
    GITHUB_API_URL: api = "https://api.github.com",
    CROSSBLEED_PR: pr,
  } = process.env;
  if (!token || !repo || !/^\d+$/.test(pr ?? "")) return "no pull request to comment on";
  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${api}/repos/${repo}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
      },
    });
  const list = await call(`/issues/${pr}/comments?per_page=100`);
  if (!list.ok) return `could not read comments (${list.status})`;
  const old = ((await list.json()) as { id: number; body: string; user?: { type?: string } }[]).find(
    (c) => c.body.startsWith(COMMENT_MARK) && c.user?.type === "Bot",
  );
  const r = await call(old ? `/issues/comments/${old.id}` : `/issues/${pr}/comments`, {
    method: old ? "PATCH" : "POST",
    body: JSON.stringify({ body: text.slice(0, 60_000) }),
  });
  return r.ok ? "comment posted" : `could not comment (${r.status}); the result is in the job summary`;
}

/** The whole result in one file that opens without a network connection. */
export function page(s: Saved): string {
  const v: Verdict = s.verdict;
  const row = (f: Judged) =>
    `<details${f.state === "new" || f.state === "expired" ? " open" : ""}><summary><code>${html(f.id)}</code> ${html(sentence(f).replaceAll("`", ""))} <em>${f.state}</em></summary>${f.evidence ? `<dl><dt>request</dt><dd><code>${html(f.evidence.request.method)} ${html(f.evidence.request.path)}</code> as ${html(f.evidence.viewer)}, replied ${f.evidence.status}</dd><dt>proof</dt><dd>${html(f.evidence.proof)}</dd>${f.evidence.before !== undefined ? `<dt>before, after</dt><dd><code>${html(f.evidence.before)}</code> → <code>${html(f.evidence.after)}</code></dd>` : ""}${f.evidence.sql ? `<dt>query</dt><dd><code>${html(f.evidence.sql)}</code></dd>` : ""}</dl>` : ""}${f.note ? `<p>${html(f.note.kind)}: ${html(f.note.reason)} ${html(f.note.by ?? "")} ${html(f.note.until ? `until ${f.note.until}` : "")}</p>` : ""}</details>`;
  const others = v.all.filter((f) => f.whose === "other company" || f.outsider);
  const map = [...new Set(s.result.findings.map((f) => f.where))].map((w) => {
    const here = s.result.findings.filter((f) => f.where === w);
    return `<tr><th><code>${html(w)}</code></th><td>${html([...new Set(here.filter((f) => f.whose === "own company").map((f) => `${f.viewer} ${f.can} ${f.what}`))].join(", "))}</td><td class="open">${html([...new Set(here.filter((f) => f.whose === "other company").map((f) => `${f.viewer} ${f.can} ${f.what}`))].join(", "))}</td></tr>`;
  });
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Crossbleed report</title>
<style>:root{--page:#e4eaea;--panel:#f4f7f7;--text:#14191f;--quiet:#4a5963;--bad:#b8005c;--ok:#00705a;--line:#b9c6c9;color-scheme:light dark}@media(prefers-color-scheme:dark){:root{--page:#08070f;--panel:#14121f;--text:#ecebf5;--quiet:#a7a3c2;--bad:#ff3d94;--ok:#1fe0b3;--line:#35304f}}body{margin:0;background:var(--page);color:var(--text);font:16px/1.6 system-ui,sans-serif}main{max-width:70rem;margin:auto;padding:2.5rem 20px 5rem;display:grid;gap:1.6rem}h1{font-size:clamp(1.8rem,4vw,3rem);line-height:1.1;margin:0;text-wrap:balance}h2{margin:1.4rem 0 0;font-size:1.3rem}code{font-size:.9em;overflow-wrap:anywhere}details{border-bottom:1px solid var(--line);padding:.6rem 0}summary{cursor:pointer}summary em{color:var(--quiet)}dl{display:grid;grid-template-columns:8rem minmax(0,1fr);gap:.3rem 1rem;margin:.6rem 0}dt{color:var(--quiet)}dd{margin:0}.open{color:var(--bad)}.ok{color:var(--ok)}.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:.6rem 1rem .6rem 0;border-bottom:1px solid var(--line)}p{margin:0}</style>
<main><h1 class="${v.pass ? "ok" : "open"}">${v.pass ? "No new path between customers" : `${v.blocking.length} open ${v.blocking.length === 1 ? "path" : "paths"} between customers`}</h1><p>${html(summaryLine(s))}. ${s.result.requests} requests. Made ${html(s.at)}${s.commit ? ` from commit <code>${html(s.commit.slice(0, 12))}</code>` : ""}.</p>
<h2>Paths between customers</h2>${
    others.length
      ? others
          .sort((a, b) => Number(b.state === "new") - Number(a.state === "new"))
          .map(row)
          .join("")
      : "<p>None found.</p>"
  }
${v.lost.length ? `<h2>Owners who lost access</h2>${v.lost.map((l) => `<p>${html(l.viewer)} can no longer ${html(l.can)} ${html(l.what)} through <code>${html(l.where)}</code></p>`).join("")}` : ""}
<h2>Near misses</h2>${s.result.nearMisses.length ? s.result.nearMisses.map((n) => `<details><summary><code>${html(n.where)}</code> was handed rows of companies ${html(n.companies.join(", "))}</summary><p><code>${html(n.sql)}</code></p></details>`).join("") : "<p>None.</p>"}
<h2>Not tested</h2>${s.result.gaps.length ? s.result.gaps.map((g) => `<p><code>${html(g.where)}</code> as ${html(g.viewer)}: ${html(g.reason)}${g.reply ? `<br><small>the app answered <code>${html(g.reply)}</code></small>` : ""}</p>`).join("") : "<p>Everything in the API description was tested.</p>"}
<h2>Who can reach what</h2><div class="scroll"><table><thead><tr><th>Page</th><th>Own company</th><th>Other companies</th></tr></thead><tbody>${map.join("")}</tbody></table></div></main></html>`;
}

/** A regression test for the team's own suite. */
export function regression(f: Judged, kind: "vitest" | "pytest"): string {
  const e = f.evidence!;
  const status = f.can === "read" || f.can === "infer";
  if (kind === "pytest")
    return `# Written by \`crossbleed test ${f.id}\`.
# ${sentence(f).replaceAll("`", "")}
import os, requests

BASE = os.environ.get("APP_URL", "http://localhost:3000")


def test_${f.id}_stays_closed(sign_in):  # sign_in(company, role) must return a requests session
    stranger = sign_in(company=${e.viewerCompany}, role=${JSON.stringify(f.viewer)})
    reply = stranger.request(${JSON.stringify(e.request.method)}, BASE + ${JSON.stringify(e.request.path)}${
      e.request.body
        ? `, json=${JSON.stringify(e.request.body)
            .replace(/\btrue\b/g, "True")
            .replace(/\bfalse\b/g, "False")
            .replace(/\bnull\b/g, "None")}`
        : ""
    })
    assert reply.status_code in (401, 403, 404)
`;
  return `// Written by \`crossbleed test ${f.id}\`.
// ${sentence(f).replaceAll("`", "")}
import { expect, test } from "vitest";
import { signIn } from "./sign-in"; // signIn(company, role) must return request headers

const BASE = process.env.APP_URL ?? "http://localhost:3000";

test(${JSON.stringify(`${f.id} stays closed: ${routeId({ method: e.request.method, path: f.where.split(" ")[1] })}`)}, async () => {
  const headers = await signIn(${e.viewerCompany}, ${JSON.stringify(f.viewer)});
  const reply = await fetch(BASE + ${JSON.stringify(e.request.path)}, { method: ${JSON.stringify(e.request.method)}, headers: { ...headers, "content-type": "application/json" }${e.request.body ? `, body: ${JSON.stringify(JSON.stringify(e.request.body))}` : ""} });
  expect([401, 403, 404]).toContain(reply.status);${status ? "" : "\n  // also check in your database that the row did not change: the status alone does not prove it"}
});
`;
}
export const sameFact = (a: Judged, id: string) => a.id === id || factId(a) === id;
