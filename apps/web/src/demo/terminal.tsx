"use client";
import { sentence } from "@crossbleed/core";
import { BUGS } from "@crossbleed/sample";
import { useEffect, useRef, useState } from "react";
import { useBench } from "@/bench/use-bench";

const HELP = `crossbleed run                     check the app as it is now
crossbleed replay <id>             repeat one finding
crossbleed approve <id> "reason"   accept it, with your reason in the lock file
crossbleed adopt                   accept everything open today, with an end date
crossbleed strength                switch off safety rules and see what is noticed
crossbleed lock                    show the lock file
break <name>                       apply a bug: ${BUGS.map((x) => x.id).join(", ")}
fix                                go back to the correct app
clear                              empty this screen`;

export function Terminal() {
  const b = useBench();
  const [log, setLog] = useState<{ kind: "in" | "out"; text: string }[]>([
    { kind: "out", text: "Type help to see the commands. They run the same engine as the other tabs." },
  ]);
  const [line, setLine] = useState("");
  const past = useRef<string[]>([]);
  const back = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls whenever a line is added
  useEffect(() => {
    end.current?.parentElement?.scrollTo({ top: 1e9 });
  }, [log]);

  const run = async (raw: string): Promise<string> => {
    const words = raw.match(/"[^"]*"|\S+/g)?.map((w) => w.replace(/^"|"$/g, "")) ?? [];
    if (words[0] === "npx") words.shift();
    const [cmd, sub, arg, why] = words;
    const open = b.report?.verdict.blocking ?? [];
    if (!cmd) return "";
    if (cmd === "help" || (cmd === "crossbleed" && (!sub || sub === "help" || sub === "--help"))) return HELP;
    if (cmd === "break") {
      const bug = BUGS.find((x) => x.id === sub);
      if (!bug) return `There is no bug called ${sub ?? "(nothing)"}. Try: ${BUGS.map((x) => x.id).join(", ")}`;
      b.pickBug(bug.id);
      return `${bug.title}. Changed ${bug.route}. Now run: crossbleed run`;
    }
    if (cmd === "fix") {
      b.pickBug(null);
      return "Back to the correct app.";
    }
    if (cmd !== "crossbleed") return `${cmd}: command not found. Type help to see what works here.`;
    if (sub === "run") {
      const r = await b.check();
      if (!r) return "The check stopped. See the message above the tabs.";
      const v = r.verdict;
      return `${v.blocking.map((f) => `open  ${f.id}  ${sentence(f).replaceAll("`", "")}`).join("\n")}${v.blocking.length ? "\n" : ""}${v.lost.map((l) => `lost  ${l.viewer} can no longer ${l.can} ${l.what} through ${l.where}`).join("\n")}${v.lost.length ? "\n" : ""}${v.blocking.length} open, ${r.result.closed} proven closed, ${r.result.gaps.filter((g) => g.blocked).length} not tested, ${r.result.requests} requests\nexit code ${v.pass ? 0 : 1}`;
    }
    if (sub === "lock") return b.lock.trimEnd();
    if (sub === "strength") {
      const rows = await b.runStrength();
      return `${rows.map((r) => `${r.noticed ? "noticed" : "MISSED "}  ${r.route}  ${r.rule}`).join("\n")}\n${rows.filter((r) => r.noticed).length} of ${rows.length} removed rules noticed`;
    }
    if (sub === "adopt") {
      if (!open.length) return "Nothing is open, so there is nothing to accept.";
      const until = b.adopt(open);
      return `Accepted ${open.length} openings until ${until}. After that they fail the check again.`;
    }
    if (sub === "replay" || sub === "approve") {
      const f = open.filter((x) => x.id === arg);
      if (!f.length)
        return `No open finding is called ${arg ?? "(nothing)"}. Run crossbleed run first and copy an id from the list.`;
      if (sub === "approve") {
        if (!why) return `Say why, for example: crossbleed approve ${arg} "partners share receipts"`;
        b.approve(f, why);
        return `Approved ${arg}. The line and your reason are in crossbleed.lock.`;
      }
      const r = await b.ask("replay", { changes: b.changes, finding: f[0] });
      return r.still
        ? `${arg} is still open.`
        : r.ownerOk
          ? `${arg} is closed, and the owner still gets in.`
          : `${arg} is closed, but the owner is locked out as well.`;
    }
    return `crossbleed has no command called ${sub}. Type help to see the list.`;
  };
  const submit = async () => {
    const text = line.trim();
    if (!text || busy) return;
    past.current.push(text);
    back.current = 0;
    setLine("");
    if (text === "clear") return setLog([]);
    setLog((l) => [...l, { kind: "in", text }]);
    setBusy(true);
    const out = await run(text).catch((e: Error) => e.message);
    setLog((l) => [...l, { kind: "out", text: out }]);
    setBusy(false);
  };
  return (
    <div className="station">
      <div className="term uv">
        <div className="lines" role="log">
          {log.map((l, i) => (
            <pre key={`${i}${l.text.slice(0, 12)}`} className={l.kind}>
              {l.kind === "in" ? `$ ${l.text}` : l.text}
            </pre>
          ))}
          {busy ? <pre className="out">{b.busy || "Working"}</pre> : null}
          <div ref={end} />
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label htmlFor="cmd">
            $<span className="sr"> Command</span>
          </label>
          <input
            id="cmd"
            value={line}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="crossbleed run"
            onChange={(e) => setLine(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                back.current = Math.min(
                  past.current.length,
                  Math.max(0, back.current + (e.key === "ArrowUp" ? 1 : -1)),
                );
                setLine(back.current ? past.current[past.current.length - back.current] : "");
              }
            }}
          />
          <button type="submit" className="btn small" disabled={busy}>
            Run
          </button>
        </form>
      </div>
    </div>
  );
}
