"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { track } from "@/app/lib/analytics";
import { DebugRecorder, frameStep, type InputSource } from "../debug";
import DebugPanel, { type DebugStats } from "./DebugPanel";
import {
  COLS,
  PLAYER_STEP_MS,
  POWER_WARNING_MS,
  ROWS,
  START_LIVES,
  apePosition,
  apeStepMs,
  createGame,
  isWall,
  playerPosition,
  setDirection,
  update,
  type Direction,
  type GameState,
  type Phase,
  type Point,
} from "../engine";

const CELL = 32;
const WIDTH = COLS * CELL;
const HEIGHT = ROWS * CELL;
// How far a finger travels before it counts as a swipe.
const SWIPE_PX = 24;
// The receipt opens where the direction pad was. Taps meant for the pad mustn't start a new round and hide the code,
// so Play again waits this long, and after a win it waits until there has been no tap for this long.
const LATE_TAP_MS = 800;

// Club Receipt colors (tailwind.config.js `club`).
const COLOR = {
  field: "#3155D9",
  wall: "#F4EB4A",
  ink: "#22221E",
  paper: "#F7F3DF",
  gold: "#F8BD2B",
  red: "#C52224",
  grass: "#2E9E4F",
};

const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
};

/** 3 credits on a local dev server (to test the reward quickly), 10 everywhere else. */
function creditsToWin(): number {
  const { hostname, port } = window.location;
  return hostname === "localhost" && port.startsWith("3") ? 3 : 10;
}

/** ?debug=1 records rounds for replay and shows timing numbers. */
const isDebug = () => new URLSearchParams(window.location.search).get("debug") === "1";

type Hud = { credits: number; lives: number; powerSeconds: number; phase: Phase };
const hudOf = (game: GameState): Hud => ({
  credits: game.creditsCollected,
  lives: game.lives,
  powerSeconds: Math.ceil(game.powerMs / 1000),
  phase: game.phase,
});
const sameHud = (a: Hud, b: Hud) =>
  a.credits === b.credits && a.lives === b.lives && a.powerSeconds === b.powerSeconds && a.phase === b.phase;

/** The maze never changes, so draw it once. */
function drawMaze(): HTMLCanvasElement {
  const maze = document.createElement("canvas");
  maze.width = WIDTH;
  maze.height = HEIGHT;
  const ctx = maze.getContext("2d");
  if (!ctx) return maze;
  ctx.fillStyle = COLOR.field;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = COLOR.wall;
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = 2;
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (!isWall(x, y)) continue;
      const left = x * CELL;
      const top = y * CELL;
      ctx.fillRect(left, top, CELL, CELL);
      // Ink only the edges that face the floor, so walls read as one shape.
      ctx.beginPath();
      if (y > 0 && !isWall(x, y - 1)) ctx.moveTo(left, top + 1), ctx.lineTo(left + CELL, top + 1);
      if (y < ROWS - 1 && !isWall(x, y + 1)) ctx.moveTo(left, top + CELL - 1), ctx.lineTo(left + CELL, top + CELL - 1);
      if (x > 0 && !isWall(x - 1, y)) ctx.moveTo(left + 1, top), ctx.lineTo(left + 1, top + CELL);
      if (x < COLS - 1 && !isWall(x + 1, y)) ctx.moveTo(left + CELL - 1, top), ctx.lineTo(left + CELL - 1, top + CELL);
      ctx.stroke();
    }
  }
  return maze;
}

function drawCredit(ctx: CanvasRenderingContext2D, cell: Point) {
  const cx = cell.x * CELL + CELL / 2;
  const cy = cell.y * CELL + CELL / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 9, 0, Math.PI * 2);
  ctx.fillStyle = COLOR.gold;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = COLOR.ink;
  ctx.stroke();
  ctx.fillStyle = COLOR.ink;
  ctx.font = "bold 11px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("U", cx, cy + 1);
}

