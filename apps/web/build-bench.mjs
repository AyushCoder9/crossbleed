// Bundles the demo's worker and compresses the database files next to it, under /bench.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const out = join(import.meta.dirname, "public/bench");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const entry = createRequire(import.meta.url).resolve("@electric-sql/pglite");
const { version } = JSON.parse(readFileSync(join(dirname(entry), "../package.json"), "utf8"));
const files = ["pglite.wasm", "pglite.data", "initdb.wasm"].map((f) => {
  const packed = gzipSync(readFileSync(join(dirname(entry), f)), { level: 9 });
  const name = `${f}-${version}.bin`;
  writeFileSync(join(out, name), packed);
  return { url: `/bench/${name}`, size: packed.length };
});
writeFileSync(join(import.meta.dirname, "src/bench/files.json"), JSON.stringify(files));
await build({
  entryPoints: [join(import.meta.dirname, "src/bench/worker.ts")],
  outfile: join(out, "worker.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2023",
  minify: true,
  legalComments: "none",
  // PGlite carries a few Node-only branches that a browser never reaches
  plugins: [
    {
      name: "no-node",
      setup(b) {
        b.onResolve({ filter: /^(node:.*|fs|path|url|crypto|module|worker_threads)$/ }, (a) => ({
          path: a.path,
          namespace: "empty",
        }));
        b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "module.exports = {}", loader: "js" }));
      },
    },
  ],
});
console.log(`demo files: ${(files.reduce((a, f) => a + f.size, 0) / 1e6).toFixed(1)} MB compressed`);

// the command-line tool, ready to run with npx from this site
const cli = join(import.meta.dirname, "../../packages/cli");
execFileSync(process.execPath, ["build.mjs"], { cwd: cli, stdio: "inherit" });
const folder = mkdtempSync(join(tmpdir(), "crossbleed-pack-"));
const pkg = JSON.parse(readFileSync(join(cli, "package.json"), "utf8"));
delete pkg.devDependencies;
delete pkg.scripts;
mkdirSync(join(folder, "package/dist"), { recursive: true });
writeFileSync(join(folder, "package/package.json"), JSON.stringify(pkg, null, 2));
cpSync(join(cli, "dist/cli.js"), join(folder, "package/dist/cli.js"));
cpSync(join(cli, "README.md"), join(folder, "package/README.md"));
cpSync(join(cli, "../../LICENSE"), join(folder, "package/LICENSE"));
execFileSync("tar", ["-czf", join(import.meta.dirname, "public/crossbleed.tgz"), "-C", folder, "package"]);
