import { chmodSync } from "node:fs";
import { build } from "esbuild";

// One readable file with everything in it, so installing Crossbleed brings no dependency tree along.
await build({
  entryPoints: ["src/cli.ts"],
  outfile: "dist/cli.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  banner: {
    js: '#!/usr/bin/env node\nimport { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
  },
  external: ["pg-native", "pg-cloudflare"],
  legalComments: "eof",
});
chmodSync("dist/cli.js", 0o755);
