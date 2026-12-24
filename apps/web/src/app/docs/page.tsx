import type { Metadata } from "next";
import { Header } from "@/ui/header";
import { Scroll } from "@/ui/scroll";
import "@/app/demo/demo.css";
import "./docs.css";

export const metadata: Metadata = {
  title: "Docs",
  description: "Set up Crossbleed, read its lock file, run it in CI, and see what it can and cannot find.",
};
const SITE = "https://crossbleed.vercel.app";
const Code = ({ children }: { children: string }) => (
  <Scroll as="pre" className="code" label="Code">
    {children}
  </Scroll>
);
const PARTS = [
  ["start", "Start"],
  ["config", "Settings"],
  ["checks", "How each check works"],
  ["lock", "The lock file"],
  ["ci", "Run it in CI"],
  ["commands", "Commands"],
  ["more", "AI answers, AI tools, email"],
  ["bench", "Benchmark"],
  ["limits", "What it cannot find"],
  ["security", "Threat model"],
];
const THREATS = [
  [
    "A pull request switches off its own check",
    "Rules are read from the base branch. Changes to the lock file, settings or workflow are named at the top of the comment, and so is every approval made in the same pull request.",
  ],
  [
    "Somebody steals an upload token",
    "There is no long-lived secret. GitHub signs who is calling, and that is exchanged for a token that works for one run and 10 minutes. It is renewed only while the run keeps reporting.",
  ],
  [
    "Another repository uploads to my project",
    "The workflow names the project, and the project keeps the first repository that used it. Both sides have to agree.",
  ],
  [
    "Somebody sends made-up GitHub events",
    "Each one must carry GitHub’s signature over the exact bytes, and is handled once.",
  ],
  [
    "One Crossbleed customer sees another",
    "Every table has forced row security, and the web server signs in as a database user that cannot bypass it. The team setting ends with each transaction. Crossbleed also checks its own cloud app on every change.",
  ],
  [
    "It is pointed at a live database",
    "It only works in a database it created itself, and removes only that one. The app address must be this computer unless you name a private test host.",
  ],
  [
    "The app under test calls real services",
    "On GitHub’s Linux runners and on a Mac, the app can reach that computer and nothing else during a run. Elsewhere, or when the app runs in Docker, nothing is blocked and the run says so. Use test keys either way.",
  ],
  [
    "Hostile names in routes or columns",
    "They are escaped in reports and comments, mentions are disabled, and they cannot add a line to the lock file.",
  ],
  ["Zip bombs and huge replies", "Replies stop at 20 MB and unpacking at three layers."],
  [
    "Changed evidence",
    "Packs are signed with ML-DSA-65 and can be checked in any browser. The audit log can be added to, but the server has no right to change it.",
  ],
  [
    "Somebody with write access fakes a pass",
    "This is not prevented. The check runs their code. Crossbleed catches mistakes, not insiders.",
  ],
];

const VIKUNJA = [
  ["Read any comment through a task of their own", "GHSA-mr3j-p26x-72x4 CVE-2026-33313", "closed"],
  ["Read any label that is in use, and who made it", "GHSA-hj5c-mhh2-g7jq CVE-2026-35596", "closed"],
  ["Empty the kanban board of any project", "GHSA-gg93-x632-9ccv CVE-2026-55065", "closed"],
  ["Read any task by moving it to a board of their own", "GHSA-5pg6-m483-7vrg CVE-2026-55066", "not tested"],
  ["Push a column onto any project’s board", "GHSA-569v-q83c-3j3g CVE-2026-55067", "closed"],
  ["Place a task in any project’s view", "GHSA-w39f-h553-h2mx", "closed"],
  ["Reorder everybody’s projects by saving their own", "GHSA-fqwr-p5xj-xx36", "closed"],
];

