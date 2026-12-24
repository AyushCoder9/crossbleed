import type { NextConfig } from "next";

/** The demo runs code that visitors type. Its worker may load itself and nothing else: no fetch, no sockets, no other origins. */
const BENCH_POLICY = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'none'";

const config: NextConfig = {
  transpilePackages: ["@crossbleed/core", "@crossbleed/sample"],
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/bench/:file(.*\\.bin)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      { source: "/bench/worker.js", headers: [{ key: "Content-Security-Policy", value: BENCH_POLICY }] },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};
export default config;
