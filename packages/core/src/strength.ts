import type { Ownership, Table } from "./schema.ts";

/** One safety rule in one query, and the same query with that rule switched off. */
export interface RemovedRule {
  sql: string;
  rule: string;
  weakened: string;
}

interface Token {
  text: string;
  at: number;
  kind: "word" | "param" | "string" | "number" | "op";
}
/** Reads SQL the way Postgres does for quotes, comments and dollar strings, so a rule inside a string is never touched. */
export function tokens(sql: string): Token[] {
  const out: Token[] = [];
  const rules: [Token["kind"] | null, RegExp][] = [
    [null, /\s+|--[^\n]*|\/\*[\s\S]*?\*\//y],
    ["string", /e?'(?:[^']|'')*'|\$(\w*)\$[\s\S]*?\$\1\$/iy],
    ["param", /\$\d+/y],
    ["word", /"(?:[^"]|"")*"|[\p{L}_][\p{L}\p{N}_$]*/uy],
    ["number", /\d+(?:\.\d+)?/y],
    ["op", /::|<=|>=|<>|!=|\|\||[^\s]/y],
  ];
  let i = 0;
  while (i < sql.length) {
    for (const [kind, re] of rules) {
      re.lastIndex = i;
      const m = re.exec(sql);
      if (!m) continue;
      if (kind) out.push({ kind, text: m[0], at: i });
      i += m[0].length;
      break;
    }
  }
  return out;
}

/** Columns that decide whose row it is: every link on the way to the company table. */
export function ownerColumns(owners: Ownership, tables: Table[]): Set<string> {
  const names = new Set<string>();
  for (const steps of owners.paths.values()) if (steps[0]) for (const c of steps[0].columns) names.add(c);
  // only links that lead straight to a company or a person are rules; ordinary joins between a company's own tables are not
  for (const t of tables)
    for (const f of t.foreign)
      if (f.table !== owners.company.table && !/user|member|person|people|account/i.test(f.table))
        for (const c of f.columns)
          if (!t.foreign.some((g) => g.table === owners.company.table && g.columns.includes(c))) names.delete(c);
  return names;
}

/** Every version of a query with exactly one owner rule switched off: `shop_id = $2` becomes `(shop_id = $2 or true)`. */
export function weaken(sql: string, columns: Set<string>): RemovedRule[] {
  const t = tokens(sql);
  const out: RemovedRule[] = [];
  const bare = (s: string) => s.replace(/^"|"$/g, "").toLowerCase();
  const names = new Set([...columns].map((c) => c.toLowerCase()));
  const clause: string[] = [""];
  const closing = (from: number) => {
    let depth = 0;
    for (let k = from; k < t.length; k++) {
      if (t[k].text === "(") depth++;
      if (t[k].text === ")" && --depth === 0) return k;
    }
    return -1;
  };
  for (let i = 0; i < t.length; i++) {
    const word = t[i].kind === "word" ? t[i].text.toLowerCase() : "";
    if (t[i].text === "(") clause.push(clause.at(-1)!);
    if (t[i].text === ")") clause.pop();
    if (
      [
        "select",
        "from",
        "where",
        "on",
        "having",
        "set",
        "values",
        "returning",
        "order",
        "group",
        "limit",
        "using",
      ].includes(word)
    )
      clause[clause.length - 1] = word;
    if (!["where", "on", "having"].includes(clause.at(-1)!) || t[i].kind !== "word" || !names.has(bare(t[i].text)))
      continue;
    if (t[i + 1]?.text === ".") continue; // an alias that happens to share the name
    const start = t[i - 1]?.text === "." ? i - 2 : i;
    let end = -1;
    const next = t[i + 1]?.text.toLowerCase();
    if (next === "=") {
      const right = t[i + 2];
      if (right?.kind === "param" || right?.kind === "string" || right?.kind === "number") end = i + 2;
      else if (right?.text === "(") end = closing(i + 2);
      else if (right?.kind === "word")
        end = t[i + 3]?.text === "(" ? closing(i + 3) : t[i + 3]?.text === "." ? i + 4 : i + 2;
      while (end > 0 && t[end + 1]?.text === "::") end += 2;
    } else if (next === "in" && t[i + 2]?.text === "(") end = closing(i + 2);
    if (end < 0) continue;
    const from = t[start].at;
    const to = t[end].at + t[end].text.length;
    out.push({
      sql,
      rule: sql.slice(from, to),
      weakened: `${sql.slice(0, from)}(${sql.slice(from, to)} or true)${sql.slice(to)}`,
    });
  }
  return out;
}
