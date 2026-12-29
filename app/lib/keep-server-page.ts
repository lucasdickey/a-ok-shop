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
 * This script, in every page's head (app/layout.tsx), does seven things:
 * 1. A script file of the site's own that fails is taken out of the page at once, so the loader asks
 *    for it afresh instead of waiting two minutes on the failed copy: a passing hiccup recovers.
 * 2. The loader tries a failed file once more; if that fails too, it never answers, so React leaves
 *    the server's page as it is (readable, its links plain links) rather than show the error screen.
 * 3. A shopper's click is never left dead. React keeps the unanswered request for a file that failed
 *    twice, so a link that needs it would wait for the rest of the visit. So when a file fails twice
 *    while a click on a link inside the site is still on its way, the clicked address loads in full,
 *    as a plain link would; and after any file has failed twice, every later click on such a link
 *    loads its address in full. With no click on its way (Google's renderer, or Next.js fetching a
 *    link's files ahead of time) the page stays as it is, as in point 2.
 * 4. A click is on its way only until it is done. Once its navigation has finished (the address has
 *    moved on when the loader is next asked for a file), or Back undid it, it is forgotten. A click the
 *    page takes in place never reaches the window's bubbling listener: the game window stops the header's
 *    /game link there and opens the game on the same page. Such a click is kept only until the shopper's
 *    next key or pointer press, so the game's own file failing twice straight away still loads /game in
 *    full, but a failure after they play, press Escape or close the window sends them nowhere.
 *    Nor does a click count that nothing on the page took (with preventDefault): the browser is loading its
 *    address in full already. WebKit, Safari's engine, cuts off every file still on its way as soon as such a
 *    link is clicked, and each reports an error like a failed one. Loading the address again took this page's
 *    place in the history, so Back skipped the page.
 * 5. A page never comes back dead. WebKit keeps a page that is left before all its files came, brings it back
 *    whole on Back, and doesn't ask for the cut-off files again. So when a page comes back whole and a file the
 *    server named in it failed and hasn't come since, the page loads once more. The page needs every one of those
 *    (they have an async attribute; the tags the loader adds later don't), so nothing on it worked fully, and a
 *    page that works is never loaded again. (The document listens for files that came: their load events, unlike
 *    errors, never reach the window.) With no signal, a load would swap the readable page for the browser's
 *    no-connection page, so it waits until the browser is online again.
 * 6. The loader's own file is asked for once more when it fails, under another address. Nothing on the page works
 *    without it, and nothing else asks for it again. It is also the one script the page asks for ahead of time (a
 *    preload link), and WebKit answers every later request for such a file with the first one's failure, on a
 *    reload and on every other page too: one lost file left all of the shop's buttons dead for the whole visit.
 *    An address it hasn't seen fail is a fresh request. The rule goes by the preload link, not by the file's name.
 * 7. The same goes for a photo the page asks for ahead of time (a page's main photos): one dropped connection left it
 *    missing for the whole visit in WebKit, reloads included. The copy that failed is asked for once more under
 *    another address. A photo that loads is never touched, and as the new address has no preload link, a second
 *    failure asks for nothing. The new address goes where the old one was (srcset or src), so React still swaps the
 *    photo when a shopper picks another color.
 *
 * It reaches the loader through the queue every Next.js script file registers on, self.webpackChunk_N_E
 * (Next names it after its "_N_E" library): the loader hands itself to an entry's function when it
 * starts, before React does. The loader's own file comes at the end of the page, after the head, so
 * the script is always in the queue first. Plain ES5, as it runs before any polyfill. Tested in
 * tests/keep-server-page.test.ts.
 */
export const KEEP_SERVER_PAGE_SCRIPT = `(function () {
  var own = /\\/_next\\/static\\//;
  var lost = false;
  var missing = {};
  var click = null;
  function bare(address) {
    return address.split("#")[0];
  }
  function ownFile(event) {
    var file = event.target;
    return file && file.tagName === "SCRIPT" && own.test(file.src) ? file : null;
  }
  function linkInSite(event) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
    var link = event.target;
    while (link && !(link.tagName === "A" && link.href)) link = link.parentNode;
    if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return null;
    if (link.origin !== location.origin || bare(link.href) === bare(location.href)) return null;
    return link.href;
  }
  self.addEventListener("click", function (event) {
    var address = linkInSite(event);
    if (!address) return;
    if (lost) {
      event.preventDefault();
      event.stopImmediatePropagation();
      location.assign(address);
    } else {
      click = { from: location.href, to: address, event: event, inPlace: true };
    }
  }, true);
  self.addEventListener("click", function (event) {
    if (click && click.event === event) click.inPlace = false;
  });
  function forgetInPlace() {
    if (click && click.inPlace) click = null;
  }
  self.addEventListener("pointerdown", forgetInPlace, true);
  self.addEventListener("keydown", forgetInPlace, true);
  self.addEventListener("popstate", function () {
    click = null;
  });
  function askedAhead(file) {
    return [].some.call(document.querySelectorAll('link[rel="preload"][as="script"]'), function (link) {
      return link.href === file.src;
    });
  }
  function another(address) {
    return address + (address.indexOf("?") < 0 ? "?" : "&") + "again";
  }
  function askAgain(file) {
    var again = document.createElement("script");
    again.src = another(file.getAttribute("src"));
    again.onload = function () {
      delete missing[file.src];
    };
    document.head.appendChild(again);
  }
  function askPhotoAgain(photo) {
    var ahead = [].some.call(document.querySelectorAll('link[rel="preload"][as="image"]'), function (link) {
      return photo.srcset ? link.getAttribute("imagesrcset") === photo.srcset : link.href === photo.src;
    });
    if (ahead) photo[photo.srcset ? "srcset" : "src"] = another(photo.currentSrc || photo.src);
  }
  self.addEventListener("error", function (event) {
    if (event.target && event.target.tagName === "IMG") askPhotoAgain(event.target);
    var file = ownFile(event);
    if (!file || !file.parentNode) return;
    file.parentNode.removeChild(file);
    if (!file.hasAttribute("async")) return;
    missing[file.src] = true;
    if (askedAhead(file)) askAgain(file);
  }, true);
  document.addEventListener("load", function (event) {
    var file = ownFile(event);
    if (file) delete missing[file.src];
  }, true);
  function loadIfMissing() {
    if (!Object.keys(missing).length) return;
    if (navigator.onLine === false) self.addEventListener("online", loadIfMissing);
    else location.reload();
  }
  self.addEventListener("pageshow", function (event) {
    if (event.persisted) loadIfMissing();
  });
  (self.webpackChunk_N_E = self.webpackChunk_N_E || []).push([["keep-server-page"], {}, function (loader) {
    var load = loader.e;
    loader.e = function (chunk) {
      if (click && click.from !== location.href) click = null;
      return load(chunk)["catch"](function () {
        return load(chunk);
      })["catch"](function () {
        lost = true;
        if (click && click.event.defaultPrevented && click.from === location.href) location.assign(click.to);
        click = null;
        return new Promise(function () {});
      });
    };
  }]);
})();`;
