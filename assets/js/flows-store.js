/* ══════════════════════════════════════════════════════════════════════════
   flows-store.js — úložisko appky Flows v prehliadači (IndexedDB, bez servera)

   Obchody (object stores):
     decks   balík = { id, name, theme, ch: [{ n, t, s, u }], c: [karty], src, made, mod, ord }
             ch = kapitoly (u = index nadradenej kapitoly, −1/chýba = koreň), karta.c = index kapitoly (−1 = bez kapitoly)
             karta je v tvare Flows kníh (KNIHY-CORE, window.PF_KARTY.c): { i, k, f, a, m, c, s, it, d, tg, … }
     prog    postup balíka = { id: deckId, cards: { idKarty: záznam plánovača } } – záznam je ten istý ako v knihách
             (st, step, e, ivl, reps, lapses, last, due, s, d); navyše sus = pozastavená
     media   { k: deckId + "\0" + meno, deck, name, blob } – obrázky a zvuk z importu (Anki, zip)
     kv      nastavenia ("set") a denné počty ("days", rovnaké ako S.days v knihách)
   ══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  "use strict";
  var NAME = "flows", VER = 1, db = null, mem = null;

  function open() {
    return new Promise(function (res) {
      var r;
      try { r = indexedDB.open(NAME, VER); } catch (e) { mem = {}; res(null); return; }
      r.onupgradeneeded = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains("decks")) d.createObjectStore("decks", { keyPath: "id" });
        if (!d.objectStoreNames.contains("prog")) d.createObjectStore("prog", { keyPath: "id" });
        if (!d.objectStoreNames.contains("media")) d.createObjectStore("media", { keyPath: "k" });
        if (!d.objectStoreNames.contains("kv")) d.createObjectStore("kv");
      };
      r.onsuccess = function () { db = r.result; res(db); };
      r.onerror = r.onblocked = function () { mem = {}; res(null); };   // bez IndexedDB beží appka len v pamäti
    });
  }

  /* jedna transakcia; fn dostane obchod a vráti požiadavku (alebo nič) */
  function tx(store, mode, fn) {
    if (!db) return Promise.resolve(memOp(store, mode, fn));
    return new Promise(function (res, rej) {
      var t = db.transaction(store, mode), out;
      var q = fn(t.objectStore(store));
      if (q) q.onsuccess = function () { out = q.result; };
      t.oncomplete = function () { res(out); };
      t.onerror = t.onabort = function () { rej(t.error || new Error("IndexedDB")); };
    });
  }
  /* náhradné úložisko v pamäti (súkromné okno bez IndexedDB): rovnaké rozhranie */
  function memOp(store, mode, fn) {
    var m = mem[store] || (mem[store] = new Map()), out;
    var kp = store === "kv" ? null : store === "media" ? "k" : "id";
    var fake = {
      get: function (k) { out = m.get(k); },
      put: function (v, k) { m.set(kp ? v[kp] : k, v); },
      delete: function (k) {
        if (k && typeof k === "object" && "lower" in k) Array.from(m.keys()).forEach(function (x) { if (k.includes(x)) m.delete(x); });
        else m.delete(k);
      },
      getAll: function (k) {
        out = Array.from(m.entries()).filter(function (e) { return !k || k.includes(e[0]); }).map(function (e) { return e[1]; });
      },
      clear: function () { m.clear(); }
    };
    fn(fake);
    return out;
  }

  function get(store, key) { return tx(store, "readonly", function (s) { return s.get(key); }); }
  function put(store, val, key) { return tx(store, "readwrite", function (s) { s.put(val, key); }); }
  function del(store, key) { return tx(store, "readwrite", function (s) { s.delete(key); }); }
  function all(store, range) { return tx(store, "readonly", function (s) { return s.getAll(range); }); }
  function putMany(store, vals) { return tx(store, "readwrite", function (s) { vals.forEach(function (v) { s.put(v); }); }); }

  function deckRange(deck) { return IDBKeyRange.bound(deck + "\u0000", deck + "\u0000￿"); }

  root.FLOWS_DB = {
    open: open,
    decks: function () { return all("decks"); },
    saveDeck: function (d) { return put("decks", d); },
    delDeck: function (id) {
      return Promise.all([del("decks", id), del("prog", id), tx("media", "readwrite", function (s) { s.delete(deckRange(id)); })]);
    },
    progs: function () { return all("prog"); },
    saveProg: function (p) { return put("prog", p); },
    kvGet: function (k) { return get("kv", k); },
    kvPut: function (k, v) { return put("kv", v, k); },
    /* médiá */
    putMedia: function (deck, list) {   // list: [{ name, blob }]
      return putMany("media", list.map(function (x) { return { k: deck + "\u0000" + x.name, deck: deck, name: x.name, blob: x.blob }; }));
    },
    getMedia: function (deck, name) { return get("media", deck + "\u0000" + name); },
    deckMedia: function (deck) { return all("media", deckRange(deck)); },
    clearAll: function () {
      return Promise.all(["decks", "prog", "media", "kv"].map(function (s) { return tx(s, "readwrite", function (o) { o.clear(); }); }));
    },
    persist: function () { try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {} },
    usage: function () { try { return navigator.storage && navigator.storage.estimate ? navigator.storage.estimate() : Promise.resolve(null); } catch (e) { return Promise.resolve(null); } }
  };
})(window);
