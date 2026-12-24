import type { NextConfig } from "next";

/** The demo runs code that visitors type. Its worker may load itself and nothing else: no fetch, no sockets, no other origins. */
const BENCH_POLICY = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'none'";

const PAGE_POLICY = `default-src 'self'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;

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
      // pages behind sign-in get a stricter policy from proxy.ts
      {
        source: "/((?!bench/|app|sign-in|join|api/).*)",
        headers: [{ key: "Content-Security-Policy", value: PAGE_POLICY }],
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
