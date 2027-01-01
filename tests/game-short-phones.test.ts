/*
 * The game on a short phone. Its pop-up once lost the top of its card, with "Start running" out of sight below, and
 * on the game's own page Quit left people down at the mailing-list form. The receipt that holds a winner's code lost
 * its top the same way. On a phone held sideways, the direction pad once left the board 4 pixels wide.
 * This runs the real components in Chrome.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import ts from "typescript";

// The game's files, by the names they import each other under.
const FILES = {
  "./GameModal": "app/components/game/GameModal.tsx",
  "./GamePlayer": "app/modules/game/components/RunHumanRun.tsx", // GamePlayer only loads this one later
  "./DebugPanel": "app/modules/game/components/DebugPanel.tsx",
  "../debug": "app/modules/game/debug.ts",
  "../engine": "app/modules/game/engine.ts",
  "./engine": "app/modules/game/engine.ts",
};

type Shown = { startShown: boolean; prize: string; prizeShown: boolean; limits: string; cardTop: number; scroll: number };
type Popup = { opened: Shown; quit: Shown; focus: string; closed: boolean; focusAfter: string };
type Page = { before: Shown; playing: boolean; quit: Shown };

type Play = { board: number[]; boardShown: boolean; arrows: Record<string, { size: number; shown: boolean }> };
type Won = { padBefore: boolean; padAfter: boolean; top: number; code: string; codeShown: boolean; copyShown: boolean; limits: string; limitsShown: boolean };
type Refused = { before: string; spoken: string; label: string; labelShown: boolean; selected: string; codeShown: boolean };
type Win = { play: Play; won: Won; refused: Refused };
type Late = { lostAfter: number; again: boolean };
type Kept = { codes: string[]; newestShown: boolean; copyShown: boolean; startShown: boolean; stamp: boolean };
type Keep = Record<"neverWon" | "lostFirst" | "quit" | "reopened" | "lostAfter" | "refusedCode" | "lateCode" | "wonTwice", Kept> & {
  hidden: boolean; // from PostHog, every code on the start card
  copied: string;
  thenRefused: string;
  twoSecondsOn: string;
  stored: string;
};
type Walk = "popup" | "page" | "win" | "late" | "keep";

/** Runs inside each phone-sized frame, so it can use nothing from this file. Presses as a person would and reports. */
async function walk(name: Walk) {
  const { React, ReactDOM } = window as any;
  const load = (window as any).load;
  const h = React.createElement;
  const Game = load("./GamePlayer").default;
  const root = document.body.appendChild(document.createElement("div"));
  const mailingList = Array.from({ length: 30 }, (_, i) => h("p", { key: i, className: "p-4" }, `Mailing list ${i}`));
  ReactDOM.createRoot(root).render(
    name !== "page"
      ? h("div", null, h("a", { href: "/game" }, "Play"), h(load("./GameModal").default))
      : h("div", null, h("div", { className: "h-32" }, "Header"), h(Game), mailingList)
  );
  const frames = async (count: number) => {
    for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
  };
  /** Waits for something to be on the page, then for the page to come to rest. */
  const until = async <Found,>(find: () => Found) => {
    while (!find()) await frames(1);
    await frames(3);
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    return find();
  };
  const button = (text: string) => Array.from(document.querySelectorAll("button")).find((b) => b.textContent!.startsWith(text))!;
  const area = () => document.querySelector("[role=dialog]")?.children[1].getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
  const look = () => {
    const start = button("Start running").getBoundingClientRect();
    const prize = document.querySelector("h2.display-heading + p")!;
    const { top, bottom } = prize.getBoundingClientRect();
    return {
      startShown: start.top >= area().top && start.bottom <= area().bottom,
      prize: prize.textContent!,
      prizeShown: top >= area().top && bottom <= start.top,
      limits: document.querySelector("[data-testid=code-limits]")!.textContent!,
      // The picture is the first thing on the card; below 0, some of it is cut off.
      cardTop: Math.round(document.querySelector("img")!.getBoundingClientRect().top - area().top),
      scroll: Math.round(scrollY),
    };
  };
  const focused = () => document.activeElement!.textContent!.slice(0, 20);
  const press = async (text: string) => (await until(() => button(text))).click();
  const receipt = () => document.querySelector("#run-result")?.parentElement;
  await document.fonts.ready;
  if (name === "win" || name === "late") {
    // The next step of the round wins it, and the shop hands out a code.
    const engine = load("../engine");
    const update = engine.update;
    window.fetch = async (address) =>
      new Response(JSON.stringify(String(address).endsWith("/ticket") ? { ticket: "ticket" } : { code: "AOK0123456789AB" }));
    (await until(() => document.querySelector("a")))!.click();
    await press("Start running");
    const pad = () => (document.querySelector("[aria-label='Direction pad']")?.getClientRects().length ?? 0) > 0;
    await until(() => document.querySelector("canvas"));
    const padBefore = pad();
    // Nothing covers its middle or its corners, and all of it is on the screen.
    const clear = (part: Element) => {
      const { left, right, top, bottom } = part.getBoundingClientRect();
      const points = [[left + 3, top + 3], [right - 3, top + 3], [(left + right) / 2, (top + bottom) / 2], [left + 3, bottom - 3], [right - 3, bottom - 3]];
      return points.every(([x, y]) => part.contains(document.elementFromPoint(x, y)));
    };
    // The Touch grass time is one more line on the ticker, so measure with it on.
    engine.update = (game: any) => {
      game.powerMs = 5000;
      return [];
    };
    await until(() => document.body.textContent!.includes("Touch grass 5s"));
    const canvas = document.querySelector("canvas")!;
    const play = {
      board: [canvas.offsetWidth, canvas.offsetHeight],
      boardShown: clear(canvas),
      arrows: Object.fromEntries(
        Array.from(document.querySelectorAll<HTMLElement>("[aria-label^='Move ']")).map((arrow) => [
          arrow.ariaLabel!,
          { size: Math.min(arrow.offsetWidth, arrow.offsetHeight), shown: clear(arrow) },
        ])
      ),
    };
    engine.update = (game: any) => {
      engine.update = update;
      Object.assign(game, { phase: "won", creditsCollected: game.creditsToWin });
      return ["won"];
    };
    while (!receipt()) await frames(1);
    if (name === "late") {
      // Someone who hasn't noticed the end taps on, 5 times a second. The first taps land on the receipt, and
      // the later ones on Play again, as when the code arrives and moves it under the finger.
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const ended = performance.now();
      const since = () => Math.round(performance.now() - ended);
      let stuck = false;
      while (since() < 3000) {
        if (since() > 1500 && !stuck) {
          // The page hangs for a second, as on a slow phone. The taps made meanwhile arrive after it.
          stuck = true;
          for (const from = since(); since() - from < 1000; );
        }
        const target = since() < 1000 ? receipt()! : button("Play again");
        target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        target.click();
        await frames(3);
        if (!receipt()) return { lostAfter: since(), again: false };
        await wait(200);
      }
      // After a pause, one press starts a new round. A bare click is what a keyboard or a screen reader sends.
      await wait(900);
      button("Play again").click();
      await frames(3);
      return { lostAfter: 0, again: !receipt() };
    }
    const code = (await until(() => document.querySelector("code")))!;
    const room = receipt()!.parentElement!.getBoundingClientRect();
    const shown = (part: Element) => part.getBoundingClientRect().top >= room.top && part.getBoundingClientRect().bottom <= room.bottom;
    const won = {
      padBefore,
      padAfter: pad(),
      top: Math.round(receipt()!.getBoundingClientRect().top - room.top),
      code: code.textContent!,
      codeShown: shown(code),
      copyShown: shown(button("Copy code")),
      limits: document.querySelector("[data-testid=code-limits]")!.textContent!,
      limitsShown: shown(document.querySelector("[data-testid=code-limits]")!),
    };
    // The browser refuses to copy, as some do inside other apps.
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("refused")) } });
    const status = () => receipt()!.querySelector("[role=status]");
    const before = status()?.textContent ?? "no status line"; // a screen reader only reads out a line that was there before
    const copy = button("Copy code");
    copy.click();
    await frames(5);
    const refused = {
      before,
      spoken: status()?.textContent ?? "",
      label: copy.textContent!,
      labelShown: shown(copy),
      selected: String(getSelection()),
      codeShown: shown(code),
    };
    return { play, won, refused };
  }
  if (name === "keep") {
    const engine = load("../engine");
    const update = engine.update;
    const printed = ["AOKFIRST0000001", "AOKSECOND000002"];
    let answer = async () => new Response(JSON.stringify({ code: printed.shift() }));
    window.fetch = async (address) => (String(address).endsWith("/ticket") ? new Response(JSON.stringify({ ticket: "ticket" })) : answer());
    const open = async () => {
      (await until(() => Array.from(document.querySelectorAll("a")).find((link) => link.textContent === "Play")))!.click();
      await until(() => button("Start running"));
    };
    const close = async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await until(() => !document.querySelector("[role=dialog]"));
    };
    const quit = async () => {
      await press("Quit");
      await until(() => button("Start running"));
    };
    /** A round that ends at its next step. */
    const play = async (phase: "won" | "lost") => {
      await press("Start running");
      engine.update = (game: any) => {
        engine.update = update;
        game.phase = phase;
        return [phase];
      };
      await until(receipt);
    };
    const codes = () => Array.from(document.querySelectorAll("code"));
    const kept = () => {
      const room = receipt()?.parentElement!.getBoundingClientRect() ?? area();
      const foot = Math.min(room.bottom, button("Start running")?.getBoundingClientRect().top ?? Infinity);
      const shown = (part?: Element) => !!part && part.getBoundingClientRect().top >= room.top && part.getBoundingClientRect().bottom <= foot;
      return {
        codes: codes().map((code) => code.textContent!),
        newestShown: shown(codes()[0]),
        copyShown: shown(button("Copy")),
        startShown: !receipt() && look().startShown,
        stamp: !!receipt()?.textContent!.includes("Void"),
      };
    };
    await open();
    const neverWon = kept();
    await play("lost");
    const lostFirst = kept();
    await quit();
    await play("won");
    await until(() => codes().length);
    await quit();
    const afterQuit = kept();
    await close();
    await open();
    const reopened = kept();
    await play("lost");
    const lostAfter = kept();
    await quit();
    // The next win gets no code: the day's limit, or no connection.
    const print = answer;
    answer = async () => new Response("{}", { status: 429 });
    await play("won");
    await until(() => button("Try again"));
    const refusedCode = kept();
    await quit();
    // The one after gets its code late, when the winner has already closed the game and opened it again.
    let arrive = () => {};
    answer = () => new Promise<void>((resolve) => (arrive = resolve)).then(print);
    await play("won");
    await frames(5);
    await close();
    await open();
    arrive();
    await frames(5);
    const lateCode = kept();
    answer = print;
    await close();
    await open();
    const wonTwice = kept();
    const hidden = codes().every((code) => code.classList.contains("ph-no-capture"));
    // The first press copies; the second, within 2 seconds, is refused. Ten times faster here, to keep the test short.
    const { setTimeout } = window;
    window.setTimeout = ((run: () => void, ms: number) => setTimeout(run, ms / 10)) as typeof window.setTimeout;
    let clipboard = "";
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => (clipboard ? Promise.reject(new Error("refused")) : void (clipboard = text)) },
    });
    // (Where no code is shown, this presses a button of its own, and the test says what is missing.)
    const copy = button("Copy code") ?? document.createElement("button");
    copy.click();
    await frames(5);
    const copied = clipboard;
    copy.click();
    await frames(5);
    const thenRefused = copy.textContent!;
    await new Promise((resolve) => setTimeout(resolve, 300));
    const twoSecondsOn = copy.textContent!;
    const stored = document.cookie + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    return { neverWon, lostFirst, quit: afterQuit, reopened, lostAfter, refusedCode, lateCode, wonTwice, hidden, copied, thenRefused, twoSecondsOn, stored };
  }
  if (name === "popup") {
    const link = (await until(() => document.querySelector("a")))!;
    link.focus();
    link.click();
    await until(() => button("Start running"));
    const opened = look();
    const focus = focused();
    await press("Start running");
    await press("Quit");
    await until(() => button("Start running"));
    const quit = look();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await until(() => true);
    return { opened, quit, focus, closed: !document.querySelector("[role=dialog]"), focusAfter: focused() };
  }
  // Someone who read the rules first has scrolled to the foot of the card.
  (await until(() => document.querySelector(".receipt-slip")))!.scrollIntoView({ block: "start" });
  await until(() => true);
  const before = look();
  await press("Start running");
  const playing = !!(await until(() => document.querySelector("canvas")));
  await press("Quit");
  await until(() => button("Start running"));
  return { before, playing, quit: look() };
}

