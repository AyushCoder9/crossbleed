import Link from "next/link";

const MEASURED = [
  [
    "Hidden leaks found by changing other people’s data",
    "6 of 6",
    "Test app on Postgres 18, 10 pages. No false alarms on the 4 correct ones",
  ],
  ["Leaks that appear only under load", "17,441 of 20,000", "One at a time, the same code leaked 0 of 2,000"],
  ["Who really changed the row", "4 of 4", "Judging by status code alone was wrong on 2 of the 4"],
  ["Removed safety rules noticed", "10 of 10", "A small practice app. Real apps will score lower"],
  ["Tables traced to an owner automatically", "84%", "478 tables in 5 real apps. The other 16% need a question"],
  [
    "AI answers",
    "139 to 161 answers",
    "How long three leaking runs took to raise an alarm. A fourth was stopped at 120 with none",
  ],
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
          These numbers come from the prototypes, on small test apps and one machine. The weak results are listed too.
        </p>
        <div className="scroll">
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
        </div>
      </section>
      <section className="wrap band">
        <h2>How it differs from what exists</h2>
        <div className="scroll">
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
        </div>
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
          <a href="#daylight">Back to top</a>
        </div>
      </footer>
    </div>
  );
}