/** A Touch Grass pellet: a tuft of three blades that sways. */
function drawPellet(ctx: CanvasRenderingContext2D, cell: Point, now: number) {
  const cx = cell.x * CELL + CELL / 2;
  const base = cell.y * CELL + CELL - 7;
  const sway = Math.sin(now / 250) * 2;
  ctx.fillStyle = COLOR.grass;
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  for (const [offset, height] of [
    [-6, 14],
    [0, 19],
    [6, 14],
  ]) {
    ctx.beginPath();
    ctx.moveTo(cx + offset - 4, base);
    ctx.lineTo(cx + offset + sway, base - height);
    ctx.lineTo(cx + offset + 4, base);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

function drawPlayer(ctx: CanvasRenderingContext2D, game: GameState, now: number) {
  const { player } = game;
  // Blink while protected after a respawn.
  if (game.invulnerableMs > 0 && Math.floor(now / 120) % 2 === 0) return;
  const at = playerPosition(game);
  const cx = at.x * CELL + CELL / 2;
  const cy = at.y * CELL + CELL / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 12, 0, Math.PI * 2);
  ctx.fillStyle = COLOR.paper;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = COLOR.ink;
  ctx.stroke();
  // Eyes look where the human is heading.
  const look = { x: player.dir.x * 2, y: player.dir.y * 2 };
  ctx.fillStyle = COLOR.ink;
  ctx.beginPath();
  ctx.arc(cx - 4 + look.x, cy - 3 + look.y, 2, 0, Math.PI * 2);
  ctx.arc(cx + 4 + look.x, cy - 3 + look.y, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx + look.x, cy + 3 + look.y, 4, 0, Math.PI);
  ctx.stroke();
}

function drawApes(ctx: CanvasRenderingContext2D, game: GameState, now: number) {
  // In the last seconds of Touch Grass, frightened apes flash back to red as a warning.
  const warning = game.powerMs > 0 && game.powerMs < POWER_WARNING_MS && Math.floor(now / 200) % 2 === 0;
  for (const ape of game.apes) {
    if (ape.respawnMs > 0) continue;
    const at = apePosition(game, ape);
    const left = at.x * CELL + 4;
    const top = at.y * CELL + 4;
    const size = CELL - 8;
    const scared = ape.frightened && !warning;
    ctx.lineWidth = 2;
    ctx.strokeStyle = COLOR.ink;
    ctx.fillStyle = scared ? COLOR.paper : COLOR.red;
    // Ears, then head.
    ctx.fillRect(left - 4, top + 6, 5, 8);
    ctx.strokeRect(left - 4, top + 6, 5, 8);
    ctx.fillRect(left + size - 1, top + 6, 5, 8);
    ctx.strokeRect(left + size - 1, top + 6, 5, 8);
    ctx.fillRect(left, top, size, size);
    ctx.strokeRect(left, top, size, size);
    // Muzzle, eyes and pupils (looking where the ape is heading).
    ctx.fillStyle = scared ? COLOR.field : COLOR.paper;
    ctx.fillRect(left + 5, top + 13, size - 10, 8);
    ctx.fillRect(left + 4, top + 5, 6, 6);
    ctx.fillRect(left + size - 10, top + 5, 6, 6);
    ctx.fillStyle = COLOR.ink;
    const px = Math.max(0, ape.dir.x) * 2 + (ape.dir.x === 0 ? 1 : 0);
    const py = Math.max(0, ape.dir.y) * 2 + (ape.dir.y === 0 ? 1 : 0);
    ctx.fillRect(left + 5 + px, top + 6 + py, 3, 3);
    ctx.fillRect(left + size - 9 + px, top + 6 + py, 3, 3);
  }
}

function draw(ctx: CanvasRenderingContext2D, maze: HTMLCanvasElement, game: GameState, now: number) {
  ctx.drawImage(maze, 0, 0);
  for (const credit of game.credits) drawCredit(ctx, credit);
  for (const pellet of game.pellets) drawPellet(ctx, pellet, now);
  drawApes(ctx, game, now);
  drawPlayer(ctx, game, now);
}

type Reward = { status: "idle" | "loading" | "ready" | "error"; code: string; error: string };
const NO_REWARD: Reward = { status: "idle", code: "", error: "" };

/** The server's run ticket for a round (app/lib/game-ticket.ts); the win sends it back for the code. */
async function requestTicket(): Promise<string | null> {
  try {
    const response = await fetch("/api/discount/ticket", { method: "POST" });
    const data = await response.json().catch(() => ({}));
    return response.ok && typeof data.ticket === "string" ? data.ticket : null;
  } catch {
    return null;
  }
}

// The codes won since the page was opened, newest first. They are kept here and not in the game's state, so that they
// outlast a round and the game's pop-up. Keep them out of cookies and browser storage: the privacy page says what the shop stores.
let wonCodes: readonly string[] = [];
const wonCodesWatchers = new Set<() => void>();
const readWonCodes = () => wonCodes;
function watchWonCodes(onChange: () => void) {
  wonCodesWatchers.add(onChange);
  return () => {
    wonCodesWatchers.delete(onChange);
  };
}
function keepCode(code: string) {
  wonCodes = [code, ...wonCodes];
  wonCodesWatchers.forEach((onChange) => onChange());
}

/** A code with what it's good for and Copy code. */
function PrintedCode({ code }: { code: string }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "selected">("idle");
  const codeRef = useRef<HTMLElement>(null);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState("copied");
      // Only "Copied" goes away by itself: a press refused meanwhile keeps its "Copy it by hand".
      setTimeout(() => setCopyState((now) => (now === "copied" ? "idle" : now)), 2000);
    } catch (error) {
      console.error("Failed to copy discount code:", error);
      // Select the code instead, so the winner can copy it by hand (as app/agents/CopyPrompt.tsx does).
      if (codeRef.current) window.getSelection()?.selectAllChildren(codeRef.current);
      setCopyState("selected");
    }
  };

  return (
    <div className="mb-3 mt-2 sideways:mt-0">
      {/* ph-no-capture keeps the code out of PostHog's automatic click capture. */}
      <code ref={codeRef} className="ph-no-capture block break-all text-center font-mono text-lg tracking-widest">
        {code}
      </code>
      <p className="mt-1 text-center text-xs sideways:mt-0" data-testid="code-limits">
        Enter it on the payment page. Works once, within 30 days.
      </p>
      <button type="button" onClick={copyCode} className="btn btn-primary mt-3 w-full sideways:mt-1 justify-between">
        {{ idle: "Copy code", copied: "Copied", selected: "Copy it by hand" }[copyState]} <span aria-hidden="true">⧉</span>
      </button>
      {/* For screen readers. The button says it to everyone else: a short phone has no room for another line. */}
      <p className="sr-only" role="status">
        {copyState === "selected" ? "Couldn't copy it. The code is selected: copy it by hand." : null}
      </p>
    </div>
  );
}