/** The shop's fonts come with its build, so this scales one that every machine has to their widths: text wraps alike. */
function fonts(): string {
  const file = readFileSync("node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf").toString("base64");
  const face = (name: string, width: string) =>
    `@font-face { font-family: ${name}; src: url(data:font/ttf;base64,${file}); size-adjust: ${width}; }`;
  return `${face("Heading", "73%")} ${face("Text", "104.7%")} :root { --font-display: Heading; } body { font-family: Text; }`;
}

/** A page with the game's own code and styles, and stand-ins for what Next.js and the visit counts provide. */
async function frame(name: Walk): Promise<string> {
  const config = { ...(await import("../tailwind.config.js")).default, content: [...Object.values(FILES), import.meta.filename] };
  const { css } = await postcss([tailwindcss(config)]).process(readFileSync("app/globals.css", "utf8"), { from: "app/globals.css" });
  // Headless Chrome has a mouse; phones have the direction pad, and a layout of their own when held sideways.
  const padCss = css.replaceAll("@media(pointer:coarse)", "@media all");
  assert.notEqual(padCss, css, "the direction pad no longer waits for a touch screen: update this test");
  const phoneCss = padCss.replaceAll("(pointer: coarse) and ", "");
  const compile = (code: string) =>
    ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
    }).outputText;
  const modules = Object.entries(FILES).map(
    ([id, file]) => `${JSON.stringify(id)}: (exports, require) => {${compile(readFileSync(file, "utf8"))}}`
  );
  const react = Object.entries({
    react: "react/cjs/react",
    scheduler: "scheduler/cjs/scheduler",
    "react-dom": "react-dom/cjs/react-dom",
    "react-dom/client": "react-dom/cjs/react-dom-client",
  }).map(([id, file]) => `${JSON.stringify(id)}: (exports, require) => {${readFileSync(`node_modules/${file}.production.js`, "utf8")}}`);
  return `<!doctype html><meta name="viewport" content="width=device-width"><style>${phoneCss} ${fonts()}</style><body>
    <script>
      const ready = {
        "next/image": { default: ({ src, alt }) => window.React.createElement("img", { alt, style: { display: "block", height: 96 } }) },
        "next/navigation": { usePathname: () => "/" },
        "@/app/lib/analytics": { track() {} },
      };
      const modules = {${[...react, ...modules].join(",\n")}};
      window.load = (id) => {
        if (!ready[id]) modules[id]((ready[id] = {}), window.load);
        return ready[id];
      };
      window.React = window.load("react");
      window.ReactDOM = window.load("react-dom/client");
      (${ts.transpile(walk.toString(), { target: ts.ScriptTarget.ES2022 }).replace(/;\s*$/, "")})("${name}").catch(String).then(parent.report);
    </script>`;
}

