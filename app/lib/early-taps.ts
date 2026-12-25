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
 * It keeps taps only on controls that carry data-early-tap, so it can never press Checkout, a buy button or the
 * game. Don't mark anything that leads to payment (tests/early-taps.test.ts). The marks:
 * - "pick": a size or colour, also by a photo that chooses its colour. The last pick on each select, and the last
 *   colour, is carried out first, however long ago it was: a select still shows it, and an add without it would put
 *   the wrong shirt in the cart.
 * - "add": an Add button. Once for each button (the gift guide has many), however often it was tapped. A pick made
 *   after it, or a size box opened, cancels it: nobody can tell whether the shopper wanted the first shirt, the
 *   second or both, and the shop takes no returns. A tap on Add after that counts again.
 * - "open": the cart and menu buttons. Only the last one tapped, only if it is still shut, and not after an add,
 *   which opens the cart itself.
 * Mark a control that changes what an add would add, or the add goes in without it.
 *
 * data-early-card goes on a card with its own boxes and Add, one of many on a page. A pick there cancels only that
 * card's add. And both its boxes count as picked once one is, or its Add is tapped: after Back the browser may have
 * put an earlier colour in its box without a word to React, which would then add the colour it started with.
 *
 * A choice saved from an earlier visit is not brought back under an early pick or add: the shopper hasn't seen it on
 * this page (window.earlyChoice, asked in app/lib/product-choice.ts as the page starts to work). If there is none, the
 * choice does come back, and from that moment the script holds no pick or add: an add tapped before the choice is
 * drawn would otherwise go in with it, unseen, while React still adds what the page shows.
 *
 * After Back, Chrome may also refill the product page's size box, while React starts with the size the address names
 * (?size=M). It does so once the page has arrived whole, even over a size just picked. So an add there goes nowhere
 * unless the box shows what React will hold: the size last picked here or, without one, the size the server sent. An
 * add kept before such a refill, also on a card, is forgotten as React takes over. Unlike a card's boxes, this box
 * doesn't count as picked, as the browser brings back only the size, not the colour chosen with it.
 *
 * An add or open tap is forgotten after EARLY_TAP_LIMIT_MS, or when the shopper has moved on: they pressed a
 * link or another button, or left for another tab or app. Ten seconds is about as long as people keep their
 * mind on a page that doesn't answer; a cart that opens later than that would come out of nowhere. It also
 * covers the longest wait measured at one bar of signal (4.3 seconds) twice over.
 *
 * A finger may still be tapping when a kept tap is carried out. A cart opened by an add ignores that by itself
 * (isStrayPress in app/lib/cart-open.ts). A second tap on the cart or menu button would shut what the first has just
 * opened, so that one button ignores taps for as long, from when the page is next drawn. Keys still work.
 *
 * A kept button dims after a quarter of a second, so on a fast connection nothing flickers, and only as long as
 * its tap may still be carried out. The browser's own animation does it: the page React takes over is unchanged.
 * Plain ES5, as it runs before any polyfill.
 */
export const EARLY_TAP_LIMIT_MS = 10_000;

declare global {
  interface Window {
    /** Carries out what was kept, one step at a time. True while there may be more. */
    playEarlyTaps?: () => boolean;
    /**
     * Whether the shopper picked a size or colour, or tapped Add, before the page worked, and it is still to be
     * carried out. If not, picks and adds go straight to the page from now on.
     */
    earlyChoice?: () => boolean;
  }
}

export const EARLY_TAPS_SCRIPT = `(function () {
  var limit = ${EARLY_TAP_LIMIT_MS};
  var picks = [];
  var presses = [];
  var known = [];
  var playing = false;
  var asked = false;
  var over = false;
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
  function pick(tap) {
    picks = picks.filter(function (other) {
      var replaced = tap.value === undefined ? other.value === undefined : other.control === tap.control;
      if (replaced) light(other);
      return !replaced;
    });
    picks.push(tap);
    if (tap.value !== undefined) known.unshift(tap);
  }
  function card(control) {
    return control.closest("[data-early-card]");
  }
  function pickBoxes(root) {
    if (!root) return;
    [].forEach.call(root.querySelectorAll("select[data-early-tap]"), function (select) {
      var kept = asked && picks.some(function (tap) {
        return tap.control === select;
      });
      if (select.value && !kept) pick({ control: select, value: select.value });
    });
  }
  function refilled(root) {
    return [].some.call(root.querySelectorAll("select[data-early-tap]"), function (select) {
      var option = select.options[select.selectedIndex];
      var last = known.filter(function (tap) {
        return tap.control === select;
      })[0];
      return option && (last ? option.value !== last.value : !option.defaultSelected);
    });
  }
  function cancelAdd(control) {
    forgetPresses(function (tap) {
      return isAdd(tap) && card(tap.control) !== card(control);
    });
  }
  function onChange(event) {
    if (over) return forgetPresses();
    var select = marked(event);
    if (playing || !select || select.tagName !== "SELECT") return;
    event.stopImmediatePropagation();
    cancelAdd(select);
    pick({ control: select, value: select.value });
    pickBoxes(card(select));
  }
  function onClick(event) {
    if (playing) return;
    var button = marked(event);
    var kind = button && button.getAttribute("data-early-tap");
    if (kind === "add" && !card(button) && refilled(document)) {
      event.stopImmediatePropagation();
      if (!asked) forgetPresses();
      return;
    }
    if (!button || (over && kind !== "open")) {
      if (event.target.closest && event.target.closest("a,button,input,textarea,summary")) forgetPresses();
      return;
    }
    if (button.tagName === "SELECT") cancelAdd(button);
    if (button.tagName !== "BUTTON") return;
    event.stopImmediatePropagation();
    if (kind === "pick") {
      cancelAdd(button);
      return pick({ control: button, dimmed: dim(button) });
    }
    if (kind === "open" && addWaits()) return;
    if (kind === "add") pickBoxes(card(button));
    forgetPresses(function (other) {
      return kind === "add" && isAdd(other) && other.control !== button;
    });
    presses.push({ control: button, kind: kind, at: Date.now(), dimmed: dim(button) });
  }
  function onHide() {
    if (document.visibilityState === "hidden") forgetPresses();
  }
  function rest(button) {
    var until = Infinity;
    requestAnimationFrame(function () {
      until = performance.now() + ${OPENING_PAUSE_MS};
    });
    self.addEventListener("click", function ignore(event) {
      if (event.timeStamp >= until) return self.removeEventListener("click", ignore, true);
      if (event.detail && button.contains(event.target)) event.stopImmediatePropagation();
    }, true);
  }
  function stillWanted(tap) {
    var open = tap.kind === "open" && tap.control.getAttribute("aria-expanded") === "true";
    return !open && Date.now() - tap.at <= limit;
  }
  function addWaits() {
    return presses.filter(stillWanted).some(isAdd);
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
    if (!asked) {
      forgetPresses(function (tap) {
        return !isAdd(tap) || !refilled(card(tap.control) || document);
      });
    }
    asked = true;
    if (!picks.length && !addWaits()) over = true;
    return !over;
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
    last.forEach(play);
    if (last.length && !isAdd(last[0])) rest(last[0].control);
    return false;
  };
})();`;
