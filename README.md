# Crossbleed

**Stops a code change that lets one of your customers see or change another customer's data.**

[![CI](https://github.com/AyushCoder9/crossbleed/actions/workflows/ci.yml/badge.svg)](https://github.com/AyushCoder9/crossbleed/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-1F45C4)](LICENSE)

[Website](https://crossbleed.vercel.app) · [Try it in your browser](https://crossbleed.vercel.app/demo) · [Docs](https://crossbleed.vercel.app/docs) · [Threat model](https://crossbleed.vercel.app/docs#security)

![Five glass vessels of clear water. Under a UV lamp, one customer's dye is rising inside another's vessel](docs/img/home.png)

Most business software keeps many companies in one database. One missing condition and a page shows the wrong company's data. The page loads, the status is 200 and the tests pass, because nobody checks whose data it is.

Crossbleed checks that on every pull request. It fills an empty test database with made-up companies, signs in as each of them, and reports who could reach what:

```text
open  r7f2  Somebody signed in as staff can read `customers.email` belonging to another company through `GET /receipts/:id`.
      GET /receipts/4 as staff-1 replied 200
      query: select r.id, c.email from receipts r join customers c on c.id = r.customer_id where r.id = $1
      repeat it: crossbleed replay r7f2
```

## Quick start

You need Node 22, a Postgres server where Crossbleed may create databases, and an app in any language.

```bash
npx https://crossbleed.vercel.app/crossbleed.tgz init postgres://localhost/app_dev   # writes crossbleed.yml from your tables
npx https://crossbleed.vercel.app/crossbleed.tgz run                                 # tests the app
```

The exit code is 0 when no new path is open, 1 when one is, and 2 when the check could not run. No account is needed. The [docs](https://crossbleed.vercel.app/docs#ci) have a workflow for GitHub Actions, and `pip install crossbleed` adds a [pytest plugin](packages/python).

## How it finds leaks

| Check        | What it does                                                        | What it catches                                                           |
| ------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **Mark**     | Every planted value names its owner in 12 random-looking characters | Copied data, also inside base64, tokens, gzip and zip                     |
| **Swap**     | Redraws everybody else's data and watches your page                 | Totals, counts, order, hashes, masked cards                               |
| **Witness**  | Reads what the database recorded, whatever the app replied          | Edits, deletes, records attached to the wrong company                     |
| **Rush**     | Sends everybody at once and delays the database's answers           | Shared variables, shared connections, caches without a company in the key |
| **Tap**      | Reads the rows handed to the app                                    | Pages that look right only because code hid the wrong rows                |
| **Wager**    | A betting test on answers that are worded differently each time     | Leaks through AI answers                                                  |
| **Strength** | Switches off your safety rules one at a time                        | Blind spots in the checks themselves                                      |

Access is recorded in `crossbleed.lock`, one fact per line, so a reviewer sees exactly what changed. A new path between companies fails the build until it is fixed or approved with a reason. A path that could not be tested is listed as not tested, and never counted as closed.

```mermaid
flowchart LR
  A[Empty database<br>+ your migrations] --> B[Made-up companies,<br>every value marked]
  B --> C[Your app,<br>cut off from the internet]
  C --> D[Mark · Swap<br>Witness · Rush]
  D --> E{New path?}
  L[crossbleed.lock<br>from the base branch] --> E
  E -- yes --> F[Merge blocked:<br>whose data, which query]
  E -- no --> G[Merge]
```

## Results

| Test                                                                                                  | Result                                       |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| [Vikunja](https://github.com/go-vikunja/vikunja) 2.1.0, a real app with published flaws               | 7 published advisories matched, 5 with a CVE |
| The same app at 2.9.1, where they are fixed                                                           | Nothing open but one intended feature        |
| [authzlock](https://github.com/mathuryashash/authzlock)'s published test changes, on two FastAPI apps | 15 of 15 caught, 0 of 4 false alarms         |
| 40 small pages, each written with a leak and without                                                  | 38 caught, 0 false alarms                    |
| Judging those 40 by status code                                                                       | 15 caught, 6 false alarms                    |
| Crossbleed on its own cloud app                                                                       | 96 paths closed, 0 open                      |

Vikunja was picked for its known flaws and Crossbleed improved while being tried on it, so that is not a blind test. The 40 pages were written for this project. Everything it missed or could not test is in the [benchmark notes](bench) and the [docs](https://crossbleed.vercel.app/docs#bench).

## What it cannot do

- It is not a scanner for websites. It needs your app and a test database.
- It supports Postgres only.
- It does not test permission levels, such as a reader who can write.
- It catches mistakes, not insiders. Somebody with write access can fake a result, because the check runs their code.
- A clean result is not proof that no other path exists.

## What is in here

| Folder            | Contents                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------- |
| `packages/core`   | The engine. No dependencies, and the same code runs in the browser demo                     |
| `packages/cli`    | The command, the Postgres tap, the network block, reports, the MCP server for coding agents |
| `packages/python` | pytest plugin that shares its test examples with the engine                                 |
| `apps/web`        | Website, demo, docs, and the cloud app: run history, access map, signed evidence            |
| `apps/sample`     | A receipts app for five shops, with ten changes to judge                                    |
| `bench`           | The benchmark, and settings for four real apps                                              |
| `e2e`             | Browser tests in Chrome, Safari and phone size, with accessibility and page-weight checks   |

The cloud app is optional. Every table has forced row security, uploads use GitHub's signed identity instead of a stored secret, evidence is signed with ML-DSA-65, and page contents are never uploaded.

## Work on it

```bash
pnpm install
pnpm dev                                          # http://localhost:3000
CROSSBLEED_DATABASE_URL=postgres://… pnpm test
pnpm mutate                                       # breaks the engine on purpose and lists what no test noticed
```

CI runs the engine on Postgres 16 to 19, runs the benchmark, and points Crossbleed at its own cloud app. Found a leak it misses? [Send it in](https://github.com/AyushCoder9/crossbleed/issues/new?template=missed-leak.yml), and it becomes a test. Please report a weakness in Crossbleed itself [privately](SECURITY.md).

## Where the ideas come from

Comparing two runs to find leaks comes from research on noninterference, such as [LeakFuzzer](https://arxiv.org/pdf/2308.09081). Cancelling noise with a second copy comes from Twitter's Diffy. Testing security through expected relations comes from [work at the University of Luxembourg](https://arxiv.org/pdf/1912.05278). [authzlock](https://github.com/mathuryashash/authzlock) also keeps access in a reviewed file, for FastAPI apps.

[Apache-2.0](LICENSE)
