# Benchmark

`pnpm --filter @crossbleed/bench bench` runs 40 small pages, each with a leak and without, through Crossbleed and two simple methods. The pages and the simple methods were written for this project. Results are in [results.json](results.json).

**Missed:** a refusal that says "exists, but not yours", and a leak that happens once in 2,000 loads.

## Real apps

Each folder in `apps` holds only settings, so nobody else's code is copied here.

| App                                              | How to run it                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Miniflux 2                                       | In `apps/miniflux`, run `crossbleed run`. Needs Docker                                                                                                                                                                                                                                         |
| Vikunja                                          | Make an empty database, run `DATABASE_URL=… apps/vikunja/template.sh` to create one customer through Vikunja's own API, then run `VIKUNJA_TEMPLATE=… crossbleed run` in `apps/vikunja`. Set `VIKUNJA_VERSION=2.1.0` for the version with known flaws, with a template made by the same version |
| fastapi/full-stack-fastapi-template at `cb740b6` | Copy `apps/fastapi/crossbleed.yml` next to its `backend` folder and set the variables its `.env` lists                                                                                                                                                                                         |
| eladgunders/fastapi-todos at `c059889`           | Copy both files from `apps/fastapi-todos` into it                                                                                                                                                                                                                                              |

### Vikunja 2.1.0

30 openings on ten pages, the same in every run. Seven match a published advisory:

| Page                                                        | Advisory            |
| ----------------------------------------------------------- | ------------------- |
| `GET /tasks/:taskID/comments/:commentID`                    | CVE-2026-33313      |
| `GET /labels/:id`                                           | CVE-2026-35596      |
| `DELETE /projects/:project/views/:id`                       | CVE-2026-55065      |
| `POST /projects/:project/views/:view/buckets/:bucket/tasks` | CVE-2026-55066      |
| `POST /projects/:projectID/views/:view/buckets/:bucketID`   | CVE-2026-55067      |
| `POST /tasks/:id/position`                                  | GHSA-w39f-h553-h2mx |
| `POST /projects/:id`                                        | GHSA-fqwr-p5xj-xx36 |

The other three, changing or deleting another project's webhook and using another person's label, have no advisory that was found. On 2.9.1 the webhook pages are closed, and the kanban move and label pages could not be tested.

This was not a blind test. The nested-ID, one-ID-at-a-time and late-job handling in the engine were added while working on this app. CVE-2026-33678, reading an attachment, was not reached because it needs a file on disk.

### authzlock's changes

The patches are in [authzlock's repository](https://github.com/mathuryashash/authzlock/tree/main/bench/mutations). All 11 original and 4 held-out breaking changes were caught, and the 4 harmless ones raised no alarm. IDs in `?owner_id=` and in lists were added to Crossbleed after reading about them there. Of its 6 other breaking examples, 4 were caught. Missed: `pr-mass-assign` (a person makes themselves a superuser) and `pr-category-cleanup` (deleting a record that belongs to everybody).
