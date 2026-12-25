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
 * It keeps taps only on controls that carry data-early-tap, so it can never press Checkout, a buy button or the
 * game. Don't mark anything that leads to payment (tests/early-taps.test.ts). The marks:
 * - "pick": a size or colour. The last pick on each select, and the last colour, is carried out first, however
 *   long ago it was: a select still shows it, and an add without it would put the wrong shirt in the cart.
 * - "add": an Add button. Once for each button (the gift guide has many), however often it was tapped, with the
 *   picks the page shows by then. A choice saved from an earlier visit is not brought back under an early pick or
 *   add (window.earlyChoice, asked in app/lib/product-choice.ts): the shopper hasn't seen it on this page.
 * - "open": the cart and menu buttons. Only the last one tapped, only if it is still shut, and not after an add,
 *   which opens the cart itself.
 *
 * An add or open tap is forgotten after EARLY_TAP_LIMIT_MS, or when the shopper has moved on: they pressed a
 * link or another button, or left for another tab or app. Ten seconds is about as long as people keep their
 * mind on a page that doesn't answer; a cart that opens later than that would come out of nowhere. It also
 * covers the longest wait measured at one bar of signal (4.3 seconds) twice over.
 *
 * Once an add or open tap is carried out, taps on buttons and links are ignored for EARLY_TAP_SETTLE_MS. The cart
 * then slides in under a finger that may still be tapping, and on a phone its Checkout button can sit just where
 * Add to Cart was; until it is there, a press beside it (a mousedown, app/components/cart/CartDrawer.tsx) would
 * shut it, as a second tap on the menu button would shut the menu. The cart takes 0.3 seconds to slide in, more on
 * a slow phone, and a person half a second to see it and stop. Keys still work: they press what has the focus, not
 * what is in that spot.
 *
 * A kept button dims after a quarter of a second, so on a fast connection nothing flickers, and only as long as
 * its tap may still be carried out. The browser's own animation does it: the page React takes over is unchanged.
 * Plain ES5, as it runs before any polyfill.
 */
export const EARLY_TAP_LIMIT_MS = 10_000;
export const EARLY_TAP_SETTLE_MS = 1_000;

declare global {
  interface Window {
    /** Carries out what was kept, one step at a time. True while there may be more. */
    playEarlyTaps?: () => boolean;
    /** Whether the shopper picked a size or colour, or tapped Add, before the page worked, and it is still to be carried out. */
    earlyChoice?: () => boolean;
  }
}

export const EARLY_TAPS_SCRIPT = `(function () {
  var limit = ${EARLY_TAP_LIMIT_MS};
  var picks = [];
  var presses = [];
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
    if (tap && tap.dimmed) tap.dimmed.cancel();
  }
  function forgetPresses() {
    presses.forEach(light);
    presses = [];
  }
  function isAdd(tap) {
    return tap.kind === "add";
  }
  function pick(tap) {
    picks = picks.filter(function (other) {
      var replaced = tap.value === undefined ? other.value === undefined : other.control === tap.control;
      if (replaced) light(other);
      return !replaced;
    });
    picks.push(tap);
  }
  function onChange(event) {
    var select = marked(event);
    if (playing || !select || select.tagName !== "SELECT") return;
    event.stopImmediatePropagation();
    pick({ control: select, value: select.value });
  }
  function onClick(event) {
    if (playing) return;
    var button = marked(event);
    if (!button) {
      if (event.target.closest && event.target.closest("a,button,input,textarea,summary")) forgetPresses();
      return;
    }
    if (button.tagName !== "BUTTON") return;
    event.stopImmediatePropagation();
    var kind = button.getAttribute("data-early-tap");
    if (kind === "pick") return pick({ control: button, dimmed: dim(button) });
    if (kind === "open" && presses.some(isAdd)) return;
    presses = presses.filter(function (other) {
      var kept = kind === "add" && isAdd(other) && other.control !== button;
      if (!kept) light(other);
      return kept;
    });
    presses.push({ control: button, kind: kind, at: Date.now(), dimmed: dim(button) });
  }
  function onHide() {
    if (document.visibilityState === "hidden") forgetPresses();
  }
  function ignore(event) {
    if (event.type === "mousedown") return event.stopImmediatePropagation();
    var byKey = event.detail === 0;
    if (byKey || !event.target.closest || !event.target.closest("a,button")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function stillWanted(tap) {
    var open = tap.kind === "open" && tap.control.getAttribute("aria-expanded") === "true";
    return !open && Date.now() - tap.at <= limit;
  }
  function play(tap) {
    var control = tap.control;
    light(tap);
    if (!control.isConnected) return;
    if (tap.value === undefined) return control.click();
    var shown = control.value;
    control.value = tap.value;
    if (control.value === tap.value) control.dispatchEvent(new Event("change", { bubbles: true }));
    else control.value = shown;
  }
  self.addEventListener("change", onChange, true);
  self.addEventListener("click", onClick, true);
  document.addEventListener("visibilitychange", onHide);
  self.earlyChoice = function () {
    return picks.length > 0 || presses.some(isAdd);
  };
  self.playEarlyTaps = function () {
    var now = picks;
    picks = [];
    playing = true;
    now.forEach(play);
    playing = false;
    if (now.length) return true;
    self.removeEventListener("change", onChange, true);
    self.removeEventListener("click", onClick, true);
    document.removeEventListener("visibilitychange", onHide);
    self.playEarlyTaps = function () {
      return false;
    };
    var last = presses.filter(stillWanted);
    forgetPresses();
    if (!last.length) return false;
    last.forEach(play);
    self.addEventListener("mousedown", ignore, true);
    self.addEventListener("click", ignore, true);
    setTimeout(function () {
      self.removeEventListener("mousedown", ignore, true);
      self.removeEventListener("click", ignore, true);
    }, ${EARLY_TAP_SETTLE_MS});
    return false;
  };
})();`;
