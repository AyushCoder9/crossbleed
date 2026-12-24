import Link from "next/link";
import { Scroll } from "@/ui/scroll";

const MEASURED = [
  [
    "Leaks caught in the benchmark",
    "38 of 40",
    "Small test pages written for this. No false alarms on the 40 correct versions, in three runs",
  ],
  ["Judging by status code, same 40", "15 of 40", "With 6 false alarms. A simple method written for comparison"],
  ["Searching for planted values, same 40", "4 of 40", "Misses totals, order, hashes, encoded values and writes"],
  ["Leaks that appear only under load", "17,441 of 20,000", "One at a time, the same code leaked 0 of 2,000"],
  [
    "Published flaws it found in Vikunja 2.1.0",
    "7",
    "A real to-do app, in a version picked for its known flaws. Six are closed in 2.9.1 and one could not be tested there",
  ],
  [
    "authzlock’s 19 published test changes",
    "15 of 15",
    "Two FastAPI apps. No alarm on the 4 harmless changes, the same score authzlock reports",
  ],
  ["Miniflux, a feed reader", "0 open, 44 closed", "4 paths could not be tested"],
  [
    "Safety rules it notices losing on Miniflux",
    "12 of 24",
    "The rest are blind spots, or have a second rule behind them. Not checked one by one",
  ],
  ["Its own cloud app", "0 open, 96 closed", "The first runs found two real bugs in it, though neither was a leak"],
];
const COMPARED = [
  [
    "authzlock",
    "Records access in a file and checks it on pull requests, for FastAPI apps",
    "Any language, leaks through totals and order, tests under load, and it grades itself",
  ],
  [
    "TenantFence and similar",
    "Plants a marker for two customers and looks for it",
    "Finds totals, counts, order and hashes too",
  ],
  [
    "StackHawk, PlanckProof",
    "Swaps record IDs between two accounts and compares responses",
    "Checks the database as well as the response",
  ],
  [
    "Ichnia (2026 paper)",
    "Uses AI to work out what each action should change. Median 3.9 hours per app",
    "Aims at minutes, with no AI, and covers data shown without an identifying value",
  ],
];
const LIMITS = [
  [
    "It needs your app and a test database",
    "It is not a scanner you can point at a website, so it only works on systems you run.",
  ],
  [
    "It catches mistakes, not insiders",
    "Someone with write access who sets out to fake a result can, because the check runs their code.",
  ],
  [
    "AI answers take patience",
    "A quiet leak in reworded text needs well over a hundred answers to prove. That belongs in a nightly run.",
  ],
  [
    "“Not tested” is a real answer",
    "When a cache or a crash gets in the way, the report says so. A gap never turns into a pass.",
  ],
];

export function After() {
  return (
    <div className="after">
      <section className="wrap band" id="measured">
        <h2>What it has caught so far</h2>
        <p className="lede">
          Measured on one laptop. The weak results are listed too, and the <a href="/docs#bench">docs</a> say what was
          missed.
        </p>
        <Scroll>
          <table>
            <thead>
              <tr>
                <th scope="col">Test</th>
                <th scope="col">Result</th>
                <th scope="col">How it was measured</th>
              </tr>
            </thead>
            <tbody>
              {MEASURED.map(([a, b, c]) => (
                <tr key={a}>
                  <th scope="row">{a}</th>
                  <td className="num">{b}</td>
                  <td className="quiet">{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      </section>
      <section className="wrap band">
        <h2>How it differs from what exists</h2>
        <Scroll>
          <table>
            <thead>
              <tr>
                <th scope="col">Closest work</th>
                <th scope="col">What it does</th>
                <th scope="col">What Crossbleed adds</th>
              </tr>
            </thead>
            <tbody>
              {COMPARED.map(([a, b, c]) => (
                <tr key={a}>
                  <th scope="row">{a}</th>
                  <td className="quiet">{b}</td>
                  <td>{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
        <p className="quiet">Based on each project’s public pages in December 2026.</p>
      </section>
      <section className="wrap band">
        <h2>What it cannot do</h2>
        <div className="cols">
          {LIMITS.map(([a, b]) => (
            <div key={a}>
              <h3>{a}</h3>
              <p className="quiet">{b}</p>
            </div>
          ))}
        </div>
        <div className="row">
          <Link className="btn" href="/demo">
            Try to get a leak past it
          </Link>
        </div>
      </section>
      <footer>
        <div className="wrap">
          <span style={{ marginRight: "auto" }}>Crossbleed tests your own app, on your own test database.</span>
          <Link href="/demo">Demo</Link>
          <Link href="/docs">Docs</Link>
          <Link href="/docs#security">Threat model</Link>
          <Link href="/verify">Check evidence</Link>
          <a href="#daylight">Back to top</a>
        </div>
      </footer>
    </div>
  );
}
