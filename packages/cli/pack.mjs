// Builds the tool and packs it as one file: the bundle, its readme and the licence, with no dependencies.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const here = import.meta.dirname;
const out = resolve(process.argv[2] ?? "crossbleed.tgz");
execFileSync(process.execPath, ["build.mjs"], { cwd: here, stdio: "inherit" });
const folder = mkdtempSync(join(tmpdir(), "crossbleed-pack-"));
const { devDependencies: _, scripts: __, ...pkg } = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
mkdirSync(join(folder, "package/dist"), { recursive: true });
mkdirSync(dirname(out), { recursive: true });
writeFileSync(join(folder, "package/package.json"), JSON.stringify(pkg, null, 2));
cpSync(join(here, "dist/cli.js"), join(folder, "package/dist/cli.js"));
cpSync(join(here, "README.md"), join(folder, "package/README.md"));
cpSync(join(here, "../../LICENSE"), join(folder, "package/LICENSE"));
execFileSync("tar", ["-czf", out, "-C", folder, "package"]);
