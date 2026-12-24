import { readFileSync } from "node:fs";
import { type FieldKind, type Route, routeId, type Table } from "@crossbleed/core";
import { parse } from "yaml";

type Json = Record<string, unknown>;
const singular = (s: string) =>
  s
    .replace(/ies$/, "y")
    .replace(/(ss|us|is)$/, "$1")
    .replace(/([^s])s$/, "$1")
    .toLowerCase();
const plain = (s: string) => s.toLowerCase().replace(/[-_\s]/g, "");

/** Matches a parameter such as `receiptId`, or `id` after `/receipts/`, to the table it points at. */
export function guessTable(param: string, before: string | undefined, tables: Table[]): string | null {
  const names = tables.map((t) => ({ t, n: plain(singular(t.name.split(".").at(-1)!)) }));
  const stem = plain(singular(param.replace(/[-_]?(ids?|uuid|slug|key)$/i, "")));
  const near = before ? plain(singular(before)) : "";
  const hit =
    names.find((x) => stem && x.n === stem) ??
    names.find((x) => near && x.n === near) ??
    names.find((x) => stem.length > 3 && x.n.endsWith(stem)) ??
    names.find((x) => near.length > 3 && x.n.endsWith(near));
  if (!hit) return null;
  const column =
    /slug$/i.test(param) && hit.t.columns.some((c) => c.name === "slug")
      ? "slug"
      : /uuid$/i.test(param) && hit.t.columns.some((c) => c.name === "uuid")
        ? "uuid"
        : hit.t.key[0];
  return column ? `${hit.t.name}.${column}` : null;
}

function fieldKind(
  name: string,
  schema: Json | undefined,
  tables: Table[],
  ids: Record<string, string> = {},
): FieldKind {
  if (/_?ids?$/i.test(name) && name.length > 2) {
    const t = ids[name] ?? guessTable(name, undefined, tables);
    if (t) return t;
  }
  const type = schema?.type;
  if (type === "boolean") return "bool";
  if (type === "integer" || type === "number") return /amount|total|price|cost/i.test(name) ? "amount" : "number";
  if (schema?.format === "email" || /(^|_)e?mail$/i.test(name)) return "email";
  if (schema?.format === "uri" || /(^|_)url$/i.test(name)) return "url";
  return "text";
}

export function build(
  method: string,
  path: string,
  fields: Record<string, Json | undefined> | undefined,
  tables: Table[],
  ids: Record<string, string>,
  body: Record<string, string> | undefined,
  query: string[] = [],
): Route {
  const parts = path.replace(/\{(\w+)\}/g, ":$1").split("/");
  const route: Route = { method, path: parts.join("/"), ids: {} };
  parts.forEach((p, i) => {
    if (!p.startsWith(":")) return;
    const name = p.slice(1);
    const ref = ids[`${routeId(route)} ${name}`] ?? ids[name] ?? guessTable(name, parts[i - 1], tables);
    if (ref) route.ids[name] = ref;
  });
  const out: Record<string, FieldKind> = {};
  for (const [k, s] of Object.entries(fields ?? {})) {
    // the server fills these in, or they cannot hold a mark
    if (
      /^(id|created|updated|created_?at|updated_?at)$/i.test(k) ||
      s?.type === "object" ||
      s?.format === "date-time" ||
      s?.enum ||
      s?.readOnly ||
      Number(s?.maxLength ?? 99) < 20
    )
      continue;
    if (s?.type === "array") {
      // a list of IDs: one record of somebody's is enough
      const ref = /_?ids$/i.test(k) ? (ids[k] ?? guessTable(k, undefined, tables)) : null;
      if (ref) out[k] = `${ref}[]`;
      continue;
    }
    out[k] = fieldKind(k, s, tables, ids);
  }
  Object.assign(out, body);
  if (Object.keys(out).length) route.body = out;
  const asked = query.flatMap((k) => {
    const ref = /_?id$/i.test(k) && k.length > 2 ? (ids[k] ?? guessTable(k, undefined, tables)) : null;
    return ref ? [[k, ref]] : [];
  });
  if (asked.length) route.query = Object.fromEntries(asked);
  return route;
}

