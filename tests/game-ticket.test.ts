import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { POST as claimCode } from "@/app/api/discount/route";
import { POST as startRun } from "@/app/api/discount/ticket/route";
import {
  FASTEST_LOCAL_WIN_MS,
  FASTEST_WIN_MS,
  TICKET_MAX_AGE_MS,
  checkTicket,
  issueTicket,
  ticketSecret,
} from "@/app/lib/game-ticket";
import { releaseRateLimit, takeRateLimit } from "@/app/lib/kv";
import {
  COLS,
  PLAYER_STEP_MS,
  createGame,
  isWall,
  setDirection,
  update,
  type Direction,
  type GameState,
} from "@/app/modules/game/engine";
import { seededRandom } from "@/app/modules/game/debug";

// No Stripe key, no Redis, not on Vercel: the route makes mock codes and counts in memory.
delete process.env.STRIPE_SECRET_KEY;
delete process.env.REDIS_URL;
delete process.env.VERCEL;

const LIVE = "https://a-ok.ai/api/discount";
const LOCAL = "http://localhost:3000/api/discount";

function claim(body?: unknown, url = LIVE) {
  return claimCode(
    new NextRequest(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "203.0.113.7" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a plain request to the code route gets no code", async () => {
  for (const body of [undefined, {}, { ticket: "" }, { ticket: 42 }, "ticket"]) {
    const response = await claim(body);
    assert.equal(response.status, 403);
    const data = await response.json();
    assert.equal(data.code, undefined);
  }
});

test("a made-up or altered ticket gets no code", async () => {
  const real = issueTicket(ticketSecret(), Date.now() - 60_000);
  const [issued, id, signature] = real.split(".");
  const forged = [
    `${issued}.${id}.${"A".repeat(signature.length)}`,
    `${(Date.now() - 600_000).toString(36)}.${id}.${signature}`, // older start time, same signature
    issueTicket("some other secret", Date.now() - 60_000),
    `${issued}.${id}`,
  ];
  for (const ticket of forged) {
    const response = await claim({ ticket });
    assert.equal(response.status, 403, ticket);
    assert.equal((await response.json()).code, undefined);
  }
});

test("a ticket claimed sooner than an honest win takes, or after it expired, gets no code", async () => {
  const startResponse = await startRun();
  assert.equal(startResponse.status, 200);
  assert.equal(startResponse.headers.get("Cache-Control"), "no-store");
  const { ticket } = await startResponse.json();
  assert.equal(typeof ticket, "string");

  const tooSoon = await claim({ ticket });
  assert.equal(tooSoon.status, 403);
  assert.equal((await tooSoon.json()).code, undefined);

  const stale = issueTicket(ticketSecret(), Date.now() - TICKET_MAX_AGE_MS - 1000);
  assert.equal((await claim({ ticket: stale })).status, 403);
});

test("a real round's ticket gets one code, and only one", async () => {
  // Started a round 5 seconds ago, longer than the fastest honest win of 10 credits.
  const ticket = issueTicket(ticketSecret(), Date.now() - FASTEST_WIN_MS - 1000);
  const first = await claim({ ticket });
  assert.equal(first.status, 200);
  const data = await first.json();
  assert.match(data.code, /^AOK[0-9A-F]{12}$/);
  assert.equal(data.percentage, 25);

  const again = await claim({ ticket });
  assert.equal(again.status, 409);
  assert.equal((await again.json()).code, undefined);
});

test("the local dev game's quick 3-credit win gets its code; the live shop waits longer", async () => {
  const { ticket } = await (await startRun()).json();
  await sleep(FASTEST_LOCAL_WIN_MS + 100);
  // Too soon for 10 credits on the live shop (and that refusal doesn't use the ticket up)...
  assert.equal((await claim({ ticket }, LIVE)).status, 403);
  // ...but long enough for the 3-credit round a local server plays.
  const local = await claim({ ticket }, LOCAL);
  assert.equal(local.status, 200);
  assert.match((await local.json()).code, /^AOK/);

  // On Vercel, a request naming localhost doesn't get the shorter wait.
  process.env.VERCEL = "1";
  try {
    const { ticket: another } = await (await startRun()).json();
    await sleep(FASTEST_LOCAL_WIN_MS + 100);
    assert.equal((await claim({ ticket: another }, LOCAL)).status, 403);
  } finally {
    delete process.env.VERCEL;
  }
});

test("a use given back can be taken again", async () => {
  const key = `test:release:${Date.now()}`;
  // The code route's order when a code couldn't be made: take the ticket, give it back, retry.
  assert.equal(await takeRateLimit(key, 1, 60), true);
  await releaseRateLimit(key);
  assert.equal(await takeRateLimit(key, 1, 60), true);
  assert.equal(await takeRateLimit(key, 1, 60), false);
});

test("the game asks for a ticket each round and sends it with the win", () => {
  const game = readFileSync(path.join(process.cwd(), "app/modules/game/components/RunHumanRun.tsx"), "utf8");
  assert.match(game, /fetch\("\/api\/discount\/ticket", \{ method: "POST" \}\)/);
  assert.match(game, /gameRef\.current = game;\n    ticketRef\.current = requestTicket\(\);/);
  assert.match(game, /body: JSON\.stringify\(\{ ticket \}\)/);
});

// A bot the apes can't catch, always running the shortest way to the nearest credit, is faster than
// any player. Its fastest win over many boards must stay above the wait, or real winners get refused.
const MOVES: [Direction, number, number][] = [
  ["up", 0, -1],
  ["down", 0, 1],
  ["left", -1, 0],
  ["right", 1, 0],
];

function towardNearestCredit(game: GameState): Direction | null {
  const key = (x: number, y: number) => y * COLS + x;
  const start = game.player.pos;
  const firstMove = new Map<number, Direction | null>([[key(start.x, start.y), null]]);
  const credits = new Set(game.credits.map((c) => key(c.x, c.y)));
  const queue = [start];
  for (const cell of queue) {
    const move = firstMove.get(key(cell.x, cell.y)) ?? null;
    if (move && credits.has(key(cell.x, cell.y))) return move;
    for (const [direction, dx, dy] of MOVES) {
      if (isWall(cell.x + dx, cell.y + dy)) continue;
      const next = { x: (cell.x + dx + COLS) % COLS, y: cell.y + dy };
      if (firstMove.has(key(next.x, next.y))) continue;
      firstMove.set(key(next.x, next.y), move ?? direction);
      queue.push(next);
    }
  }
  return null;
}

function fastestBotWinMs(creditsToWin: number, boards: number): number {
  let fastest = Infinity;
  for (let seed = 1; seed <= boards; seed++) {
    const game = createGame(creditsToWin, seededRandom(seed));
    let elapsed = 0;
    while (game.phase !== "won") {
      game.invulnerableMs = Number.MAX_SAFE_INTEGER;
      const direction = towardNearestCredit(game);
      if (direction) setDirection(game, direction);
      update(game, PLAYER_STEP_MS);
      elapsed += PLAYER_STEP_MS;
      assert.ok(elapsed < 120_000, `the bot never won board ${seed}`);
    }
    fastest = Math.min(fastest, elapsed);
  }
  return fastest;
}

test("no honest win comes sooner than the wait", () => {
  assert.ok(fastestBotWinMs(10, 600) > FASTEST_WIN_MS * 1.25);
  assert.ok(fastestBotWinMs(3, 600) >= FASTEST_LOCAL_WIN_MS);
  // The ticket is issued when the round starts, before the first move, so this holds for its age.
  assert.equal(checkTicket(issueTicket("s", 0), "s", FASTEST_WIN_MS, FASTEST_WIN_MS - 1).ok, false);
  assert.equal(checkTicket(issueTicket("s", 0), "s", FASTEST_WIN_MS, FASTEST_WIN_MS).ok, true);
});
