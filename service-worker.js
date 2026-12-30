/* Flows – offline: súbory appky sa uložia pri inštalácii, potom sa podávajú z vyrovnávacej pamäte a na pozadí obnovia.
   Sťahuje sa vždy mimo pamäte prehliadača (GitHub Pages dovoľuje 10 minút starý súbor), aby sa verzie nepomiešali.
   Keď nová verzia prevezme stránku, index.html ukáže „Je nová verzia – Obnoviť“.
   Pri zmene súborov appky zvýš VERSION. Údaje (balíky, postup) sú v IndexedDB, nie tu. */
const VERSION = "10";
const CACHE = "flows-" + VERSION;
const FILES = [
  "./", "index.html", "manifest.json",
  "assets/styles/flows.css", "assets/fonts/fonts.css",
  "assets/fonts/SourceSerif4Variable-Roman.ttf.woff2", "assets/fonts/SourceSerif4Variable-Italic.ttf.woff2",
  "assets/js/karty-sm2.js", "assets/js/karty-fsrs.js", "assets/js/karty-art.js",
  "assets/js/flows-store.js", "assets/js/flows-prenos.js", "assets/js/flows-io.js", "assets/js/flows-app.js", "assets/js/vendor/fzstd.js",
  "assets/img/icon.svg", "assets/img/icon-180.png", "assets/img/icon-192.png", "assets/img/icon-512.png"
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("flows-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/__")) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true }).then((hit) => {
    const net = fetch(e.request.url, { cache: "no-cache" }).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  })));
});
