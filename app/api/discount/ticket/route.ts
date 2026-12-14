import { NextResponse } from "next/server";
import { issueTicket, ticketSecret } from "@/app/lib/game-ticket";

// Run, Human, Run! asks for a ticket as each round starts; winning sends it back to
// /api/discount for the code. A ticket costs nothing to make and holds no state.
export async function POST() {
  return NextResponse.json(
    { ticket: issueTicket(ticketSecret()) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
