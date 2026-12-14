/* ══════════════════════════════════════════════════════════════════════════
   flows-prenos.js — Flows otvorené zo súboru (file://) sa prepne na lokálny server http://localhost:8484

   Prehliadač drží údaje (IndexedDB) zvlášť pre každý pôvod: balíky z file:// na localhoste nie sú.
   Preto zo súboru, ak beží serve.js:
     1. prvýkrát pošle celú zálohu (balíky, postup, obrázky, nastavenia, denné počty) serveru (POST /__prenos),
        poznačí si to (kv „prenesene“) a prejde na prenos.html, ktorá zálohu uloží na localhoste;
     2. odvtedy už len presmeruje na localhost.
   Ak server nebeží, appka zo súboru funguje ďalej ako doteraz.
   Na prenos.html: FLOWS_PRENOS.uloz() — vyberie zálohu zo servera, uloží ju (rovnaké id prepíše) a potvrdí.
   ══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  "use strict";
  var DB = root.FLOWS_DB, SRV = "http://localhost:8484/";

  function toData(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function fromData(url) { return fetch(url).then(function (r) { return r.blob(); }); }

  function dump() {
    return Promise.all([DB.decks(), DB.progs(), DB.kvGet("set"), DB.kvGet("days")]).then(function (x) {
      var decks = x[0] || [];
      if (!decks.length) return null;
      return Promise.all(decks.map(function (d) { return DB.deckMedia(d.id); })).then(function (lists) {
        var media = [].concat.apply([], lists.map(function (l) { return l || []; }));
        return Promise.all(media.map(function (m) {
          return toData(m.blob).then(function (u) { return { deck: m.deck, name: m.name, data: u }; });
        }));
      }).then(function (media) {
        return { v: 1, made: Date.now(), decks: decks, prog: x[1] || [], media: media, set: x[2], days: x[3] };
      });
    });
  }

  function post(p, body) {
    return fetch(SRV + p, { method: "POST", body: body, cache: "no-store" }).then(function (r) {
      if (!r.ok && r.status !== 204) throw new Error(p + ": " + r.status);
      return r;
    });
  }

  function fromFile() {
    return fetch(SRV + "__flows", { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || j.app !== "flows") throw new Error("na porte 8484 nebeží Flows");
        return DB.open().then(function () { return DB.kvGet("prenesene"); });
      })
      .then(function (done) {
        if (done) return SRV;
        return dump().then(function (d) {
          if (!d) return SRV;
          return post("__prenos", JSON.stringify(d))
            .then(function () { return DB.kvPut("prenesene", Date.now()); })
            .then(function () { return SRV + "prenos.html"; });
        });
      })
      .then(function (url) { location.replace(url + location.hash); }, function () { /* server nebeží → ostaň zo súboru */ });
  }

  /* → počet uložených balíkov (0 = nebolo čo preniesť) */
  function uloz() {
    return post("__prenos/vyber").then(function (r) {
      if (r.status === 204) return 0;
      return r.json().then(function (d) {
        return DB.open()
          .then(function () { return Promise.all(d.decks.map(DB.saveDeck)); })
          .then(function () { return Promise.all((d.prog || []).map(DB.saveProg)); })
          .then(function () {
            return Promise.all((d.media || []).map(function (m) {
              return fromData(m.data).then(function (b) { return DB.putMedia(m.deck, [{ name: m.name, blob: b }]); });
            }));
          })
          .then(function () { return d.set != null ? DB.kvPut("set", d.set) : null; })
          .then(function () { return d.days != null ? DB.kvPut("days", d.days) : null; })
          .then(function () { return post("__prenos/hotovo"); })
          .then(function () { return d.decks.length; });
      });
    });
  }

  root.FLOWS_PRENOS = { uloz: uloz };
  if (location.protocol === "file:" && DB) fromFile();
})(window);
