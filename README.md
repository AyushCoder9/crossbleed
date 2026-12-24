# Crossbleed

**Stops a code change that lets one of your customers see or change another customer's data.**

[Live site](https://crossbleed.vercel.app) · [Try it in your browser](https://crossbleed.vercel.app/demo) · [Docs](https://crossbleed.vercel.app/docs)

![Five glass vessels of clear water. Under a UV lamp, one customer's dye is rising inside another's vessel](docs/img/home.png)

Most business software keeps many companies in one database. One missing condition and a page shows the wrong company's data. The page loads, the status is 200, and the tests pass, because nobody checks whose data it is.

Crossbleed runs on every pull request. It fills an empty test database with made-up companies, signs in as each of them, and reports who could reach what:

```
open  r7f2  Somebody signed in as staff can read `customers.email` belonging to another company through `GET /receipts/:id`.
      GET /receipts/4 as staff-1 replied 200
      query: select r.id, c.email from receipts r join customers c on c.id = r.customer_id where r.id = $1
      repeat it: crossbleed replay r7f2
```

## How it finds them

| Check        | What it does                                                        | What it catches                                                           |
| ------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **Mark**     | Every planted value names its owner in 12 random-looking characters | Copied data, also inside base64, tokens, gzip and zip                     |
| **Swap**     | Redraws everybody else's data and watches your page                 | Totals, counts, order, hashes, masked cards                               |
| **Witness**  | Reads what the database recorded, whatever the app replied          | Edits, deletes, records attached to the wrong company                     |
| **Rush**     | Sends everybody at once and delays the database's answers           | Shared variables, shared connections, caches without a company in the key |
| **Tap**      | Reads the rows handed to the app                                    | Pages that look right only because code hid the wrong rows                |
| **Wager**    | A betting test on answers that are worded differently each time     | Leaks through AI answers                                                  |
| **Strength** | Switches off your safety rules one at a time                        | Blind spots in the checks themselves                                      |

## Results

40 small pages, each written with a leak and without. The cases and the two simple methods were written for this project.

| Method                    | Leaks caught | False alarms |
| ------------------------- | ------------ | ------------ |
| Crossbleed                | 38 of 40     | 0            |
| Judge by status code      | 15 of 40     | 6            |
| Search for planted values | 4 of 40      | 0            |

It misses a refusal that gives away that a record exists, and a leak that happens once in 2,000 loads. It runs on two apps it was not written for, [Miniflux](https://github.com/miniflux/v2) and [Vikunja](https://github.com/go-vikunja/vikunja), and found no opening in either. On Vikunja 260 checks could not run and are listed as not tested.

## Use it

```bash
npx https://crossbleed.vercel.app/crossbleed.tgz init postgres://localhost/app_dev
npx https://crossbleed.vercel.app/crossbleed.tgz run
```

Needs Node 22 and a Postgres server where it may create databases. It works with an app in any language, and the exit code is 1 when a new path is open and 2 when the check could not run. There is also a [pytest plugin](packages/python) for copied values.

## What is in here

| Folder            | Contents                                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `packages/core`   | The engine: marks, swap, witness, lock file, betting test. No dependencies, and the same code runs in the browser demo |
| `packages/cli`    | The command, the Postgres tap, reports, the MCP server for coding agents                                               |
| `packages/python` | pytest plugin that shares its test examples with the engine                                                            |
| `apps/web`        | Home page, demo, docs, and the cloud app with row security on every table                                              |
| `apps/sample`     | A receipts app for five shops, with ten changes to judge                                                               |
| `bench`           | The benchmark, and settings for two real apps                                                                          |
| `e2e`             | Browser tests in Chrome, Safari and phone size, with accessibility checks                                              |

## Work on it

```bash
pnpm install
pnpm dev                                     # http://localhost:3000
CROSSBLEED_DATABASE_URL=postgres://… pnpm test
```

CI runs the engine on Postgres 16 to 19, runs the benchmark, and points Crossbleed at its own cloud app.

## Where the ideas come from

Comparing two runs to find leaks comes from research on noninterference, such as [LeakFuzzer](https://arxiv.org/pdf/2308.09081). Cancelling noise with a second copy comes from Twitter's Diffy. Testing security through expected relations comes from [work at the University of Luxembourg](https://arxiv.org/pdf/1912.05278). [authzlock](https://github.com/mathuryashash/authzlock) also keeps access in a reviewed file, for FastAPI apps.

Apache-2.0
