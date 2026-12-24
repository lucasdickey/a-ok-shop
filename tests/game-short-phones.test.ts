/*
 * The game on a short phone. Its pop-up once lost the top of its card, with "Start running" out of sight below, and
 * on the game's own page Quit left people down at the mailing-list form. This runs the real components in Chrome.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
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

/** Runs inside each phone-sized frame, so it can use nothing from this file. Presses as a person would and reports. */
async function walk(name: "popup" | "page") {
  const { React, ReactDOM } = window as any;
  const load = (window as any).load;
  const h = React.createElement;
  const Game = load("./GamePlayer").default;
  const root = document.body.appendChild(document.createElement("div"));
  const mailingList = Array.from({ length: 30 }, (_, i) => h("p", { key: i, className: "p-4" }, `Mailing list ${i}`));
  ReactDOM.createRoot(root).render(
    name === "popup"
      ? h("div", null, h("a", { href: "/game" }, "Play"), h(load("./GameModal").default))
      : h("div", null, h("div", { className: "h-32" }, "Header"), h(Game), mailingList)
  );
  const settle = () => new Promise((done) => setTimeout(done, 500));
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
  await document.fonts.ready;
  await settle();
  if (name === "popup") {
    const link = document.querySelector("a")!;
    link.focus();
    link.click();
    await settle();
    const opened = look();
    const focus = focused();
    button("Start running").click();
    await settle();
    button("Quit").click();
    await settle();
    const quit = look();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    return { opened, quit, focus, closed: !document.querySelector("[role=dialog]"), focusAfter: focused() };
  }
  // Someone who read the rules first has scrolled to the foot of the card.
  document.querySelector(".receipt-slip")!.scrollIntoView({ block: "start" });
  await settle();
  const before = look();
  button("Start running").click();
  await settle();
  const playing = !!document.querySelector("canvas");
  button("Quit").click();
  await settle();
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
async function frame(name: "popup" | "page"): Promise<string> {
  const config = { ...(await import("../tailwind.config.js")).default, content: [...Object.values(FILES), import.meta.filename] };
  const { css } = await postcss([tailwindcss(config)]).process(readFileSync("app/globals.css", "utf8"), { from: "app/globals.css" });
  const compile = (code: string) =>
    ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
    }).outputText;
  const modules = Object.entries(FILES).map(
    ([id, file]) => `${JSON.stringify(id)}: (exports, require) => {${compile(readFileSync(file, "utf8"))}}`
  );
  const react = ["react/umd/react", "react-dom/umd/react-dom"].map((file) => readFileSync(`node_modules/${file}.production.min.js`, "utf8"));
  return `<!doctype html><meta name="viewport" content="width=device-width"><style>${css} ${fonts()}</style><body>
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
async function walkAt<Seen>(name: "popup" | "page", sizes: string[]): Promise<Record<string, Seen>> {
  const dir = mkdtempSync(path.join(tmpdir(), "game-short-"));
  try {
    const file = path.join(dir, "page.html");
    const html = JSON.stringify(await frame(name)).replaceAll("<", "\\u003c");
    writeFileSync(
      file,
      `<!doctype html><script>
        const seen = {};
        const sizes = ${JSON.stringify(sizes)};
        // One at a time: side by side, the frames take the focus from each other.
        onload = function next() {
          const size = sizes.shift();
          if (!size) return void (document.documentElement.textContent = "SEEN" + JSON.stringify(seen) + "SEEN");
          const phone = document.createElement("iframe");
          [phone.width, phone.height] = size.split("x");
          phone.srcdoc = ${html};
          window.report = (what) => {
            seen[size] = what;
            phone.remove();
            next();
          };
          document.body.append(phone);
        };
      </script><body>`
    );
    const { stdout } = await promisify(execFile)(
      chrome!,
      ["--headless", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-background-networking", "--disable-component-update",
        "--hide-scrollbars", "--window-size=1600,1200", "--virtual-time-budget=20000", `--user-data-dir=${dir}/profile`, "--dump-dom", `file://${file}`],
      { encoding: "utf8", timeout: 60_000, maxBuffer: 2 ** 26 }
    );
    const found = /SEEN(.*)SEEN/.exec(stdout)?.[1];
    assert.ok(found, "the walk through the game didn't finish");
    return JSON.parse(found.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&"));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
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

test("on the game's own page, Quit goes back to where Start was pressed", { skip }, async () => {
  const seen = await walkAt<Page>("page", ["375x667", "320x568", "1280x500"]);
  for (const [size, { before, playing, quit }] of Object.entries(seen)) {
    assert.ok(before.scroll > 0 && playing, `${size}: this test should scroll down, then play`);
    assert.deepEqual(quit, before, size);
    assert.ok(quit.startShown, `${size}: Start running is out of sight after Quit`);
  }
});
