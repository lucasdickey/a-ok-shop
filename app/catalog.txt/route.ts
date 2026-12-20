import { buildTerminalCatalog, TERMINAL_HEADERS } from "@/app/lib/agent-docs";

// /catalog.txt: the shop as plain text, for terminals. middleware.ts serves it at / to curl, Wget, HTTPie
// and xh. Built on each request and sent with Cache-Control: no-store, so no CDN or proxy keeps a copy
// that could reach a browser at /.
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(buildTerminalCatalog(), { headers: TERMINAL_HEADERS });
}
