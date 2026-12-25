import { OPENING_PAUSE_MS } from "@/app/lib/cart-open";

/**
 * Keeps a tap made before the page's buttons work.
 *
 * On a weak signal a page shows seconds before its scripts have arrived. Until then a tap on Add to Cart did
 * nothing, without a word, and a size already picked jumped back to "Select a size" once React took over.
 *
 * This script, in every page's head (app/layout.tsx), notes such a tap and holds it back from React, so that a
 * tap is carried out by one of the two and never by both. Once the page works, app/components/EarlyTaps.tsx
 * calls window.playEarlyTaps() until it returns false; from then on the script lets every tap through.
 *
 * AN ADD GOES IN ONLY AS THE SHOPPER SAW IT, for the shop takes no returns. The Add button says in data-early-color
 * and data-early-size what React would add, from the same values its own press uses. The script notes the colour and
 * size on the screen at each tap on it, when React starts, and once React has drawn the early picks. All of those
 * must be what the button says by then; else the add is dropped, and a first tap a moment later is ignored too. No
 * cause needs a rule of its own: a page that React built anew because a browser had translated it, a size box that
 * Chrome refilled after Back without a word to React, a choice saved from an earlier visit, a size in the address
 * that the first colour isn't sold in, or a colour button tapped before the page could show that colour. A lost tap
 * costs one more tap.
 *
 * It keeps taps only on controls that carry data-early-tap, so it can never press Checkout, a buy button or the
 * game. Don't mark anything that leads to payment (tests/early-taps.test.ts). The marks:
 * - "size", "color": a box, or a button with its colour as its value, like a photo that chooses one. The last pick on
 *   each box, and the last colour button, is carried out first, however long ago it was.
 * - "add": an Add button. Once for each button (the gift guide has many), however often it was tapped. A pick made
 *   after it, or a box opened, cancels it: nobody can tell whether the shopper wanted the first shirt, the second or
 *   both. A tap on Add after that is a new one.
 * - "open": the cart and menu buttons. Only the last one tapped, only if it is still shut, and not after an add,
 *   which opens the cart itself.
 * data-early-card goes on a card with its own boxes and Add, one of many on a page.
 *
 * A choice saved from an earlier visit is not brought back over an early pick (window.earlyChoice, asked in
 * app/lib/product-choice.ts as the page starts to work).
 *
 * An add or open tap is forgotten after EARLY_TAP_LIMIT_MS, or when the shopper has moved on: they pressed a
 * link or another button, or left for another tab or app. Ten seconds is about as long as people keep their
 * mind on a page that doesn't answer; a cart that opens later than that would come out of nowhere. It also
 * covers the longest wait measured at one bar of signal (4.3 seconds) twice over.
 *
 * A finger may still be on its way when a kept tap is carried out or dropped. A second tap on the cart or menu button
 * would shut what the first has just opened, and one on an Add would add what the page has only just changed to. So
 * that one button ignores taps and keys for as long as a cart that has just opened ignores taps (isStrayPress in
 * app/lib/cart-open.ts), from when the page is next drawn.
 *
 * A kept button dims after a quarter of a second, so on a fast connection nothing flickers, until its tap is
 * carried out, dropped or forgotten. The browser's own animation does it: the page React takes over is unchanged.
 * Plain ES5, as it runs before any polyfill.
 */
export const EARLY_TAP_LIMIT_MS = 10_000;

declare global {
  interface Window {
    /**
     * Carries out what was kept, one step at a time: the picks, also in step 0, as React's first effects run; then,
     * in a step with none left, the rest. True while there may be more.
     */
    playEarlyTaps?: (step: number) => boolean;
    /** Whether the shopper picked a size or colour before the page worked, still to be carried out. */
    earlyChoice?: () => boolean;
  }
}

