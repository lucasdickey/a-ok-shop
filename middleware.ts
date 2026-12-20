import { NextResponse, type NextRequest } from "next/server";

/*
 * `curl -L a-ok.ai`: the home page for terminals. A request for / from a terminal client is rewritten to
 * /catalog.txt, the shop as plain text (buildTerminalCatalog in app/lib/agent-docs.ts). Everyone else,
 * browsers, Googlebot and every other crawler included, gets the home page exactly as before.
 *
 * Only clear terminal clients count: a User-Agent that starts with curl/, Wget/, HTTPie/ or xh/, with no
 * Accept header asking for HTML (so `curl -H 'Accept: text/html' a-ok.ai` still gets the page). When in
 * doubt, the normal page.
 *
 * Caching: on Vercel this runs before the CDN cache is checked, on / only (the matcher), so a browser's
 * request never reaches /catalog.txt. The text itself is sent with Cache-Control: no-store and
 * Vary: User-Agent, Accept, so no cache anywhere keeps it to hand to someone else.
 */

const TERMINAL_CLIENT = /^(curl|wget|httpie|xh)\//i;

/** True for a terminal client that didn't ask for HTML. */
export function isTerminalRequest(userAgent: string | null, accept: string | null): boolean {
  if (!userAgent || !TERMINAL_CLIENT.test(userAgent.trim())) return false;
  return !(accept ?? "").toLowerCase().includes("text/html");
}

export function middleware(request: NextRequest) {
  if (isTerminalRequest(request.headers.get("user-agent"), request.headers.get("accept"))) {
    return NextResponse.rewrite(new URL("/catalog.txt", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: "/" };