/** The codes won so far, for the start card. Both halves sit side by side where there is room, as on a phone held sideways. */
function KeptCodes({ codes }: { codes: readonly string[] }) {
  const several = codes.length > 1;
  return (
    <div className="receipt-slip mb-8 flex flex-wrap items-center gap-x-8 text-dark sideways:p-3">
      <div className="flex-1 basis-48">
        <p className="flex items-baseline justify-between font-bold">
          <span>{several ? "Your codes" : "Your code"}</span>
          <span className="display-heading text-3xl text-primary">25% off</span>
        </p>
        <p className="text-xs">
          Copy {several ? "them" : "it"} now: this page forgets {several ? "them" : "it"} once closed or reloaded.
        </p>
      </div>
      <div className="flex-[3] basis-48">
        {codes.map((code) => (
          <PrintedCode key={code} code={code} />
        ))}
      </div>
    </div>
  );
}

/** The prize's line on the receipt that ends a round. */
function PrizeLine({ label }: { label: string }) {
  return (
    <p className="mt-4 flex items-baseline justify-between border-t-2 sideways:mt-2 border-dashed border-dark pt-3 font-bold sideways:pt-2">
      <span>{label}</span>
      <span className="display-heading text-3xl text-primary">25% off</span>
    </p>
  );
}