// On GitHub's runners and in Claude's cloud sessions; elsewhere, set CHROME_PATH.
const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/opt/pw-browsers/chromium"].find(
  (file) => file && existsSync(file)
);

/** Walks through the game in a frame of each size (Chrome's own window can't be as narrow as a phone). */
async function walkAt<Seen extends object>(name: Walk, sizes: string[]): Promise<Record<string, Seen>> {
  const phone = await frame(name);
  // One at a time: side by side, the frames take the focus from each other.
  const page = `<!doctype html><body><script>
    const seen = {};
    const sizes = ${JSON.stringify(sizes)};
    (function next() {
      const size = sizes.shift();
      if (!size) return void fetch("/seen", { method: "POST", body: JSON.stringify(seen) });
      const phone = document.createElement("iframe");
      [phone.width, phone.height] = size.split("x");
      window.report = (what) => {
        seen[size] = what;
        phone.remove();
        next();
      };
      phone.src = "/phone";
      document.body.append(phone);
    })();
  </script>`;
  let report: (seen: string) => void;
  const reported = new Promise<string>((resolve) => (report = resolve));
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    if (request.url === "/seen") report(Buffer.concat(await request.toArray()).toString());
    response.end(request.url === "/" ? page : request.url === "/phone" ? phone : "");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const dir = mkdtempSync(path.join(tmpdir(), "game-short-"));
  const browser = spawn(
    chrome!,
    ["--headless", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-background-networking", "--disable-component-update",
      "--no-proxy-server", "--hide-scrollbars", "--window-size=1600,1200", "--remote-debugging-port=0", `--user-data-dir=${dir}/profile`,
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/`],
    { stdio: "ignore", detached: true } // a group of its own, so its helpers end with it
  );
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the walk through the game didn't finish")), 60_000);
    });
    const seen: Record<string, Seen> = JSON.parse(await Promise.race([reported, late]));
    for (const [size, what] of Object.entries(seen)) assert.ok(typeof what === "object", `${size}: the walk stopped, ${what}`);
    return seen;
  } finally {
    clearTimeout(timer);
    const closed = once(browser, "exit");
    process.kill(-browser.pid!, "SIGKILL");
    await closed;
    server.closeAllConnections();
    server.close();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // Chrome's last writes can outlive it for a moment. A leftover temporary folder is no fault of the game's.
    }
  }
}

const skip = !chrome && "no Chrome here";

test("the game's pop-up shows its whole top and Start running, on short phones too, before and after a round", { skip }, async () => {
  const seen = await walkAt<Popup>("popup", ["375x667", "320x568", "390x844", "1280x800"]);
  for (const [size, { opened, quit, focus, closed, focusAfter }] of Object.entries(seen)) {
    for (const [when, at] of Object.entries({ opened, "after Quit": quit })) {
      assert.ok(at.cardTop >= 0, `${size}, ${when}: the top ${-at.cardTop}px of the card is cut off`);
      assert.ok(at.startShown, `${size}, ${when}: Start running is out of sight`);
    }
    assert.match(focus, /^Close/, `${size}: the pop-up takes the focus`);
    assert.ok(closed, `${size}: Escape closes the pop-up`);
    assert.equal(focusAfter, "Play", `${size}: the focus goes back to the link`);
  }
});

test("the sentence under the heading names the prize, truthfully, and shows above Start running", { skip }, async () => {
  // What a win really gives: the coupon every game code is made from.
  const percent = /percent_off: (\d+)/.exec(readFileSync("app/api/discount/route.ts", "utf8"))?.[1];
  assert.ok(percent, "the code route no longer names its percent_off: update this test");
  const seen = await walkAt<Popup>("popup", ["320x568", "375x548", "375x667", "390x664", "568x320", "667x375", "740x280", "844x390"]);
  for (const [size, { opened }] of Object.entries(seen)) {
    // 10 credits win everywhere but on a local dev server (creditsToWin).
    assert.match(opened.prize, new RegExp(`\\b10 credits, get ${percent}% off one order\\.`), size);
    assert.ok(opened.prizeShown, `${size}: the prize is out of sight`);
  }
});

const UPRIGHT = ["320x568", "375x548", "375x667", "390x664", "390x844"];
// 740x280 is about what a phone 360 wide has left under Chrome's address bar.
const SIDEWAYS = ["568x320", "667x375", "740x280", "844x390"];

test("the win receipt shows its top, the code and Copy code at once on a phone", { skip }, async () => {
  const seen = await walkAt<Win>("win", [...UPRIGHT, ...SIDEWAYS]);
  for (const [size, { won }] of Object.entries(seen)) {
    assert.ok(won.padBefore, `${size}: this test should play with the direction pad on screen`);
    assert.ok(won.top >= 0, `${size}: the top ${-won.top}px of the receipt is cut off`);
    assert.equal(won.code, "AOK0123456789AB", size);
    assert.ok(won.codeShown, `${size}: the code is out of sight`);
    assert.ok(won.copyShown, `${size}: Copy code is out of sight`);
    assert.ok(won.limitsShown, `${size}: the code's limits are out of sight`);
    assert.ok(!won.padAfter, `${size}: the direction pad takes the receipt's room`);
  }
});