export const EARLY_TAPS_SCRIPT = `(function () {
  var limit = ${EARLY_TAP_LIMIT_MS};
  var picks = [];
  var presses = [];
  var start = [];
  var playing = false;
  function marked(event) {
    var target = event.target;
    return target && target.closest ? target.closest("[data-early-tap]") : null;
  }
  function dim(button) {
    if (!button.animate) return null;
    return button.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 250 / limit }, { opacity: 0.7, offset: 400 / limit }, { opacity: 0.7 }],
      limit
    );
  }
  function light(tap) {
    if (tap.dimmed) tap.dimmed.cancel();
  }
  function forgetPresses(except) {
    presses = presses.filter(function (tap) {
      var kept = !!except && except(tap);
      if (!kept) light(tap);
      return kept;
    });
  }
  function isAdd(tap) {
    return tap.kind === "add";
  }
  function isBox(control) {
    return control.tagName === "SELECT";
  }
  function card(control) {
    return control.closest("[data-early-card]");
  }
  function says(add, what) {
    return add.getAttribute("data-early-" + what) || "";
  }
  function adds(add) {
    return says(add, "color") + "/" + says(add, "size");
  }
  function shown(add) {
    var root = card(add) || document;
    var size = root.querySelector("select[data-early-tap=size]");
    var color = root.querySelector("select[data-early-tap=color]");
    return (color ? color.value : says(add, "color")) + "/" + (size ? size.value : "");
  }
  function cancelAdd(control) {
    forgetPresses(function (tap) {
      return isAdd(tap) && card(tap.control) !== card(control);
    });
  }
  function pick(control) {
    cancelAdd(control);
    picks = picks.filter(function (other) {
      var replaced = other.control === control || (!isBox(control) && !isBox(other.control));
      if (replaced) light(other);
      return !replaced;
    });
    picks.push({ control: control, value: control.value, dimmed: isBox(control) ? null : dim(control) });
  }
  function onChange(event) {
    var box = marked(event);
    if (playing || !box) return;
    event.stopImmediatePropagation();
    pick(box);
  }
  function onClick(event) {
    if (playing) return;
    var button = marked(event);
    if (!button) {
      if (event.target.closest && event.target.closest("a,button,input,textarea,summary")) forgetPresses();
      return;
    }
    if (isBox(button)) return cancelAdd(button);
    event.stopImmediatePropagation();
    var kind = button.getAttribute("data-early-tap");
    if (kind === "color") return pick(button);
    if (kind === "open" && addWaits()) return;
    var tap = { control: button, kind: kind, at: Date.now(), dimmed: dim(button) };
    if (isAdd(tap)) tap.saw = shown(button);
    forgetPresses(function (other) {
      if (other.control === button && other.saw !== tap.saw) tap.saw = null;
      return isAdd(tap) && isAdd(other) && other.control !== button;
    });
    presses.push(tap);
  }
  function onHide() {
    if (document.visibilityState === "hidden") forgetPresses();
  }
  function rest(button) {
    var until = performance.now() + limit;
    requestAnimationFrame(function () {
      until = performance.now() + ${OPENING_PAUSE_MS};
    });
    self.addEventListener("click", function ignore(event) {
      if (event.timeStamp >= until) return self.removeEventListener("click", ignore, true);
      if (button.contains(event.target)) event.stopImmediatePropagation();
    }, true);
  }
  function stillWanted(tap) {
    var open = tap.kind === "open" && tap.control.getAttribute("aria-expanded") === "true";
    return !open && tap.control.isConnected && Date.now() - tap.at <= limit;
  }
  function addWaits() {
    return presses.filter(stillWanted).some(isAdd);
  }
  function playPick(tap) {
    var control = tap.control;
    light(tap);
    if (!control.isConnected) return;
    if (!isBox(control)) return control.click();
    var before = control.value;
    control.value = tap.value;
    if (control.value === tap.value) control.dispatchEvent(new Event("change", { bubbles: true }));
    else control.value = before;
  }
  function changed(add) {
    return start.some(function (one) {
      return one.add === add && one.saw !== adds(add);
    });
  }
  function playPress(tap) {
    var button = tap.control;
    if (!isAdd(tap) || (!changed(button) && tap.saw === adds(button) && tap.saw === shown(button))) button.click();
    rest(button);
  }
  self.addEventListener("change", onChange, true);
  self.addEventListener("click", onClick, true);
  document.addEventListener("visibilitychange", onHide);
  self.earlyChoice = function () {
    return picks.length > 0;
  };
  self.playEarlyTaps = function (step) {
    if (!step) {
      var rebuilt = picks.concat(presses).some(function (tap) {
        return !tap.control.isConnected;
      });
      start = [].map.call(document.querySelectorAll("[data-early-tap=add]"), function (add) {
        return { add: add, saw: rebuilt ? null : shown(add) };
      });
    }
    var now = picks;
    picks = [];
    playing = true;
    now.forEach(playPick);
    playing = false;
    if (now.length || !step) return true;
    self.removeEventListener("change", onChange, true);
    self.removeEventListener("click", onClick, true);
    document.removeEventListener("visibilitychange", onHide);
    self.playEarlyTaps = function () {
      return false;
    };
    var last = presses.filter(stillWanted);
    forgetPresses();
    last.forEach(playPress);
    start.forEach(function (one) {
      if (changed(one.add)) rest(one.add);
    });
    return false;
  };
})();`;
