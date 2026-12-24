/*
 * After a press inside the shop, the new page fades in (.page-enter on <main>, app/components/layout/SiteChrome.tsx).
 * That animation once stayed on after it ended, transform and all, so what is fixed to the screen was held to the
 * page instead: the phone's Add to Cart bar sat thousands of pixels down, at the foot of the page.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const CSS = readFileSync("app/globals.css", "utf8");
const CHROME_FILE = "app/components/layout/SiteChrome.tsx";
const BAR_FILE = "app/components/product/AddToCartButton.tsx";

/** The first capture of a pattern in a file: fails, rather than test nothing, once the code has moved on. */
function find(file: string, pattern: RegExp): string {
  const found = pattern.exec(readFileSync(file, "utf8"))?.[1];
  assert.ok(found, `${file} no longer holds ${pattern}: update this test`);
  return found;
}

const enterClass = () => find(CHROME_FILE, /<main[^>]*hasNavigated\.current \? "([^"]+)"/);
const barClass = () => find(BAR_FILE, /aria-label="Quick add to cart"\s+className="([^"]+)"/);

test("the page's fade-in doesn't stay on after it ends", () => {
  const animations: string[] = [];
  postcss.parse(CSS).walkRules(`.${enterClass()}`, (rule) => {
    rule.walkDecls(/^animation(-fill-mode)?$/, (decl) => void animations.push(decl.value));
  });
  assert.ok(animations.length > 0, "the fade-in has no animation: update this test");
  for (const value of animations) assert.doesNotMatch(value, /\b(both|forwards)\b/);
});

// On GitHub's runners and in Claude's cloud sessions; elsewhere, set CHROME_PATH.
const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/opt/pw-browsers/chromium"].find(
  (file) => file && existsSync(file)
);

test("once the page has faded in, the Add to Cart bar is at the foot of the screen", { skip: !chrome && "no Chrome here" }, async () => {
  const config = { ...(await import("../tailwind.config.js")).default, content: [CHROME_FILE, BAR_FILE] };
  const { css } = await postcss([tailwindcss(config)]).process(CSS, { from: "app/globals.css" });
  const dir = mkdtempSync(path.join(tmpdir(), "page-enter-"));
  try {
    const file = path.join(dir, "page.html");
    writeFileSync(
      file,
      `<!doctype html><style>${css}</style>
      <main class="${enterClass()}"><div style="height: 4000px"></div><div id="bar" class="${barClass()}">Add to Cart</div></main>
      <script>
        const running = document.getAnimations();
        running.forEach((animation) => animation.finish());
        const gap = innerHeight - document.getElementById("bar").getBoundingClientRect().bottom;
        document.documentElement.textContent = running.length + " animation, " + Math.round(gap) + "px off the foot";
      </script>`
    );
    const shown = execFileSync(
      chrome!,
      ["--headless", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-background-networking", "--disable-component-update",
        "--window-size=500,900", `--user-data-dir=${dir}/profile`, "--dump-dom", `file://${file}`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 }
    );
    assert.match(shown, />1 animation, 0px off the foot</);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