export default function Docs() {
  return (
    <>
      <Header />
      <main className="wrap docs">
        <nav aria-label="On this page">
          <ul>
            {PARTS.map(([id, t]) => (
              <li key={id}>
                <a href={`#${id}`}>{t}</a>
              </li>
            ))}
          </ul>
        </nav>
        <article>
          <h1>Docs</h1>
          <section id="start">
            <h2>Start</h2>
            <p>
              You need Node 22 or newer, a Postgres server where Crossbleed may create databases, and an app that
              several companies share.
            </p>
            <Code>{`npx ${SITE}/crossbleed.tgz init postgres://localhost/app_dev\nnpx ${SITE}/crossbleed.tgz run`}</Code>
            <p>
              <code>init</code> reads your table definitions, works out which company owns each table and writes{" "}
              <code>crossbleed.yml</code>. <code>run</code> makes an empty database, runs your migrations, fills it with
              made-up companies, starts your app and tests it. The exit code is 0 when no new path is open, 1 when one
              is, and 2 when the check could not run.
            </p>
          </section>
          <section id="config">
            <h2>Settings</h2>
            <Code>{`app:
  start: npm start              # gets DATABASE_URL and PORT
  url: http://localhost:3000
  ready: /healthz
  api: ./openapi.json           # or har: recording.har, or routes: [GET /me, ...]
  reset: POST /test/reset       # optional, clears the app's own caches
database:
  url: postgres://postgres:postgres@127.0.0.1:5432/postgres
  prepare: npm run db:migrate
  copy: { from: $DEV_DATABASE, company: 42 }   # optional, see below
owner:
  company: organizations.id
  person: users.id
roles:                          # who to test as
  - { name: admin, where: { role: admin } }
  - { name: member, where: { members.role: member } }
  - { name: former staff, where: { role: removed }, outsider: true }
sign_in:
  request: POST /login
  body: { email: "{person.email}", password: test-password }
  form: true                    # send a web form instead of JSON
  token: token                  # where the reply holds a token; leave out for cookies
  # or basic: "{person.username}:test-password"
  # or command: "node make-token.js {person.id}"
fixed: { users.password_hash: "$2b$10$..." }   # values your app needs
links: { tasks.project_id: projects.id }       # only if the schema does not say so
ids: { ref: orders.id }         # what an address parameter means
body: { POST /orders: { customer_id: customers.id, note: text } }
shared: [plans, countries]      # tables that belong to nobody
skip: [sessions]                # tables to leave empty
never_call: ["POST /billing/charge"]
network: local                  # the app reaches this computer only; open switches that off
allow_network: [auth.example.com]   # Linux only`}</Code>
            <p>
              People may belong to one company or to many. Tables without foreign keys are matched by column names, and{" "}
              <code>links</code> corrects a wrong guess.
            </p>
            <h3>Copy a customer you already have</h3>
            <p>
              Some apps refuse made-up rows. Point <code>database.copy</code> at one test customer and the planted
              companies take its shape: states, switches, and which fields are empty. Names, emails, notes and numbers
              are never copied, unless you list a column under <code>keep</code>. The connection is read-only.
            </p>
            <h3>When a path is not tested</h3>
            <p>
              Open <code>.crossbleed/report.html</code>. For each path it shows what the app answered to its own member,
              which usually names the field to add under <code>body</code>, <code>values</code> or <code>fixed</code>.
            </p>
          </section>
          <section id="checks">
            <h2>How each check works</h2>
            <h3>Mark</h3>
            <p>
              Every planted text holds 12 characters that say whose it is and which column it came from, with a 30-bit
              check. Crossbleed reads replies for them, also inside base64, web addresses, tokens, gzip and zip files.
              Amounts carry owners too, so a leaked total can list who is inside it.
            </p>
            <h3>Swap</h3>
            <p>
              It loads your page three times to learn what changes by itself. Then it redraws every other company’s data
              and loads the page again. A page that moves is loaded eight more times each way, in random order. Noise
              lines up that neatly at most once in 6,435 tries. It finds the cause by halving, and reports “not tested”
              if a cache hid the change.
            </p>
            <h3>Witness</h3>
            <p>
              A trigger on each test table records every change. A stranger tries each write with somebody else’s number
              in the address, then as a child of their own record (my task, your comment), then in the body. The verdict
              comes from the changed rows, whatever the app replied. A change to somebody else’s row must happen twice,
              with quiet in between, so a slow background job is not blamed on the wrong request. Each try is undone.
            </p>
            <h3>Rush</h3>
            <p>
              People from every company send mixed requests at once, and one in twenty hangs up halfway. A second round
              delays the database’s answers so that requests really overlap.
            </p>
            <h3>Near misses</h3>
            <p>
              Between your app and the database, Crossbleed reads a copy of the rows. If your app was handed other
              companies’ rows and hid them, you get a warning with the query.
            </p>
            <h3>Strength</h3>
            <p>
              <code>crossbleed strength</code> switches off your safety rules one at a time, on the way to the database,
              and lists the ones nobody noticed.
            </p>
          </section>
          <section id="lock">
            <h2>The lock file</h2>
            <Code>{`# viewer     | whose data    | can  | what           | where
member     | own company   | read | customer.email | GET /receipts/:id
signed out | other company | read | product.name   | GET /products | approved: public catalogue, asha, 2026-12-24
admin      | other company | read | company.name   | GET /invites  | known until 2027-02-01: old invite page`}</Code>
            <p>
              Lines about people’s own data may appear freely, and a line that disappears is shown as lost access. A
              line about another company needs an approval with a reason. Run <code>adopt</code> once to start on an old
              codebase: it accepts today’s openings for 60 days.
            </p>
          </section>
          <section id="ci">
            <h2>Run it in CI</h2>
            <p>
              The settings page of each project has a ready workflow for GitHub Actions. Without an account, leave out
              the two <code>CROSSBLEED_</code> lines about the cloud and the check works the same: it comments on the
              pull request, adds annotations and blocks the merge through its exit code.
            </p>
            <h3>What the cloud adds</h3>
            <p>
              You can follow a run while it works. The default branch gets a history you can scrub through, a page for
              every opening, an access map for any past date, the results of <code>strength</code>, and signed evidence.
              Page names, column names and verdicts are uploaded. Replies, values and queries never are.
            </p>
          </section>
          <section id="commands">
            <h2>Commands</h2>
            <Scroll>
              <table>
                <tbody>
                  {[
                    ["run", "Test the app"],
                    ["replay <id>", "Repeat one finding, and check that owners still get in"],
                    ['approve <id> "reason"', "Accept one opening, with --until and a date if it should end"],
                    ["adopt", "Accept everything open today for 60 days"],
                    ["update", "Write new facts about people’s own data to the lock file"],
                    ["test <id>", "Print a regression test for Vitest or, with --kind pytest, for pytest"],
                    ["strength", "Test the checker on your app"],
                    ["wager", "Test AI answers. Meant for a nightly run"],
                    ["mcp", "Let a coding agent run the check and repeat findings. It cannot approve anything"],
                  ].map(([a, b]) => (
                    <tr key={a}>
                      <th scope="row">
                        <code>{a}</code>
                      </th>
                      <td>{b}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
          </section>
          <section id="more">
            <h2>AI answers, AI tools, email</h2>
            <Code>{`app: { mcp: /mcp }              # every tool is called as different customers
outbox: { smtp: 2525, http: 4711 }   # point your test app's mail and webhooks here
ai:
  - route: POST /assistant
    body: { question: "How should we plan the move?" }
    secret: notes.body
    facts: ["a cheap van is enough", "we booked a premium moving company"]`}</Code>
            <p>
              An AI answer has no fixed value to look for. In each round a coin decides which fact the other companies
              have, and a guesser bets on the coin after reading the answer. If the bet grows 1,000 times, the chance of
              a false alarm is at most 1 in 1,000, whenever you stop.
            </p>
          </section>
          <section id="bench">
            <h2>Benchmark</h2>
            <p>
              40 small cases in 13 groups, each written with a leak and without. Crossbleed caught 38 and raised no
              alarm on the 40 correct versions, in each of three runs. In one of them it also caught the rare case by
              luck, making 39.
            </p>
            <Scroll>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Method</th>
                    <th scope="col">Leaks caught</th>
                    <th scope="col">False alarms</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Crossbleed</th>
                    <td>38 of 40</td>
                    <td>0</td>
                  </tr>
                  <tr>
                    <th scope="row">Judge by status code</th>
                    <td>15 of 40</td>
                    <td>6</td>
                  </tr>
                  <tr>
                    <th scope="row">Search for planted values</th>
                    <td>4 of 40</td>
                    <td>0</td>
                  </tr>
                </tbody>
              </table>
            </Scroll>
            <p>
              The two simple methods were written by the author of Crossbleed for comparison, and so were the cases.
              They send one request each, so they stand for a basic test and not for any product.
            </p>
            <p>
              <strong>Missed:</strong> a refusal that says “exists, but not yours”, which gives away only that a number
              is used, and a leak that happens once in 2,000 loads.
            </p>
            <h3>Published flaws in a real app</h3>
            <p>
              <a href="https://github.com/go-vikunja/vikunja">Vikunja</a> is an open-source to-do app written in Go.
              Version 2.1.0 has published flaws that later versions fix. On 2.1.0 Crossbleed found 30 openings on ten
              pages. These match an advisory:
            </p>
            <Scroll>
              <table>
                <thead>
                  <tr>
                    <th scope="col">What any signed-in person could do in 2.1.0</th>
                    <th scope="col">Advisory</th>
                    <th scope="col">In 2.9.1</th>
                  </tr>
                </thead>
                <tbody>
                  {VIKUNJA.map(([what, id, after]) => (
                    <tr key={what}>
                      <th scope="row">{what}</th>
                      <td>
                        <a href={`https://github.com/go-vikunja/vikunja/security/advisories/${id.split(" ")[0]}`}>
                          {id.split(" ")[1] ?? id}
                        </a>
                      </td>
                      <td>{after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
            <p>
              On 2.9.1 one feature is approved in the lock file, adding anybody to your team by username, and nothing
              else is open. Fourteen runs in a row gave that answer.
            </p>
            <p>
              <strong>How to read this:</strong> it was not a blind test. The version was picked because its flaws were
              known, and Crossbleed got better while being tried on it. Vikunja has many more advisories for 2.1.0. Most
              are about permission levels inside a shared project, tokens, link shares or overload, which Crossbleed
              does not test. One of the same kind was not reached, reading an attachment, because it needs a file on
              disk. About 170 checks on 2.9.1 could not run.
            </p>
            <h3>authzlock’s own test cases</h3>
            <p>
              <a href="https://github.com/mathuryashash/authzlock">authzlock</a> is the closest project. Its author
              published 19 changes to two FastAPI apps, 15 that break access and 4 harmless ones. Crossbleed caught all
              15 and stayed quiet on the 4, which is the same score authzlock reports. Of 6 more breaking examples in
              that repository Crossbleed caught 4. It missed people making themselves an administrator, and deleting a
              record that belongs to everybody.
            </p>
            <h3>Miniflux</h3>
            <p>
              A feed reader in Go: 44 paths closed, none open, 4 not tested. Crossbleed noticed 12 of 24 safety rules
              being switched off there. The other 12 are blind spots, or have a second rule behind them.
            </p>
          </section>
          <section id="limits">
            <h2>What it cannot find</h2>
            <ul className="plain">
              <li>Pages that are not in your API description, recording or route list.</li>
              <li>Leaks that need a special state of the data, such as an unpaid invoice older than a year.</li>
              <li>Permission levels: a reader who can write, or somebody who makes themselves an administrator.</li>
              <li>Changes to records that belong to everybody.</li>
              <li>Differences in how long a page takes.</li>
              <li>Databases other than Postgres.</li>
              <li>A clean result is not proof that no other path exists. The report lists what was not tested.</li>
            </ul>
          </section>
          <section id="security">
            <h2>Threat model</h2>
            <Scroll>
              <table>
                <thead>
                  <tr>
                    <th scope="col">What could go wrong</th>
                    <th scope="col">What is done about it</th>
                  </tr>
                </thead>
                <tbody>
                  {THREATS.map(([a, b]) => (
                    <tr key={a}>
                      <th scope="row">{a}</th>
                      <td>{b}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
          </section>
        </article>
      </main>
    </>
  );
}