test("when the browser refuses to copy, the receipt selects the code and says so, in view on a phone", { skip }, async () => {
  const seen = await walkAt<Win>("win", [...UPRIGHT, ...SIDEWAYS]);
  for (const [size, { won, refused }] of Object.entries(seen)) {
    assert.equal(refused.before, "", `${size}: the status line is there, and empty, before the press`);
    assert.equal(refused.spoken, "Couldn't copy it. The code is selected: copy it by hand.", size);
    assert.match(refused.label, /^Copy it by hand/, size);
    assert.ok(refused.labelShown, `${size}: what to do is out of sight`);
    assert.equal(refused.selected, won.code, size);
    assert.ok(refused.codeShown, `${size}: the code is out of sight`);
  }
});

test("the start card and the win receipt say the code's limits, as the code route sets them", { skip }, async () => {
  const route = readFileSync("app/api/discount/route.ts", "utf8");
  const limit = (pattern: RegExp) => {
    const found = pattern.exec(route)?.[1];
    assert.ok(found, `the code route no longer has ${pattern}: update this test`);
    return found;
  };
  assert.equal(limit(/max_redemptions: (\d+)/), "1", "a code works once");
  const days = limit(/Date\.now\(\) \+ (\d+) \* DAY_SECONDS/);
  const each = limit(/CODES_PER_IP_PER_DAY = (\d+)/);
  const all = limit(/CODES_PER_DAY = (\d+)/);
  const { opened } = (await walkAt<Popup>("popup", ["390x844"]))["390x844"];
  assert.equal(
    opened.limits,
    `One code per win. It works once, on one order, within ${days} days. Up to ${each} a day per connection, ${all} a day in all.`
  );
  const { won } = (await walkAt<Win>("win", ["390x844"]))["390x844"];
  assert.equal(won.limits, `Enter it on the payment page. Works once, within ${days} days.`);
});

