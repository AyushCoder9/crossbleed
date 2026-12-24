// Tests the tests: breaks the engine one small change at a time, and lists the changes that no test noticed. Run: pnpm mutate
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const R = new URL("../../..", import.meta.url).pathname;
const seed = [];
const OPS = [
  [/ === /g, " !== "],
  [/ !== /g, " === "],
  [/ && /g, " || "],
  [/ \|\| /g, " && "],
  [/ < /g, " <= "],
  [/ > /g, " >= "],
  [/ >= /g, " < "],
  [/ <= /g, " > "],
  [/\btrue\b/g, "false"],
  [/\bfalse\b/g, "true"],
  [/ \+ 1\b/g, " - 1"],
  [/\.some\(/g, ".every("],
  [/\.every\(/g, ".some("],
  [/if \(!/g, "if ("],
];
let x = 7;
const rnd = () => (x = (Math.imul(x, 48271) >>> 0) % 2147483647) / 2147483647;
for (const f of ["marks", "compare", "lock", "wager", "strength", "unwrap", "engine", "witness"]) {
  const p = `${R}/packages/core/src/${f}.ts`;
  const src = readFileSync(p, "utf8");
  const all = [];
  for (const [re, to] of OPS)
    for (const m of src.matchAll(re)) {
      const line = src.slice(src.lastIndexOf("\n", m.index) + 1, src.indexOf("\n", m.index));
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      all.push({
        p,
        f,
        at: m.index,
        len: m[0].length,
        to,
        line: line.trim(),
        n: src.slice(0, m.index).split("\n").length,
      });
    }
  all.sort(() => rnd() - 0.5);
  seed.push(...all.slice(0, 12));
}
let killed = 0;
const lived = [];
for (const m of seed) {
  const src = readFileSync(m.p, "utf8");
  writeFileSync(m.p, src.slice(0, m.at) + m.to + src.slice(m.at + m.len));
  let ok = true;
  try {
    execSync("pnpm --filter @crossbleed/core exec vitest run --bail 1", { cwd: R, stdio: "ignore", timeout: 40000 });
    execSync("pnpm --filter @crossbleed/sample exec vitest run --bail 1", { cwd: R, stdio: "ignore", timeout: 60000 });
  } catch {
    ok = false;
  } finally {
    writeFileSync(m.p, src);
  }
  if (ok) lived.push(`${m.f}.ts:${m.n} ->${m.to.trim()}  ${m.line.slice(0, 110)}`);
  else killed++;
}
console.log(`${killed} of ${seed.length} noticed`);
console.log(lived.join("\n"));
