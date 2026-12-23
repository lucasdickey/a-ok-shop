/*
 * The script that keeps links working on a page the browser's Back brings back whole
 * (app/lib/redraw-after-back.ts). WebKit loses a message that was on its way when the page was left, and React
 * then waited for it for good. These tests run the script and the scheduler file the site ships, React's own, in
 * a stand-in page that loses such messages, and check the layout puts the script in every page's head.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { REDRAW_AFTER_BACK_SCRIPT } from "@/app/lib/redraw-after-back";

const SCHEDULER = readFileSync("node_modules/next/dist/compiled/scheduler/cjs/scheduler.production.min.js", "utf8");

type Scheduler = { unstable_scheduleCallback: (priority: number, work: () => void) => void };

/** A page whose messages arrive only when the test says so, with React's scheduler started in it. */
function openPage({ script = true, setImmediate }: { script?: boolean; setImmediate?: unknown } = {}) {
  const onTheirWay: Array<() => void> = [];
  const pageshow: Array<(event: { persisted: boolean }) => void> = [];
  class MessageChannel {
    port1: { onmessage: (() => void) | null } = { onmessage: null };
    port2 = { postMessage: () => void onTheirWay.push(() => this.port1.onmessage?.()) };
  }
  const page: Record<string, unknown> = {
    MessageChannel,
    setTimeout,
    clearTimeout,
    exports: {},
    addEventListener: (type: string, listener: (event: { persisted: boolean }) => void) =>
      type === "pageshow" && pageshow.push(listener),
    ...(setImmediate ? { setImmediate } : {}),
  };
  page.self = page;
  createContext(page);
  if (script) runInContext(REDRAW_AFTER_BACK_SCRIPT, page);
  runInContext(SCHEDULER, page);
  const drawn: string[] = [];
  const NORMAL_PRIORITY = 3;
  return {
    page,
    drawn,
    onTheirWay,
    draw: (what: string) =>
      (page.exports as Scheduler).unstable_scheduleCallback(NORMAL_PRIORITY, () => void drawn.push(what)),
    /** Every message on its way arrives, with any sent meanwhile. */
    arrive: () => {
      while (onTheirWay.length) onTheirWay.shift()?.();
    },
    /** The page is left and Back brings it back whole, with or without the messages that were on their way. */
    back: ({ lost }: { lost: boolean }) => {
      if (lost) onTheirWay.length = 0;
      pageshow.forEach((listener) => listener({ persisted: true }));
    },
  };
}

test("after Back, React draws what was waiting and what comes next, though its message was lost", () => {
  const page = openPage();
  page.draw("a redraw as the page is left");
  page.back({ lost: true });
  page.draw("the link pressed after Back");
  page.arrive();
  assert.deepEqual(page.drawn, ["a redraw as the page is left", "the link pressed after Back"]);

  page.draw("and the next");
  page.arrive();
  assert.equal(page.drawn.length, 3);
});

test("without the script, React waits for the lost message for good", () => {
  // If this fails, a new React or Next.js may no longer need the script.
  const page = openPage({ script: false });
  page.draw("a redraw as the page is left");
  page.back({ lost: true });
  page.draw("the link pressed after Back");
  page.arrive();
  assert.deepEqual(page.drawn, []);
});

test("where no message is lost, each redraw still happens once", () => {
  const page = openPage();
  page.draw("a redraw as the page is left");
  page.back({ lost: false });
  page.draw("the link pressed after Back");
  page.arrive();
  assert.deepEqual(page.drawn, ["a redraw as the page is left", "the link pressed after Back"]);
});

test("coming back with nothing waiting sends nothing", () => {
  const page = openPage();
  page.draw("a redraw");
  page.arrive();
  page.back({ lost: false });
  assert.equal(page.onTheirWay.length, 0);
});

test("a browser with a setImmediate of its own keeps it", () => {
  const own = () => {};
  assert.equal(openPage({ setImmediate: own }).page.setImmediate, own);
});

test("the layout runs the script in every page's head", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
  assert.ok(head.includes("<script dangerouslySetInnerHTML={{ __html: REDRAW_AFTER_BACK_SCRIPT }} />"));
});
