"use client";
import { type Finding, judge, type LockLine, readLock, writeLock } from "@crossbleed/core";
import { BUGS, HANDLERS } from "@crossbleed/sample";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bench } from "./client";
import type { Changes, CheckReport, StrengthRow } from "./protocol";

export type Station = "look" | "code" | "fix" | "rush" | "pull" | "ai" | "strength" | "map" | "evidence" | "terminal";
/** Who is looking, and at which page. */
export interface Seat {
  shop: number;
  role: string;
  page: number;
  target: number;
}
type Phase = "idle" | "loading" | "ready" | "failed" | "recorded";

function useBenchState() {
  const bench = useRef<Bench | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [loaded, setLoaded] = useState(0);
  const [problem, setProblem] = useState("");
  const [version, setVersion] = useState("");
  const [baseLock, setBaseLock] = useState("");
  const [lock, setLock] = useState("");
  const [changes, setAllChanges] = useState<Changes>({});
  const [report, setReport] = useState<CheckReport | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState("");
  const [strength, setStrength] = useState<StrengthRow[] | null>(null);
  const [station, setStation] = useState<Station>("look");
  const [seat, setSeat] = useState<Seat>({ shop: 1, role: "staff", page: 0, target: 1 });
  const [tour, setTour] = useState(0);

  useEffect(() => () => bench.current?.stop(), []);

  const start = useCallback(async () => {
    setPhase("loading");
    setProblem("");
    try {
      const b = (bench.current ??= new Bench());
      b.onProgress = (p) => setBusy(p.detail);
      const opened = await b.start((done, total) => setLoaded(done / total));
      setLoaded(1);
      setVersion(opened.version);
      setBaseLock(opened.lockText);
      setLock(opened.lockText);
      setBusy("");
      setPhase("ready");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      setPhase("failed");
    }
  }, []);

  /** For a browser that cannot run the database: real results, made earlier on another computer. */
  const watch = useCallback(async (id: string) => {
    try {
      const all = (await fetch("/recorded.json").then((r) => r.json())) as Record<string, CheckReport>;
      setReport(all[id]);
      setStale(false);
      setProblem("");
      setPhase("recorded");
    } catch {
      setProblem("The recorded run could not be loaded. Check your connection and try again.");
    }
  }, []);

  const ask = useCallback<Bench["ask"]>((name, arg, limit) => {
    if (!bench.current) return Promise.reject(new Error("Start the demo first.")) as never;
    return bench.current.ask(name, arg, limit);
  }, []);

  const setChange = useCallback((route: string, code: string | null) => {
    setAllChanges((c) => {
      const next = { ...c };
      if (code === null || code === HANDLERS[route]) delete next[route];
      else next[route] = code;
      return next;
    });
    setStale(true);
    setStrength(null);
  }, []);
  /** Applies one of the prepared changes on top of the correct app. */
  const pickBug = useCallback((id: string | null) => {
    const bug = BUGS.find((b) => b.id === id);
    setAllChanges(bug ? { [bug.route]: bug.code } : {});
    setStale(true);
    setStrength(null);
  }, []);

  const check = useCallback(
    async (use = changes, lines = lock) => {
      setBusy("Starting the check");
      setProblem("");
      try {
        const r = await ask("check", { changes: use, lock: lines });
        setReport(r);
        setStale(false);
        return r;
      } catch (e) {
        setProblem(e instanceof Error ? e.message : String(e));
        return null;
      } finally {
        setBusy("");
      }
    },
    [ask, changes, lock],
  );

  const runStrength = useCallback(async () => {
    setBusy("Reading the app's queries");
    try {
      const rows = await ask("strength", { changes }, 90_000);
      setStrength(rows);
      return rows;
    } finally {
      setBusy("");
    }
  }, [ask, changes]);

  const rejudge = useCallback(
    (text: string) => {
      setLock(text);
      setReport((r) => (r ? { ...r, verdict: judge(r.result, readLock(baseLock), readLock(text)) } : r));
    },
    [baseLock],
  );
  const note = useCallback(
    (picked: Finding[], n: NonNullable<LockLine["note"]>) => {
      const lines: LockLine[] = [
        ...readLock(lock),
        ...picked.map((f) => ({ viewer: f.viewer, whose: f.whose, can: f.can, what: f.what, where: f.where, note: n })),
      ];
      rejudge(writeLock(lines));
    },
    [lock, rejudge],
  );
  const approve = useCallback(
    (picked: Finding[], reason: string) =>
      note(picked, { kind: "approved", reason, by: "you", date: new Date().toISOString().slice(0, 10) }),
    [note],
  );
  const adopt = useCallback(
    (picked: Finding[]) => {
      const until = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
      note(picked, { kind: "known", until, reason: "accepted when Crossbleed was added" });
      return until;
    },
    [note],
  );
  const resetLock = useCallback(() => rejudge(baseLock), [rejudge, baseLock]);

  const leaks = useMemo(() => {
    const out: Record<number, number> = {};
    if (!stale)
      for (const f of report?.verdict.blocking ?? [])
        if (f.evidence?.viewerCompany) out[f.evidence.viewerCompany] ??= f.evidence.victimCompany;
    return out;
  }, [report, stale]);

  return {
    phase,
    loaded,
    problem,
    version,
    baseLock,
    lock,
    changes,
    report,
    stale,
    busy,
    strength,
    station,
    leaks,
    seat,
    setSeat,
    tour,
    setTour,
    start,
    watch,
    ask,
    setChange,
    pickBug,
    check,
    runStrength,
    approve,
    adopt,
    resetLock,
    setStation,
    setProblem,
  };
}
export type BenchState = ReturnType<typeof useBenchState>;
const Context = createContext<BenchState | null>(null);
export function BenchProvider({ children }: { children: React.ReactNode }) {
  return <Context value={useBenchState()}>{children}</Context>;
}
export function useBench() {
  const v = use(Context);
  if (!v) throw new Error("useBench needs a BenchProvider");
  return v;
}