test("tapping on after a win doesn't lose the code, and after a pause one press plays again", { skip }, async () => {
  const { lostAfter, again } = (await walkAt<Late>("late", ["375x667"]))["375x667"];
  assert.equal(lostAfter, 0, `the taps started a new round ${lostAfter} ms after the win, and the code is gone`);
  assert.ok(again, "after a pause, one press on Play again should start a round");
});

test("a winner's code stays in view after Quit, a closed pop-up and another round, until the page closes", { skip }, async () => {
  const [first, second] = ["AOKFIRST0000001", "AOKSECOND000002"];
  const seen = await walkAt<Keep>("keep", ["320x568", "360x560", "390x664", "740x280"]);
  for (const [size, { neverWon, lostFirst, quit, reopened, lostAfter, refusedCode, lateCode, wonTwice, ...rest }] of Object.entries(seen)) {
    // Somebody who hasn't won sees no code, and the stamp as ever.
    assert.deepEqual([neverWon.codes, neverWon.startShown, lostFirst.codes, lostFirst.stamp], [[], true, [], true], size);

    for (const [when, at] of Object.entries({ quit, reopened, lostAfter, refusedCode })) {
      assert.deepEqual(at.codes, [first], `${size}, ${when}`);
      assert.ok(!at.stamp, `${size}, ${when}: "Void" beside a code that is still good`);
    }
    // After two wins both are good, and the newest comes first.
    for (const [when, at] of Object.entries({ lateCode, wonTwice })) assert.deepEqual(at.codes, [second, first], `${size}, ${when}`);
    for (const [when, at] of Object.entries({ quit, reopened, lostAfter, lateCode, wonTwice })) {
      assert.ok(at.newestShown, `${size}, ${when}: the code is out of sight`);
      assert.ok(at.copyShown, `${size}, ${when}: Copy code is out of sight`);
      assert.equal(at.startShown, at !== lostAfter, `${size}, ${when}: Start running`);
    }

    assert.ok(rest.hidden, `${size}: PostHog can capture a code`);
    assert.doesNotMatch(rest.stored, /AOK/, `${size}: the code is kept in the page's memory only`);

    assert.equal(rest.copied, second, size);
    assert.match(rest.thenRefused, /^Copy it by hand/, size);
    assert.match(rest.twoSecondsOn, /^Copy it by hand/, `${size}: a refused press within 2 seconds of a copy loses its words`);
  }
});

