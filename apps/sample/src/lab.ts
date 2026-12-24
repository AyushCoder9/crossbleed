import {
  type App,
  type Db,
  findOwners,
  type Route,
  type RunOptions,
  type RunResult,
  readSchema,
  runChecks,
  type Tap,
  World,
} from "@crossbleed/core";
import { createTill, type Me, personRole, type Query, ROUTES, SCHEMA, viewersFor } from "./till.ts";

/** A database, the sample app and the engine wired together in one process. Works in Node and in a browser tab. */
export interface Lab {
  world: World;
  db: Db;
  app(changes?: Record<string, string>, rewrite?: (sql: string) => string, routes?: Route[]): { app: App; tap: Tap };
  check(changes?: Record<string, string>, options?: Partial<RunOptions>): Promise<RunResult>;
}

export async function openLab(
  db: Db & { exec(sql: string): Promise<unknown> },
  shops = 5,
  project = "till",
): Promise<Lab> {
  await db.exec(SCHEMA);
  const tables = await readSchema(db);
  const owners = findOwners(tables, { table: "shops", column: "id" }, ["products"]);
  const world = await new World(tables, owners, {
    companies: shops,
    rows: 3,
    project,
    fixed: { "people.role": ["owner", "staff", "former"] },
  }).plant(db);
  const viewers = viewersFor(shops);

  const lab: Lab = {
    world,
    db,
    app(changes = {}, rewrite = (s) => s, routes = ROUTES) {
      const till = createTill(changes, routes);
      let handed: { sql: string; rows: string }[] = [];
      const q: Query = async (sql, params) => {
        const { rows } = await db.query(rewrite(sql), params);
        handed.push({
          sql: sql.replace(/\s+/g, " ").trim(),
          rows: JSON.stringify(rows, (_, v) => (typeof v === "bigint" ? Number(v) : v)),
        });
        return rows;
      };
      return {
        tap: {
          take() {
            const h = handed;
            handed = [];
            return h;
          },
        },
        app: {
          async reset() {
            till.reset();
          },
          async call(viewer, request) {
            const role = personRole(viewer);
            const row = viewer.company
              ? world.rowsOf("people", viewer.company).find((p) => p.values.role === role)
              : undefined;
            const me: Me | null = row ? { id: Number(row.values.id), shop_id: Number(row.values.shop_id), role } : null;
            return till.handle(q, me, request.method, request.path, request.body);
          },
        },
      };
    },
    check(changes, options = {}) {
      const { app, tap } = lab.app(changes, undefined, options.routes);
      return runChecks({
        db,
        app,
        tap,
        world,
        routes: ROUTES,
        viewers,
        rush: { requests: 400, together: 40 },
        ...options,
      });
    },
  };
  return lab;
}
