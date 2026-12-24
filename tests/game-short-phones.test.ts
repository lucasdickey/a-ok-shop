/*
 * The game on a short phone. Its pop-up once lost the top of its card, with "Start running" out of sight below, and
 * on the game's own page Quit left people down at the mailing-list form. The receipt that holds a winner's code lost
 * its top the same way. This runs the real components in Chrome.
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

type Shown = { startShown: boolean; prize: string; prizeShown: boolean; cardTop: number; scroll: number };
type Popup = { opened: Shown; quit: Shown; focus: string; closed: boolean; focusAfter: string };
type Page = { before: Shown; playing: boolean; quit: Shown };

type Won = { padBefore: boolean; padAfter: boolean; top: number; code: string; codeShown: boolean; copyShown: boolean };
type Win = { won: Won; lateTap: boolean };
type Walk = "popup" | "page" | "win";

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
      // The picture is the first thing on the card; below 0, some of it is cut off.
      cardTop: Math.round(document.querySelector("img")!.getBoundingClientRect().top - area().top),
      scroll: Math.round(scrollY),
    };
  };
  const focused = () => document.activeElement!.textContent!.slice(0, 20);
  const press = async (text: string) => (await until(() => button(text))).click();
  const receipt = () => document.querySelector("#run-result")?.parentElement;
  await document.fonts.ready;
  if (name === "win") {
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
    engine.update = (game: any) => {
      engine.update = update;
      Object.assign(game, { phase: "won", creditsCollected: game.creditsToWin });
      return ["won"];
    };
    while (!receipt()) await frames(1);
    button("Play again").click();
    await frames(3);
    if (!receipt()) return { lateTap: true };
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
    };
    // A moment later the same button works. If it never does, the test runs out of time.
    while (receipt()) {
      button("Play again").click();
      await frames(3);
    }
    return { won, lateTap: false };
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
  const file = readFileSync("node_modules/next/dist/compiled/@vercel/og/noto-sans-v27-latin-regular.ttf").toString("base64");
  const face = (name: string, width: string) =>
    `@font-face { font-family: ${name}; src: url(data:font/ttf;base64,${file}); size-adjust: ${width}; }`;
  return `${face("Heading", "72%")} ${face("Text", "103%")} :root { --font-display: Heading; } body { font-family: Text; }`;
}

/** A page with the game's own code and styles, and stand-ins for what Next.js and the visit counts provide. */
async function frame(name: Walk): Promise<string> {
  const config = { ...(await import("../tailwind.config.js")).default, content: [...Object.values(FILES), import.meta.filename] };
  const { css } = await postcss([tailwindcss(config)]).process(readFileSync("app/globals.css", "utf8"), { from: "app/globals.css" });
  // Headless Chrome has a mouse; phones have the direction pad.
  const phoneCss = css.replaceAll("@media(pointer:coarse)", "@media all");
  assert.notEqual(phoneCss, css, "the direction pad no longer waits for a touch screen: update this test");
  const compile = (code: string) =>
    ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
    }).outputText;
  const modules = Object.entries(FILES).map(
    ([id, file]) => `${JSON.stringify(id)}: (exports, require) => {${compile(readFileSync(file, "utf8"))}}`
  );
  const react = ["react/umd/react", "react-dom/umd/react-dom"].map((file) => readFileSync(`node_modules/${file}.production.min.js`, "utf8"));
  return `<!doctype html><meta name="viewport" content="width=device-width"><style>${phoneCss} ${fonts()}</style><body>
    ${react.map((code) => `<script>${code}</script>`).join("")}
    <script>
      const ready = {
        react: React,
        "next/image": { default: ({ src, alt }) => React.createElement("img", { alt, style: { display: "block", height: 96 } }) },
        "next/navigation": { usePathname: () => "/" },
        "@/app/lib/analytics": { track() {} },
      };
      const modules = {${modules.join(",\n")}};
      window.load = (id) => {
        if (!ready[id]) modules[id]((ready[id] = {}), window.load);
        return ready[id];
      };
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
  const seen = await walkAt<Popup>("popup", ["320x568", "375x548", "375x667", "390x664"]);
  for (const [size, { opened }] of Object.entries(seen)) {
    // 10 credits win everywhere but on a local dev server (creditsToWin).
    assert.match(opened.prize, new RegExp(`\\b10 credits, get ${percent}% off\\.`), size);
    assert.ok(opened.prizeShown, `${size}: the prize is out of sight`);
  }
});

test("the win receipt shows its top, the code and Copy code at once on a phone, and a late tap doesn't lose the code", { skip }, async () => {
  const seen = await walkAt<Win>("win", ["320x568", "375x548", "375x667", "390x664", "390x844"]);
  for (const [size, { won, lateTap }] of Object.entries(seen)) {
    assert.ok(!lateTap, `${size}: a tap just as the round ends started a new one, and the code is gone`);
    assert.ok(won.padBefore, `${size}: this test should play with the direction pad on screen`);
    assert.ok(won.top >= 0, `${size}: the top ${-won.top}px of the receipt is cut off`);
    assert.equal(won.code, "AOK0123456789AB", size);
    assert.ok(won.codeShown, `${size}: the code is out of sight`);
    assert.ok(won.copyShown, `${size}: Copy code is out of sight`);
    assert.ok(!won.padAfter, `${size}: the direction pad takes the receipt's room`);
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
