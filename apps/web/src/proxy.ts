import { type NextRequest, NextResponse } from "next/server";

/** Pages behind sign-in show names that came from somebody's code, so only scripts carrying this request's number may run. */
const THEME = "'sha256-aU6ve05TVE79f7xu1WNJIcj8ZSaV4m7S5/6nwxb6By4='";
export function proxy(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";
  const policy = `default-src 'self'; script-src 'nonce-${nonce}' ${THEME} 'strict-dynamic'${dev}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", policy);
  return res;
}
export const config = { matcher: ["/app/:path*", "/app", "/sign-in", "/join/:path*"] };
