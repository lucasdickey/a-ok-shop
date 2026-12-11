import { MARKDOWN_HEADERS } from "@/app/lib/agent-docs";
import { buildAgentsGuide } from "@/app/lib/agents-page";

// /agents.md: the guide the "Send your agent" prompt points an AI agent to (app/lib/agents-page.ts).
// Rebuilt hourly, so its Christmas line changes within an hour of the shop's own.
export const revalidate = 3600;

export function GET() {
  return new Response(buildAgentsGuide(new Date()), { headers: MARKDOWN_HEADERS });
}
