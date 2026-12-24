"use client";
import { BUGS } from "@crossbleed/sample";
import { useEffect, useRef, useState } from "react";
import { BenchProvider, type BenchState, type Station, useBench } from "@/bench/use-bench";
import { SHOPS } from "@/lib/shops";
import type { Rack } from "@/rack/rack";
import { ShopShape } from "@/ui/shape";
import { useLamp } from "@/ui/theme";
import { Ai } from "./ai";
import { Code } from "./code";
import { Evidence } from "./evidence";
import { Findings } from "./findings";
import { Fix } from "./fix";
import { Look } from "./look";
import { MapStation } from "./map";
import { Pull } from "./pull";
import { Rush } from "./rush";
import { Strength } from "./strength";
import { Terminal } from "./terminal";

const STATIONS: { id: Station; label: string; View: () => React.ReactNode }[] = [
  { id: "look", label: "Look around", View: Look },
  { id: "code", label: "Break it", View: Code },
  { id: "fix", label: "Fix it", View: Fix },
  { id: "rush", label: "Rush hour", View: Rush },
  { id: "pull", label: "Pull request", View: Pull },
  { id: "ai", label: "AI answers", View: Ai },
  { id: "strength", label: "Test the checker", View: Strength },
  { id: "map", label: "Access map", View: MapStation },
  { id: "evidence", label: "Evidence", View: Evidence },
  { id: "terminal", label: "Terminal", View: Terminal },
];

function RackBand() {
  const b = useBench();
  const canvas = useRef<HTMLCanvasElement>(null);
  const rack = useRef<Rack | null>(null);
  const lit = useLamp();
  const state = useRef({ fill: 0, lit: false, leaks: {} as Record<number, number> });
  const shown = Object.keys(b.leaks).length > 0;
  state.current = {
    fill: b.phase === "ready" ? 1 : b.phase === "loading" ? 0.1 + b.loaded * 0.2 : 0.001,
    lit: shown,
    leaks: b.leaks,
  };
  useEffect(() => {
    let gone = false;
    const box = canvas.current!;
    const move = (e: PointerEvent) => {
      const r = box.getBoundingClientRect();
      const inside = e.clientY < r.bottom && e.clientY > r.top;
      rack.current?.point(inside ? { x: e.clientX - r.left, y: e.clientY - r.top } : null);
    };
    const seen = new IntersectionObserver(([e]) => rack.current?.pause(!e.isIntersecting));
    (async () => {
      const { canDraw3d, createRack } = await import("@/rack/rack");
      if (!canDraw3d()) return void box.parentElement!.classList.add("still");
      if (gone) return;
      const made = await createRack({
        canvas: box,
        monoFont: "monospace",
        onLamp: () => {},
        onTooSlow: () => {
          box.classList.remove("ready");
          box.parentElement!.classList.add("still");
          rack.current?.pause(true);
          seen.disconnect();
        },
      });
      if (gone) return made.dispose();
      rack.current = made;
      made.setCalm(matchMedia("(prefers-reduced-motion: reduce)").matches);
      made.setUv(document.documentElement.dataset.theme === "uv");
      made.setLab(state.current);
      box.classList.add("ready");
      seen.observe(box);
      document.documentElement.dataset.rack = "ready";
    })().catch(() => {});
    addEventListener("pointermove", move, { passive: true });
    return () => {
      gone = true;
      removeEventListener("pointermove", move);
      seen.disconnect();
      rack.current?.dispose();
      rack.current = null;
    };
  }, []);
  useEffect(() => rack.current?.setLab(state.current));
  useEffect(() => rack.current?.setUv(lit), [lit]);
  const pairs = Object.entries(b.leaks);
  return (
    <div className="band3d">
      <canvas ref={canvas} aria-hidden="true" />
      <ul className="names">
        {SHOPS.map((s) => (
          <li key={s.id}>
            <ShopShape id={s.id} />
            {s.short}
          </li>
        ))}
      </ul>
      <p className={`status ${pairs.length ? "uv" : ""}`} role="status">
        {b.busy
          ? b.busy
          : b.stale
            ? "The app has changed. Nobody has checked it yet."
            : pairs.length
              ? pairs
                  .map(([to, from]) => `${SHOPS[from - 1].short}’s data reaches ${SHOPS[Number(to) - 1].short}`)
                  .join(". ")
              : b.report
                ? "Every valve is shut."
                : b.phase === "ready"
                  ? "Five shops, one database. Move your pointer over the glass."
                  : "Five shops share one database."}
      </p>
    </div>
  );
}