test("on a phone held sideways, the board and all four arrows are in view and big enough to play", { skip }, async () => {
  const seen = await walkAt<Win>("win", SIDEWAYS);
  for (const [size, { play }] of Object.entries(seen)) {
    assert.ok(play.board[0] >= 270, `${size}: the board is only ${play.board[0]}px wide`); // 285 on the smallest upright phone
    assert.ok(play.boardShown, `${size}: something covers the board, or it runs off the screen`);
    assert.equal(Object.keys(play.arrows).length, 4, size);
    for (const [arrow, { size: across, shown }] of Object.entries(play.arrows)) {
      assert.ok(across >= 44, `${size}: ${arrow} is only ${across}px across`);
      assert.ok(shown, `${size}: ${arrow} is covered or off the screen`);
    }
  }
});

test("on the game's own page, Quit goes back to where Start was pressed", { skip }, async () => {
  const seen = await walkAt<Page>("page", ["375x667", "320x568", "1280x500"]);
  for (const [size, { before, playing, quit }] of Object.entries(seen)) {
    assert.ok(before.scroll > 0 && playing, `${size}: this test should scroll down, then play`);
    assert.deepEqual(quit, before, size);
    assert.ok(quit.startShown, `${size}: Start running is out of sight after Quit`);
  }
});