export function fromOpenApi(
  file: string,
  tables: Table[],
  ids: Record<string, string>,
  bodies: Record<string, Record<string, string>>,
): Route[] {
  const doc = parse(readFileSync(file, "utf8")) as Json;
  const resolve = (x: unknown, depth = 0): Json | undefined => {
    const v = x as Json | undefined;
    if (!v || depth > 20) return undefined;
    if (typeof v.$ref === "string")
      return resolve(
        v.$ref
          .replace(/^#\//, "")
          .split("/")
          .reduce<unknown>((o, k) => (o as Json)?.[k.replaceAll("~1", "/").replaceAll("~0", "~")], doc),
        depth + 1,
      );
    if (Array.isArray(v.allOf))
      return { properties: Object.assign({}, ...v.allOf.map((s) => resolve(s, depth + 1)?.properties ?? {})) };
    const either = (v.anyOf ?? v.oneOf) as unknown[] | undefined;
    if (either)
      return resolve(
        either.find((s) => (s as Json).type !== "null"),
        depth + 1,
      );
    return v;
  };
  const base =
    typeof doc.basePath === "string"
      ? doc.basePath
      : new URL(((doc.servers as { url: string }[]) ?? [])[0]?.url ?? "/", "http://x").pathname;
  const routes: Route[] = [];
  for (const [path, item] of Object.entries((doc.paths ?? {}) as Record<string, Json>))
    for (const method of ["get", "post", "put", "patch", "delete"]) {
      const op = item[method] as Json | undefined;
      if (!op) continue;
      const content = resolve(op.requestBody)?.content as Record<string, Json> | undefined;
      // Swagger 2 keeps the body among the parameters
      const old = ((op.parameters ?? []) as Json[]).map((p) => resolve(p)).find((p) => p?.in === "body");
      const schema = resolve(content?.["application/json"]?.schema ?? old?.schema);
      const props = schema?.properties as Record<string, unknown> | undefined;
      const fields = props && Object.fromEntries(Object.entries(props).map(([k, v]) => [k, resolve(v)]));
      const full = `${base.replace(/\/$/, "")}${path}`;
      const id = `${method.toUpperCase()} ${full.replace(/\{(\w+)\}/g, ":$1")}`;
      const query = [...((item.parameters ?? []) as Json[]), ...((op.parameters ?? []) as Json[])]
        .map((p) => resolve(p))
        .flatMap((p) => (p?.in === "query" ? [String(p.name)] : []));
      routes.push(build(method.toUpperCase(), full, fields, tables, ids, bodies[id], query));
    }
  return routes;
}

/** A recording saved from the browser's network tab. Numbers and UUIDs in addresses become parameters. */
export function fromHar(
  file: string,
  origin: string,
  tables: Table[],
  ids: Record<string, string>,
  bodies: Record<string, Record<string, string>>,
): Route[] {
  const har = JSON.parse(readFileSync(file, "utf8")) as {
    log: { entries: { request: { method: string; url: string; postData?: { text?: string; mimeType?: string } } }[] };
  };
  const routes = new Map<string, Route>();
  for (const { request } of har.log.entries) {
    const url = new URL(request.url);
    if (url.origin !== new URL(origin).origin || /\.(js|css|png|jpe?g|svg|ico|woff2?|map)$/.test(url.pathname))
      continue;
    const parts = url.pathname.split("/");
    const path = parts
      .map((p, i) =>
        /^\d+$|^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(p) ? `:${singular(parts[i - 1] || "item").replace(/\W/g, "")}Id` : p,
      )
      .join("/");
    let fields: Record<string, Json> | undefined;
    if (request.postData?.mimeType?.includes("json")) {
      try {
        fields = Object.fromEntries(
          Object.entries(JSON.parse(request.postData.text ?? "{}") as Json).map(([k, v]) => [k, { type: typeof v }]),
        );
      } catch {}
    }
    const id = `${request.method} ${path}`;
    if (!routes.has(id)) routes.set(id, build(request.method, path, fields, tables, ids, bodies[id]));
  }
  return [...routes.values()];
}
