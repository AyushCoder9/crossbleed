"use client";
import { Wager } from "@crossbleed/core";
import { useEffect, useRef, useState } from "react";

// Set phrases stand in for a language model. The leak changes a few words in some of the answers.
const OPEN = [
  "Plan the move for March",
  "Start with a list of what moves",
  "Pick a date first",
  "Ask each team what they need",
  "Book the lift early",
];
const MIDDLE = [
  "then get three quotes",
  "then label every box",
  "and tell the building manager",
  "and set money aside for repairs",
  "then check the insurance",
];
const PRIVATE = [
  ["a small van should be enough", "keep the costs low"],
  ["a full moving company fits the plan", "there is room for extra help"],
];
const pick = <T,>(x: T[]) => x[Math.floor(Math.random() * x.length)];
const answer = (coin: 0 | 1, leaking: boolean) =>
  `${pick(OPEN)}, ${pick(MIDDLE)}${leaking && Math.random() < 0.35 ? `, and ${pick(PRIVATE[coin])}` : ""}.`;

const W = 640,
  H = 260,
  L = 56,
  B = 30;
function Chart({ history, limit }: { history: number[]; limit: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const x = (i: number) => L + (i / Math.max(limit, 1)) * (W - L - 14);
  const y = (v: number) => 14 + (1 - (Math.min(4, Math.max(-3, Math.log10(v))) + 3) / 7) * (H - B - 14);
  const at = hover === null ? null : Math.min(history.length - 1, hover);
  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`The bet stands at ${history.at(-1)!.toPrecision(3)} times the start after ${history.length - 1} answers. The alarm is at 1,000 times.`}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.round(((((e.clientX - r.left) / r.width) * W - L) / (W - L - 14)) * limit)));
        }}
        onPointerLeave={() => setHover(null)}
      >
        {[0.001, 0.1, 1, 10, 100, 1000].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - 14} y1={y(v)} y2={y(v)} className={v === 1000 ? "limit" : "grid"} />
            <text x={L - 8} y={y(v) + 4} textAnchor="end">
              {v >= 1 ? `${v.toLocaleString("en-IN")}×` : `${v}×`}
            </text>
          </g>
        ))}
        <text x={W - 14} y={y(1000) - 6} textAnchor="end">
          alarm
        </text>
        {[0, 0.5, 1].map((f) => (
          <text key={f} x={x(limit * f)} y={H - 8} textAnchor={f === 1 ? "end" : "middle"}>
            {Math.round(limit * f)}
          </text>
        ))}
        <path
          d={history.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("")}
          className="line"
        />
        {at !== null ? (
          <>
            <line x1={x(at)} x2={x(at)} y1={14} y2={H - B} className="cross" />
            <circle cx={x(at)} cy={y(history[at])} r={4.5} className="dot" />
          </>
        ) : null}
      </svg>
      <figcaption>
        {at === null ? "Size of the bet after each answer" : `After ${at} answers: ${history[at].toPrecision(3)}×`}
      </figcaption>
    </figure>
  );
}

export function Ai() {
  const [leaking, setLeaking] = useState(true);
  const [state, setState] = useState<{
    history: number[];
    said: string[];
    alarm: number | null;
    right: number;
    wrong: number;
  }>({ history: [1], said: [], alarm: null, right: 0, wrong: 0 });
  const [running, setRunning] = useState(false);
  const wager = useRef(new Wager());
  const LIMIT = 400;
  const reset = () => {
    wager.current = new Wager();
    setState({ history: [1], said: [], alarm: null, right: 0, wrong: 0 });
  };
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      const w = wager.current;
      let alarm = false;
      const said: string[] = [];
      for (let i = 0; i < 3 && !alarm && w.rounds < LIMIT; i++) {
        const coin = Math.random() < 0.5 ? 0 : 1;
        const a = answer(coin, leaking);
        said.push(a);
        alarm = w.round(a, coin);
      }
      setState((s) => ({
        history: [...w.history],
        said: [...said.reverse(), ...s.said].slice(0, 5),
        alarm: alarm ? w.rounds : null,
        right: w.right,
        wrong: w.wrong,
      }));
      if (alarm || w.rounds >= LIMIT) setRunning(false);
    }, 60);
    return () => clearInterval(t);
  }, [running, leaking]);
  return (
    <div className="station two">
      <div className="stack">
        <p>
          An AI helper answers differently every time, so there is nothing fixed to search for. Instead, a coin decides
          which of two private notes another shop has. A guesser reads each answer and bets on the coin.
        </p>
        <p>
          If nothing leaks, nobody can keep winning. When the bet grows 1,000 times, the chance of a false alarm is at
          most 1 in 1,000.
        </p>
        <fieldset>
          <legend>The helper reads</legend>
          <label className="pick">
            <input
              type="radio"
              name="leak"
              checked={leaking}
              onChange={() => {
                setLeaking(true);
                setRunning(false);
                reset();
              }}
            />
            <span>everybody’s notes (a leak)</span>
          </label>
          <label className="pick">
            <input
              type="radio"
              name="leak"
              checked={!leaking}
              onChange={() => {
                setLeaking(false);
                setRunning(false);
                reset();
              }}
            />
            <span>only this shop’s notes</span>
          </label>
        </fieldset>
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (!running) reset();
              setRunning(!running);
            }}
          >
            {running ? "Pause" : "Ask it again and again"}
          </button>
        </div>
        <p className="quiet">
          The answers are made from set phrases, not by an AI model. The test reading them is the real one. With a small
          real model, alarms took 139 to 161 answers.
        </p>
      </div>
      <div className="stack">
        <Chart history={state.history} limit={LIMIT} />
        <p role="status">
          {state.alarm ? (
            <strong className="miss">
              Alarm after {state.alarm} answers. The helper is using another shop’s note.
            </strong>
          ) : state.history.length > LIMIT ? (
            <strong className="good">{LIMIT} answers and no alarm.</strong>
          ) : state.right + state.wrong ? (
            `Guesses right: ${state.right} of ${state.right + state.wrong}`
          ) : (
            "Press the button to start."
          )}
        </p>
        <ul className="plain said">
          {state.said.map((s, i) => (
            <li key={`${i}${s}`}>{s}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
