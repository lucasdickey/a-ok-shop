/**
 * Keeps the page the server sent on screen when one of its script files fails to load.
 *
 * On 17 December 2026 Google's live test of the Refusal tee page ended twice on Next.js's blue
 * "Application error" screen, so Google got no title, main address, product data or text: one of the
 * page's script files (a different one each run) didn't load. The server's HTML holds all of those
 * (scripts/check-product-pages.ts). But the script loader (webpack's, in every Next.js page) waits two
 * minutes on a file that failed, then reports it lost; Google's renderer skips ahead on timers, so
 * that came at once, and React swapped the whole page for the error screen. Blocking any one of 11 of
 * the product page's 15 own script files did the same in Chromium.
 *
 * This script, in every page's head (app/layout.tsx), changes two things:
 * 1. A script file of the site's own that fails is taken out of the page at once, so the loader asks
 *    for it afresh instead of waiting two minutes on the failed copy: a passing hiccup recovers.
 * 2. The loader tries a failed file once more; if that fails too, it never answers, so React leaves
 *    the server's page as it is (readable, its links plain links) rather than show the error screen.
 *    The same holds for a file a click asks for later: the page stays where it was.
 *
 * It reaches the loader through the queue every Next.js script file registers on, self.webpackChunk_N_E
 * (Next names it after its "_N_E" library): the loader hands itself to an entry's function when it
 * starts, before React does. The loader's own file comes at the end of the page, after the head, so
 * the script is always in the queue first. Plain ES5, as it runs before any polyfill. Tested in
 * tests/keep-server-page.test.ts.
 */
export const KEEP_SERVER_PAGE_SCRIPT = `(function () {
  var own = /\\/_next\\/static\\//;
  self.addEventListener("error", function (event) {
    var file = event.target;
    if (file && file.tagName === "SCRIPT" && own.test(file.src) && file.parentNode) file.parentNode.removeChild(file);
  }, true);
  (self.webpackChunk_N_E = self.webpackChunk_N_E || []).push([["keep-server-page"], {}, function (loader) {
    var load = loader.e;
    loader.e = function (chunk) {
      return load(chunk)["catch"](function () {
        return load(chunk);
      })["catch"](function () {
        return new Promise(function () {});
      });
    };
  }]);
})();`;