/** Run, Human, Run!: collect UBI credits, dodge the agents, win 25% off. */
export default function RunHumanRun() {
  const [target] = useState(creditsToWin);
  const [playing, setPlaying] = useState(false);
  const [hud, setHud] = useState<Hud>({ credits: 0, lives: START_LIVES, powerSeconds: 0, phase: "ready" });
  const [reward, setReward] = useState<Reward>(NO_REWARD);
  const keptCodes = useSyncExternalStore(watchWonCodes, readWonCodes);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<GameState | null>(null);
  const ticketRef = useRef<Promise<string | null>>(Promise.resolve(null)); // this round's run ticket
  const swipeFrom = useRef<Point | null>(null);
  const quietMs = useRef(0); // how long the receipt has been up, after a win without a tap
  const startedAtScroll = useRef<number | null>(null); // where the page stood when Start was pressed
  const [recorder] = useState(() => (isDebug() ? new DebugRecorder() : null));
  const recentFrames = useRef<number[]>([]); // raw frame lengths, newest last (debug only)
  const pausedRef = useRef(false); // debug only: frozen while a mark's note is written
  const [markPrompt, setMarkPrompt] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const claimReward = useCallback(async () => {
    setReward({ status: "loading", code: "", error: "" });
    try {
      const ticket = await ticketRef.current;
      if (!ticket) throw new Error("Lost touch with the shop when this round started, so it can't print a code.");
      const response = await fetch("/api/discount", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.code !== "string") {
        throw new Error(typeof data.error === "string" ? data.error : "Couldn't print your code. Try again.");
      }
      keepCode(data.code);
      setReward({ status: "ready", code: data.code, error: "" });
      track("discount_code_issued", {});
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Couldn't print your code. Try again.";
      track("discount_code_failed", { reason });
      setReward({ status: "error", code: "", error: reason });
    }
  }, []);

  const newRound = useCallback(() => {
    const game = createGame(target, recorder ? recorder.startRound(target) : Math.random);
    gameRef.current = game;
    ticketRef.current = requestTicket();
    pausedRef.current = false;
    setMarkPrompt(null);
    setHud(hudOf(game));
  }, [target, recorder]);

  const steer = useCallback(
    (direction: Direction, source: InputSource) => {
      const game = gameRef.current;
      if (!game || pausedRef.current) return;
      recorder?.input(direction, source);
      setDirection(game, direction);
    },
    [recorder]
  );

  // Marking pauses the round until the note is saved, so the moment can be described while it's on screen.
  const markMoment = useCallback(() => {
    const game = gameRef.current;
    if (!recorder || !game || pausedRef.current) return;
    pausedRef.current = true;
    setNoteDraft("");
    setMarkPrompt(recorder.mark(game));
  }, [recorder]);

  const resumeFromMark = (note: string) => {
    recorder?.noteLastMark(note);
    pausedRef.current = false;
    setMarkPrompt(null);
  };

  const readStats = useCallback((): DebugStats => {
    const frames = recentFrames.current;
    const lastSecond: number[] = [];
    for (let i = frames.length - 1, total = 0; i >= 0 && total < 1000; i--) {
      lastSecond.push(frames[i]);
      total += frames[i];
    }
    const game = gameRef.current;
    const ape = game?.apes.find((a) => a.respawnMs === 0);
    const round = recorder?.rounds[recorder.rounds.length - 1];
    return {
      fps: lastSecond.length,
      frameMs: frames[frames.length - 1] ?? 0,
      worstMs: lastSecond.length > 0 ? Math.max(...lastSecond) : 0,
      playerStepMs: PLAYER_STEP_MS,
      apeStepMs: game && ape ? apeStepMs(game, ape) : null,
      frames: round?.frameMs.length ?? 0,
      inputs: round?.inputs.length ?? 0,
      marks: recorder?.rounds.reduce((sum, r) => sum + r.marks.length, 0) ?? 0,
      rounds: recorder?.rounds.length ?? 0,
    };
  }, [recorder]);

  const downloadLog = useCallback(
    (notes: string) => {
      if (!recorder) return;
      const log = recorder.toLog(notes, canvasRef.current);
      const url = URL.createObjectURL(new Blob([JSON.stringify(log)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `run-human-run-debug-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      link.click();
      URL.revokeObjectURL(url);
    },
    [recorder]
  );

  // Swipes steer as soon as the finger has moved far enough, so one long
  // drag can turn several corners.
  const onSwipeStart = (event: React.PointerEvent) => {
    swipeFrom.current = { x: event.clientX, y: event.clientY };
  };
  const onSwipeMove = (event: React.PointerEvent) => {
    const from = swipeFrom.current;
    if (!from) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_PX) return;
    steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up", "swipe");
    swipeFrom.current = { x: event.clientX, y: event.clientY };
  };
  const onSwipeEnd = () => {
    swipeFrom.current = null;
  };

  /** Is this tap too soon after the end? After a win the wait then starts again; a loss has no code to lose. */
  const isLateTap = () => {
    if (quietMs.current >= LATE_TAP_MS) return false;
    if (gameRef.current?.phase === "won") quietMs.current = 0;
    return true;
  };
  const playAgain = () => {
    if (!isLateTap()) newRound();
  };

  const start = () => {
    startedAtScroll.current = window.scrollY;
    newRound();
    setPlaying(true);
  };

  // The start card leaves the page during play, so the page gets shorter and the browser moves it. After
  // Quit, go back to where Start was pressed: on /game, phones ended up at the mailing-list form.
  useLayoutEffect(() => {
    if (playing || startedAtScroll.current === null) return;
    window.scrollTo(0, startedAtScroll.current);
    startedAtScroll.current = null;
  }, [playing]);

  // The game loop: runs while the board is on screen.
  useEffect(() => {
    if (!playing) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    // Draw at the screen's pixel density so the board stays sharp.
    const scale = window.devicePixelRatio || 1;
    canvas.width = WIDTH * scale;
    canvas.height = HEIGHT * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const maze = drawMaze();

    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const game = gameRef.current;
      if (game && pausedRef.current) {
        // Frozen for a debug note: draw, but don't advance or record.
        draw(ctx, maze, game, now);
      } else if (game) {
        const raw = now - last;
        const events = update(game, frameStep(raw));
        // No frame counts for much: taps made while the page is stuck all arrive after it, as if after a pause.
        quietMs.current += Math.min(raw, LATE_TAP_MS / 4);
        if (recorder) {
          recorder.frame(raw, events, game);
          recentFrames.current.push(raw);
          if (recentFrames.current.length > 240) recentFrames.current.shift();
        }
        if (events.includes("won") || events.includes("lost")) quietMs.current = 0;
        if (events.includes("won")) {
          track("game_won", { tokens_collected: game.creditsCollected });
          claimReward();
        }
        draw(ctx, maze, game, now);
        const next = hudOf(game);
        setHud((current) => (sameHud(current, next) ? current : next));
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const onKeyDown = (event: KeyboardEvent) => {
      const game = gameRef.current;
      if (!game) return;
      // Typing debug notes shouldn't steer (WASD) or mark.
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
      const direction = KEY_DIRECTIONS[event.code];
      if (direction) {
        event.preventDefault(); // keep arrows from scrolling the page
        steer(direction, "key");
        return;
      }
      if (recorder && event.code === "KeyB") {
        event.preventDefault(); // so the b doesn't land in the note box
        markMoment();
        return;
      }
      const ended = game.phase === "won" || game.phase === "lost";
      if (ended && event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        newRound();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    // Keep the page behind the board from scrolling.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [playing, claimReward, newRound, steer, markMoment, recorder]);

  const debugPanel = recorder && <DebugPanel read={readStats} onMark={markMoment} onDownload={downloadLog} />;

  if (!playing) {
    return (
      <div className="border-2 border-dark bg-club-blue p-5 text-club-paper shadow-hard sideways:!pt-4 sm:p-8">
        {/* First on the card, so a short phone shows it without a scroll. */}
        {keptCodes.length > 0 && <KeptCodes codes={keptCodes} />}
        <div className="flex flex-col gap-6 sideways:flex-row sideways:items-center sm:flex-row sm:items-center sm:gap-8">
          {/* Smaller on the shortest phones, to leave room for the prize in the sentence below. */}
          <div className="w-[96px] shrink-0 -rotate-6 border-2 border-dark shadow-hard sideways:!w-[96px] sm:w-[150px] max-sm:[@media(max-height:600px)]:w-[60px]">
            <Image src="/images/a-ok-8bit-retro.png" alt="Pixel-art A-OK ape" width={160} height={160} />
          </div>
          <div>
            <p className="micro sideways:hidden">Bonus item / a little detour</p>
            <h2 className="display-heading my-3 text-[44px] sideways:my-2 sideways:!text-[44px] sm:text-[64px]">
              Touch grass.
              <br />
              Or dodge agents.
            </h2>
            {/* The prize is named here because the Prize line below is out of sight on short phones. */}
            <p className="text-sm">
              The apes are on the keys. Grab {target} credits, get <b>25% off one order</b>.
            </p>
          </div>
        </div>

        <div className="receipt-slip mt-8 text-dark">
          <p className="micro border-b border-dashed border-dark pb-3 text-center">How to play</p>
          <p className="receipt-line">
            <span>Move</span>
            <span className="text-right">Arrow keys, WASD or swipe</span>
          </p>
          <p className="receipt-line">
            <span>Collect</span>
            <span className="text-right">{target} UBI credits</span>
          </p>
          <p className="receipt-line">
            <span>Touch grass</span>
            <span className="text-right">Agents turn tail. Catch them.</span>
          </p>
          <p className="receipt-line">
            <span>Lives</span>
            <span>{START_LIVES}</span>
          </p>
          <p className="mt-4 flex justify-between border-t-2 border-dashed border-dark pt-3 font-bold">
            <span>Prize</span>
            <span>25% off</span>
          </p>
          {/* The code's limits, as app/api/discount/route.ts sets them (tests/game-short-phones.test.ts compares). */}
          <p className="mt-2 text-xs" data-testid="code-limits">
            One code per win. It works once, on one order, within 30 days. Up to 3 a day per connection, 200 a day in all.
          </p>
        </div>

        {/* Stays at the foot of the screen (or the game modal) while a card too tall for it scrolls behind.
            One pixel past the edge: Safari rounds, and a hairline of the rules showed below it. */}
        <div className="sticky -bottom-px -mx-5 -mb-5 mt-7 bg-club-blue px-5 pb-5 pt-3 sm:-mx-8 sm:-mb-8 sm:px-8 sm:pb-8">
          <button type="button" onClick={start} className="btn btn-secondary min-h-[52px] w-full justify-between sm:w-auto">
            Start running <span aria-hidden="true">↗</span>
          </button>
        </div>
        {debugPanel}
      </div>
    );
  }

  const ended = hud.phase === "won" || hud.phase === "lost";

  return (
    // On a sideways phone the board has the left side to itself, with the ticker above the direction pad on the right.
    <div className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-club-blue-dark/95 p-3 sideways:grid sideways:grid-cols-[1fr_auto] sideways:grid-rows-[auto_1fr] sideways:!p-2 sm:p-6">
      {/* The ticker: credits, lives and Touch Grass time. */}
      <div className="micro flex w-full max-w-[800px] items-center gap-4 border-2 border-dark bg-club-red px-3 py-1 text-club-paper sideways:col-start-2 sideways:w-[184px] sideways:flex-wrap sideways:!gap-x-4 sideways:!gap-y-0 sm:gap-6">
        <span>
          UBI credits <b className="text-base">{String(hud.credits).padStart(2, "0")}/{target}</b>
        </span>
        <span aria-label={`${hud.lives} lives left`}>
          Lives{" "}
          <b className="text-base tracking-widest" aria-hidden="true">
            {"●".repeat(hud.lives)}
            {"○".repeat(Math.max(0, START_LIVES - hud.lives))}
          </b>
        </span>
        {hud.powerSeconds > 0 && (
          <span className="text-club-yellow sideways:order-last">
            {/* Lowercase s: the uppercase micro font makes "7S" read as 75. */}
            Touch grass <b className="text-base normal-case">{hud.powerSeconds}s</b>
          </span>
        )}
        <button
          type="button"
          onClick={() => {
            recorder?.quit();
            pausedRef.current = false;
            setMarkPrompt(null);
            setPlaying(false);
          }}
          className="ml-auto min-h-[36px] border-2 border-dark bg-club-paper px-3 font-semibold text-dark shadow-hard-sm"
        >
          Quit
        </button>
      </div>

      <div
        className="relative flex min-h-0 w-full max-w-[800px] flex-1 touch-none items-center justify-center sideways:col-start-1 sideways:row-span-2 sideways:row-start-1 sideways:h-full"
        onPointerDown={onSwipeStart}
        onPointerMove={onSwipeMove}
        onPointerUp={onSwipeEnd}
        onPointerCancel={onSwipeEnd}
      >
        <canvas
          ref={canvasRef}
          width={WIDTH}
          height={HEIGHT}
          className="block h-auto max-h-full w-auto max-w-full border-2 border-dark shadow-hard"
          role="img"
          aria-label={`Run, Human, Run! game board. ${hud.credits} of ${target} credits, ${hud.lives} lives left.`}
        />

        {hud.phase === "ready" && (
          // At the top of the play area: above the board, or over its solid top wall.
          <p className="micro pointer-events-none absolute left-1/2 top-1 -translate-x-1/2 whitespace-nowrap border-2 border-dark bg-club-yellow px-3 py-1 text-dark shadow-hard-sm">
            Arrow key or swipe to run
          </p>
        )}

        {markPrompt !== null && (
          <form
            className="absolute inset-0 z-10 flex items-center justify-center bg-club-blue-dark/50 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              resumeFromMark(noteDraft);
            }}
          >
            <div className="receipt-slip w-full max-w-sm text-dark">
              <p className="micro border-b border-dashed border-dark pb-2 text-center">Paused · Mark #{markPrompt}</p>
              <label htmlFor="mark-note" className="mt-3 block text-sm font-semibold">
                What felt off?
              </label>
              <input
                id="mark-note"
                autoFocus
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  // Resume. preventDefault tells the game modal (which closes on Escape) to stay open.
                  event.preventDefault();
                  resumeFromMark(noteDraft);
                }}
                placeholder="e.g. pressed up at the corner, didn't turn"
                className="mt-2 w-full border-2 border-dark bg-club-slip px-2 py-2 text-sm"
              />
              <button type="submit" className="btn btn-primary mt-3 w-full justify-between">
                Save and resume <span aria-hidden="true">↵</span>
              </button>
              <p className="micro mt-2 text-center">Enter saves · Esc resumes</p>
            </div>
          </form>
        )}

        {ended && (
          // m-auto on the receipt, not items-center here: centered that way, a receipt too tall for a phone loses its top.
          // Late taps can land anywhere on it: the receipt moves when the code arrives. A finger that scrolls it sends no pointerup.
          <div className="absolute inset-0 flex overflow-auto bg-club-blue-dark/60 p-2 sideways:!p-2 sm:p-4" onPointerUp={isLateTap}>
            <div className="receipt-slip m-auto w-full max-w-sm text-dark sideways:p-3" role="dialog" aria-modal="false" aria-labelledby="run-result">
              <p className="micro border-b border-dashed border-dark pb-3 text-center sideways:hidden">A–OK · UBI credit receipt</p>
              <h3 id="run-result" className="display-heading mt-4 text-[40px] sideways:mt-0 sideways:!text-4xl sm:text-5xl">
                {hud.phase === "won" ? "You got out." : "Caught."}
              </h3>
              {/* The prize, its code and Copy code come first, so a short phone shows them without a scroll. */}
              {hud.phase === "won" ? (
                <>
                  <PrizeLine label="Prize" />
                  {reward.status === "ready" && <PrintedCode key={reward.code} code={reward.code} />}
                  {reward.status === "loading" && <p className="micro mt-4 text-center">Printing your code…</p>}
                  {reward.status === "error" && (
                    <div className="mt-4">
                      <p className="text-sm text-primary" role="alert">
                        {reward.error}
                      </p>
                      <button type="button" onClick={claimReward} className="btn btn-primary mt-3 w-full justify-between">
                        Try again <span aria-hidden="true">↻</span>
                      </button>
                    </div>
                  )}
                </>
              ) : keptCodes.length > 0 ? null : ( // no "Void" beside a code that is still good
                <p
                  className="display-heading pointer-events-none absolute right-4 top-10 rotate-12 border-4 border-primary px-3 py-1 text-4xl text-primary"
                  aria-hidden="true"
                >
                  Void
                </p>
              )}
              {/* This round printed no code, but an earlier one did. */}
              {(hud.phase === "lost" || reward.status === "error") && keptCodes.length > 0 && (
                <>
                  <PrizeLine label={keptCodes.length > 1 ? "Your codes" : "Your code"} />
                  {keptCodes.map((code) => (
                    <PrintedCode key={code} code={code} />
                  ))}
                </>
              )}

              <p className="receipt-line">
                <span>UBI credits</span>
                <span>
                  {hud.credits}/{target}
                </span>
              </p>
              <p className="receipt-line">
                <span>Lives left</span>
                <span>{hud.lives}</span>
              </p>

              {reward.status === "ready" && hud.phase === "won" && <div className="barcode mt-4 h-10 w-full" aria-hidden="true" />}

              <button type="button" onClick={playAgain} className="btn btn-outline mt-3 w-full justify-between">
                {hud.phase === "won" ? "Play again" : "Run it back"} <span aria-hidden="true">↺</span>
              </button>
              <p className="micro mt-3 text-center">or press space</p>
            </div>
          </div>
        )}
      </div>

      {/* D-pad for touch screens. pointerdown, not click, so a tap turns at once.
          Hidden once a round ends: it steers nothing then, and the receipt needs the room. */}
      <div className={`hidden shrink-0 grid-cols-3 gap-2 sideways:col-start-2 sideways:row-start-2 sideways:self-end ${ended ? "" : "[@media(pointer:coarse)]:grid"}`} aria-label="Direction pad">
        {(
          [
            ["up", "↑", "col-start-2"],
            ["left", "←", "col-start-1 row-start-2"],
            ["right", "→", "col-start-3 row-start-2"],
            ["down", "↓", "col-start-2 row-start-3 sideways:row-start-2"],
          ] as const
        ).map(([direction, arrow, place]) => (
          <button
            key={direction}
            type="button"
            aria-label={`Move ${direction}`}
            onPointerDown={(event) => {
              event.preventDefault();
              steer(direction, "pad");
            }}
            className={`${place} flex h-14 w-14 touch-none sideways:h-[clamp(44px,17dvh,56px)] select-none items-center justify-center border-2 border-dark bg-club-yellow text-2xl font-bold text-dark shadow-hard-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none`}
          >
            {arrow}
          </button>
        ))}
      </div>
      {debugPanel}
    </div>
  );
}
