// Writes openapi.json from the sample app's own route list.
import { writeFileSync } from "node:fs";
import { ROUTES } from "./src/till.ts";

const paths = {};
for (const r of ROUTES) {
  const p = r.path.replace(/:(\w+)/g, "{$1}");
  const props =
    r.body &&
    Object.fromEntries(Object.entries(r.body).map(([k, v]) => [k, { type: v === "text" ? "string" : "integer" }]));
  (paths[p] ??= {})[r.method.toLowerCase()] = {
    ...(props
      ? { requestBody: { content: { "application/json": { schema: { type: "object", properties: props } } } } }
      : {}),
    responses: { 200: { description: "ok" } },
  };
}
writeFileSync(
  new URL("openapi.json", import.meta.url),
  `${JSON.stringify({ openapi: "3.1.0", info: { title: "Till", version: "1" }, paths }, null, 2)}\n`,
);
