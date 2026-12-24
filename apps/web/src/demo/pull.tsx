"use client";
import { HANDLERS } from "@crossbleed/sample";
import { useState } from "react";
import { useBench } from "@/bench/use-bench";
import { Scroll } from "@/ui/scroll";
import { Valve } from "@/ui/valve";

/** Longest common lines, enough for a short handler. */
function lineDiff(a: string[], b: string[]) {
  const d = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      d[i][j] = a[i] === b[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const out: [string, string][] = [];
  let i = 0,
    j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push([" ", a[i]]);
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || d[i][j + 1] > d[i + 1][j])) out.push(["+", b[j++]]);
    else out.push(["-", a[i++]]);
  }
  return out;
}
const Diff = ({ lines }: { lines: [string, string][] }) => (
  <Scroll as="pre" className="diff" label="Code">
    {lines.map(([s, l], i) => (
      <span key={`${i}${l}`} className={s === "+" ? "add" : s === "-" ? "del" : ""}>
        {s} {l}
        {"\n"}
      </span>
    ))}
  </Scroll>
);

export function Pull() {
  const b = useBench();
  const [reason, setReason] = useState("");
  const [merged, setMerged] = useState(false);
  const v = b.report?.verdict;
  const changed = Object.keys(b.changes);
  const base = b.baseLock.split("\n");
  const lockLines = lineDiff(base, b.lock.split("\n")).filter(([s]) => s !== " ");
  if (!changed.length)
    return (
      <div className="station">
        <p>There is no pull request yet. Change the app first, then come back.</p>
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => {
              b.pickBug("receipt");
            }}
          >
            Use “Receipt page forgets the shop”
          </button>
        </div>
      </div>
    );
  const status = b.busy ? "running" : !v || b.stale ? "waiting" : v.pass ? "passed" : "failed";
  return (
    <div className="station pr">
      <p className="quiet">An imitation of a GitHub pull request. The check behind it is the real one.</p>
      <h3>Update {changed.join(", ")}</h3>
      {changed.map((r) => (
        <Diff key={r} lines={lineDiff(HANDLERS[r].split("\n"), b.changes[r].split("\n"))} />
      ))}
      {lockLines.length ? (
        <>
          <p>
            <strong>crossbleed.lock</strong> changes in this pull request:
          </p>
          <Diff lines={lockLines} />
        </>
      ) : null}
      <div className={`gate ${status}`}>
        <Valve open={status === "failed"} size={34} />
        <div>
          <strong>
            {
              {
                running: "Crossbleed is checking",
                waiting: "Crossbleed has not run on this code",
                passed: "Crossbleed passed",
                failed: `Crossbleed: this change opens ${v?.blocking.length} ${v?.blocking.length === 1 ? "path" : "paths"} between shops`,
              }[status]
            }
          </strong>
          <p>
            {b.busy ||
              (status === "failed"
                ? "Merging is blocked until the code is fixed or somebody approves these lines."
                : status === "passed" && v?.all.some((f) => f.state === "approved")
                  ? "Approved on purpose, with a reason and a name in the lock file."
                  : status === "passed"
                    ? "No new access between shops."
                    : "")}
          </p>
        </div>
      </div>
      <div className="row">
        <button
          type="button"
          className="btn ghost"
          disabled={Boolean(b.busy)}
          onClick={() => {
            setMerged(false);
            b.check();
          }}
        >
          Run the check
        </button>
        <button type="button" className="btn" disabled={status !== "passed"} onClick={() => setMerged(true)}>
          Merge
        </button>
        {merged && status === "passed" ? <span role="status">Merged, in this demo only.</span> : null}
      </div>
      {status === "failed" ? (
        <form
          className="approve"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) b.approve(v!.blocking, reason.trim());
          }}
        >
          <label htmlFor="reason">If this access is meant to be there, say why</label>
          <div className="row">
            <input
              id="reason"
              value={reason}
              maxLength={120}
              placeholder="Partners share receipts"
              onChange={(e) => setReason(e.target.value)}
            />
            <button type="submit" className="btn ghost" disabled={!reason.trim()}>
              Approve these lines
            </button>
          </div>
          <p className="quiet">
            In a real repo this writes the lines to <code>crossbleed.lock</code>, and GitHub can demand a second
            person’s review.
          </p>
        </form>
      ) : null}
      {b.lock !== b.baseLock ? (
        <button type="button" className="link" onClick={b.resetLock}>
          Take the approval back
        </button>
      ) : null}
    </div>
  );
}
