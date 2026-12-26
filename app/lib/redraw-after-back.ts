/**
 * Keeps links working on a page that comes back whole.
 *
 * When a shopper goes to Stripe's page and presses the browser's own Back, the browser may bring the shop
 * page back as it was left, scripts and all. React draws most changes, and opens the shop's links, in steps:
 * it sends itself a message (a MessageChannel's), works when that arrives, and sends no other until then.
 * WebKit, Safari's engine, loses a message that was on its way when the page was left. React then waited for
 * it for good, and pressing a link did nothing until the page was loaded again.
 *
 * React uses setImmediate in place of its own messages where a page has one. Browsers don't, so this script
 * supplies it: the same kind of message, but what is waiting is kept in a list, and when a page comes back
 * whole a message is sent again for each. Nothing is loaded again, so the cart, a size already picked and the
 * place on the page stay. If no message was lost, the extra ones find the list empty and do nothing.
 *
 * It must run before React, which looks for setImmediate once, as it starts: so it sits in every page's head
 * (app/layout.tsx). It does only what React needs: no arguments, and no clearImmediate. Plain ES5, as it runs
 * before any polyfill. Tested in tests/redraw-after-back.test.ts.
 */
export const REDRAW_AFTER_BACK_SCRIPT = `(function () {
  if (self.setImmediate || !self.MessageChannel) return;
  var waiting = [];
  var channel = new MessageChannel();
  function send() {
    channel.port2.postMessage(null);
  }
  channel.port1.onmessage = function () {
    var run = waiting.shift();
    if (run) run();
  };
  self.setImmediate = function (run) {
    waiting.push(run);
    send();
  };
  self.addEventListener("pageshow", function (event) {
    if (event.persisted) waiting.forEach(send);
  });
})();`;
