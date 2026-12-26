import { MARKDOWN_HEADERS } from "@/app/lib/agent-docs";
import { buildAgentsGuide } from "@/app/lib/agents-page";

// /agents.md: the guide the "Send your agent" prompt points an AI agent to (app/lib/agents-page.ts).
// Written for each request, so its Christmas line changes with the shop's own. An hourly copy didn't: the
// first reader after a quiet spell got the old one, however old, and could read of Christmas in January.
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(buildAgentsGuide(new Date()), { headers: MARKDOWN_HEADERS });
}