const TOUR: { text: string; button: string; act: (b: BenchState) => void }[] = [
  {
    text: "You work at Marigold, one of five shops. Move your pointer over the sheet: everything on it glows in Marigold’s blue.",
    button: "Now break the app",
    act: (b) => {
      b.pickBug("receipt");
      b.setSeat({ shop: 1, role: "staff", page: 1, target: 2 });
      b.setStation("look");
    },
  },
  {
    text: "One condition is gone from the receipt page. This is Juniper’s receipt, opened by Marigold. It looks normal until the lamp is on it.",
    button: "Let Crossbleed check it",
    act: (b) => {
      b.setStation("code");
      const c = bugChange("receipt");
      b.check(c);
    },
  },
  {
    text: "Every opening is named, with the request and the query behind it. Next, a leak that shows no copied value at all.",
    button: "Leak only a total",
    act: (b) => {
      b.pickBug("total");
      b.check(bugChange("total"));
    },
  },
  {
    text: "The summary shows one number. It moves when other shops change, so it was counting them.",
    button: "Try a bad fix",
    act: (b) => {
      b.pickBug("lockout");
      b.check(bugChange("lockout"));
    },
  },
  {
    text: "The leak is closed, but owners cannot open their own receipts any more. A fix has to pass both ways.",
    button: "Open a pull request",
    act: (b) => {
      b.pickBug("forbidden");
      b.check(bugChange("forbidden"));
      b.setStation("pull");
    },
  },
  {
    text: "This change answers 403 and saves the edit anyway. The merge is blocked. That is the whole tour: the other tabs are yours to try.",
    button: "End the tour",
    act: () => {},
  },
];
const bugChange = (id: string) => {
  const x = BUGS.find((q) => q.id === id)!;
  return { [x.route]: x.code };
};
function Tour() {
  const b = useBench();
  const step = TOUR[b.tour];
  if (!step)
    return (
      <button
        type="button"
        className="link"
        onClick={() => {
          b.pickBug(null);
          b.setSeat({ shop: 1, role: "staff", page: 0, target: 1 });
          b.setStation("look");
          b.setTour(0);
        }}
      >
        Start the tour again
      </button>
    );
  return (
    <div className="tour">
      <p aria-live="polite">{step.text}</p>
      <div className="row">
        <button
          type="button"
          className="btn small"
          disabled={Boolean(b.busy)}
          onClick={() => {
            step.act(b);
            b.setTour(b.tour + 1);
          }}
        >
          {step.button}
        </button>
        {b.tour < TOUR.length - 1 ? (
          <button type="button" className="link" onClick={() => b.setTour(99)}>
            Skip the tour
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Recorded() {
  const b = useBench();
  const [bug, setBug] = useState("receipt");
  const picked = BUGS.find((x) => x.id === bug)!;
  return (
    <div className="station">
      <h1>A recorded run</h1>
      <p className="lede">
        This browser could not run the live demo. These are real results from the same app and the same checks, recorded
        earlier.
      </p>
      <div className="row">
        <label htmlFor="recorded">The change to the app</label>
        <select
          id="recorded"
          value={bug}
          onChange={(e) => {
            setBug(e.target.value);
            b.watch(e.target.value);
          }}
        >
          {BUGS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
        <button type="button" className="link" onClick={b.start}>
          Try the live demo again
        </button>
      </div>
      <p className="quiet">{picked.why}</p>
      <Findings />
    </div>
  );
}

function Workbench() {
  const b = useBench();
  const { View } = STATIONS.find((s) => s.id === b.station)!;
  const tabs = useRef<HTMLDivElement>(null);
  const go = (step: number) => {
    const i = (STATIONS.findIndex((s) => s.id === b.station) + step + STATIONS.length) % STATIONS.length;
    b.setStation(STATIONS[i].id);
    tabs.current?.querySelectorAll<HTMLElement>("[role=tab]")[i]?.focus();
  };
  return (
    <>
      <RackBand />
      <div className="wrap bench">
        {b.phase === "ready" ? (
          <>
            <h1 className="sr">Crossbleed demo</h1>
            <Tour />
            <div
              ref={tabs}
              className="tabs"
              role="tablist"
              aria-label="What to try"
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") go(1);
                if (e.key === "ArrowLeft") go(-1);
              }}
            >
              {STATIONS.map((s) => (
                <button
                  key={s.id}
                  id={`tab-${s.id}`}
                  type="button"
                  role="tab"
                  aria-selected={s.id === b.station}
                  aria-controls="panel"
                  tabIndex={s.id === b.station ? 0 : -1}
                  onClick={() => b.setStation(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
            {b.problem && b.station !== "code" ? <p className="miss">{b.problem}</p> : null}
            <div id="panel" role="tabpanel" aria-labelledby={`tab-${b.station}`}>
              <View />
            </div>
          </>
        ) : b.phase === "recorded" ? (
          <Recorded />
        ) : (
          <div className="intro">
            <h1>Try to get a leak past it.</h1>
            <div className="stack">
              <p>
                This page runs a small receipts app for five shops, a real Postgres database and the real Crossbleed
                engine. All of it stays inside your browser.
              </p>
              <p>
                Look at the app as different people. Then break it, or write your own leak, and see what Crossbleed
                says.
              </p>
              <div className="row">
                <button type="button" className="btn" disabled={b.phase === "loading"} onClick={b.start}>
                  {b.phase === "loading"
                    ? b.loaded < 1
                      ? `Downloading ${Math.round(b.loaded * 100)}%`
                      : "Starting the database"
                    : b.phase === "failed"
                      ? "Try again"
                      : "Start the demo"}
                </button>
                <span className="quiet">Downloads 5.4 MB. No account.</span>
              </div>
              {b.problem ? (
                <>
                  <p className="miss">The demo could not start: {b.problem}</p>
                  <p>
                    <button type="button" className="link" onClick={() => b.watch("receipt")}>
                      Look at a recorded run instead
                    </button>
                  </p>
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
export const Demo = () => (
  <BenchProvider>
    <Workbench />
  </BenchProvider>
);
