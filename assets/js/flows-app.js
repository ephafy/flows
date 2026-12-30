/* ══════════════════════════════════════════════════════════════════════════
   flows-app.js — Flows: všeobecná appka na kartičky (balíky s kapitolami, import, export)

   Vľavo menu balíkov: balík → kapitoly → podkapitoly. Začiarkavanie kombinuje (viac balíkov aj kapitol naraz),
   ťuknutie na názov vyberie len to. Uložené kombinácie = „Výbery“.
   V strede kanál Flows ako v knihách (KNIHY-CORE): natívne rolovanie po karte, ťuknutie ukáže odpoveď,
   hodnotenie 1–4 vpravo kartu neposunie (dá sa zapnúť posun v Nastaveniach).
     Skúšať = opakovanie v odstupoch (Anki SM-2 alebo FSRS – tie isté súbory karty-sm2.js / karty-fsrs.js ako v knihách)
     Učiť   = výber po poradí (balík → kapitola → karta), Neviem/Ťažké sa zopakujú na konci kapitoly, miesto sa pamätá
   Klávesy: ↑ ↓ (j k) karty · medzera/Enter odpoveď · 1–4 hodnotenie · E úprava karty · Esc zavrie okno
   ══════════════════════════════════════════════════════════════════════════ */
(function () {
  "use strict";
  var DB = window.FLOWS_DB, IO = window.FLOWS_IO, SM = window.PF_SM2, FS = window.PF_FSRS, ART = window.PF_KARTY_ART;
  var $ = function (id) { return document.getElementById(id); };
  var esc = IO.esc, plain = IO.plain;
  var HOUR = 3600000, DAY = 86400000, LEARN_AHEAD = 20 * 60000, RECENT = 4, AHEAD = 3, WIN = 2;
  var NAME = { 1: "Neviem", 2: "Ťažké", 3: "Viem", 4: "Ľahké" };
  var ICON = {
    1: '<path d="M6 6l12 12M18 6L6 18"/>',
    2: '<path d="M4 9c3-3 5-3 8 0s5 3 8 0M4 16c3-3 5-3 8 0s5 3 8 0"/>',
    3: '<path d="M5 12.5l4.5 4.5L19 7"/>',
    4: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>'
  };
  var KIND = { p: "pojem", q: "otázka", z: "doplň", e: "eponym", l: "cudzí názov", d: "choroba", w: "prečo", s: "kostra", i: "úloha" };
  var SVG = function (p, cls) { return '<svg viewBox="0 0 24 24"' + (cls ? ' class="' + cls + '"' : "") + ">" + p + "</svg>"; };

  /* ── stav ──────────────────────────────────────────────────────────── */
  var decks = [], byDeck = {}, prog = {}, days = {}, set = defaults(), ver = 0;
  function defaults() {
    return { v: 1, algo: "anki", retention: 0.9, newDay: 20, revDay: 0, order: "seq", auto: 0, z: 1, motion: 1, ucSkip: 0, dbl: { l: 1, r: 3 },
      mode: "sk", lp: {}, mixes: [], sel: {}, open: {}, extra: {} };
  }
  function P(d) { return prog[d.id] || (prog[d.id] = { id: d.id, cards: {} }); }
  function rec(d, c) { return P(d).cards[c.i]; }

  var timers = {};
  function later(key, fn, ms) { clearTimeout(timers[key]); timers[key] = setTimeout(function () { delete timers[key]; fn(); }, ms || 400); }
  function saveSet() { later("set", function () { DB.kvPut("set", set); }); }
  function saveDays() { later("days", function () { DB.kvPut("days", days); }); }
  function saveProg(d) { later("p:" + d.id, function () { DB.saveProg(P(d)); }); }
  function flush() { return Promise.all([DB.kvPut("set", set), DB.kvPut("days", days)].concat(decks.map(function (d) { return prog[d.id] && DB.saveProg(prog[d.id]); }))); }
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", function () { if (document.hidden) flush(); });

  /* plánovač: predvolene ako Anki (SM-2), FSRS v Nastaveniach – rovnako ako Flows v knihách */
  var fuzzU = 0.5, sched = null;
  function makeSched() { sched = set.algo === "fsrs" ? FS.create({ retention: set.retention, random: function () { return fuzzU; } }) : SM.create(); }
  function hashId(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function forAlgo(r) {
    if (!r) return {};
    if (set.algo !== "fsrs" || r.s != null || r.st !== FS.REVIEW) return r;
    return Object.assign({}, r, { s: Math.max(r.ivl || 1, 1), d: 5 });
  }
  function seed(id, r) { fuzzU = (hashId(id + ":" + ((r && r.reps) || 0)) % 10000) / 10000; }
  function review(r, g, now, id) { seed(id, r); return sched.review(forAlgo(r), g, now, id); }
  function preview(r, now, id) { seed(id, r); return sched.preview(forAlgo(r), now, id); }
  function dayKey(t) {
    var d = new Date((t || Date.now()) - 4 * HOUR);
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }
  function today() { var k = dayKey(); return days[k] || (days[k] = { n: 0, r: 0, ok: 0 }); }
  function dayEnd() { return SM.dayStart(SM.dayIndex(Date.now()) + 1); }

  /* ── balíky a kapitoly ─────────────────────────────────────────────── */
  function index() {
    /* poradie balíkov je v nastaveniach (set.dorder) – presun nemusí prepisovať celé balíky */
    var pos = {}; (set.dorder || []).forEach(function (id, i) { pos[id] = i; });
    decks.sort(function (a, b) { return (pos[a.id] != null ? pos[a.id] : 1e6 + (a.ord || 0)) - (pos[b.id] != null ? pos[b.id] : 1e6 + (b.ord || 0)); });
    byDeck = {};
    decks.forEach(function (d) {
      byDeck[d.id] = d;
      d.ch = d.ch || []; d.c = d.c || [];
      var kids = {}, rank = {}, pre = [];
      d.ch.forEach(function (c, i) { var u = c.u != null && c.u >= 0 && c.u < d.ch.length && c.u !== i ? c.u : -1; (kids[u] || (kids[u] = [])).push(i); });
      (function walk(u, depth) { (kids[u] || []).forEach(function (i) { if (rank[i] != null) return; rank[i] = pre.length; pre.push({ i: i, depth: depth }); walk(i, depth + 1); }); })(-1, 0);
      d.ch.forEach(function (c, i) { if (rank[i] == null) { rank[i] = pre.length; pre.push({ i: i, depth: 0 }); } });   // poškodený strom
      d._kids = kids; d._rank = rank; d._pre = pre;
      d._loose = d.c.some(function (c) { return !(c.c >= 0 && c.c < d.ch.length); });
      d._order = d.c.map(function (c, i) { return i; }).sort(function (a, b) {
        var ra = d.c[a].c >= 0 && d.c[a].c < d.ch.length ? rank[d.c[a].c] : -1, rb = d.c[b].c >= 0 && d.c[b].c < d.ch.length ? rank[d.c[b].c] : -1;
        return ra - rb || a - b;
      });
    });
    ver++;
  }
  function desc(d, ci) { var out = [ci]; (d._kids[ci] || []).forEach(function (k) { out = out.concat(desc(d, k)); }); return out; }
  function chName(d, ci) { var c = d.ch[ci]; return c ? (c.n ? c.n + " " : "") + c.t : "Bez kapitoly"; }
  function chOfCard(d, c) { return c.c >= 0 && c.c < d.ch.length ? c.c : -1; }

  /* výber: set.sel[deckId] = "all" | [indexy kapitol, −1 = bez kapitoly] */
  function selOf(d) { return set.sel[d.id]; }
  function chOn(d, ci) { var s = selOf(d); return s === "all" || (Array.isArray(s) && s.indexOf(ci) >= 0); }
  function normSel(d) {
    var s = selOf(d); if (s === "all" || !s) return;
    s = s.filter(function (x, i, a) { return a.indexOf(x) === i && x < d.ch.length; });
    var full = d.ch.every(function (c, i) { return s.indexOf(i) >= 0; }) && (!d._loose || s.indexOf(-1) >= 0);
    if (!s.length) delete set.sel[d.id]; else set.sel[d.id] = full ? "all" : s;
  }
  function allIdx(d) { var a = d.ch.map(function (c, i) { return i; }); if (d._loose) a.push(-1); return a; }
  function toggleSel(d, ci, on) {
    var s = selOf(d), list = s === "all" ? allIdx(d) : (s || []).slice(), part = ci === -2 ? allIdx(d) : ci === -1 ? [-1] : desc(d, ci);
    if (ci === -2) { if (on) set.sel[d.id] = "all"; else delete set.sel[d.id]; ver++; return; }
    part.forEach(function (x) { var k = list.indexOf(x); if (on && k < 0) list.push(x); if (!on && k >= 0) list.splice(k, 1); });
    set.sel[d.id] = list; normSel(d); ver++;
  }
  function solo(d, ci) {
    set.sel = {};
    if (ci === -2) set.sel[d.id] = "all"; else { set.sel[d.id] = ci === -1 ? [-1] : desc(d, ci); normSel(d); }
    ver++;
  }
  function selKey() {
    return decks.filter(selOf).map(function (d) { var s = selOf(d); return d.id + "=" + (s === "all" ? "*" : s.slice().sort(function (a, b) { return a - b; }).join(",")); }).join("|") + (flt ? "|q=" + flt : "");
  }

  /* karty výberu v poradí: balík → kapitola (strom) → karta; hľadanie (flt) ide cez všetky balíky */
  var flt = "", fltNorm = "", selCache = { v: -1, list: [] };
  function norm(s) { return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  /* text karty na hľadanie (otázka, odpoveď, doplnok, možnosti a vysvetlenie testu), bez diakritiky */
  function hay(c) {
    if (c._h == null) Object.defineProperty(c, "_h", { value: norm(plain(c.f) + " " + plain(c.a) + " " + plain(c.m || "") + " " + (c.d && c.d.o ? plain(c.d.o.join(" ")) + " " + plain(c.d.w || "") : "")), writable: true });
    return c._h;
  }
  function selCards() {
    if (selCache.v === ver) return selCache.list;
    var list = [];
    decks.forEach(function (d) {
      if (!flt && !selOf(d)) return;
      d._order.forEach(function (k) {
        var c = d.c[k];
        if (flt) { if (hay(c).indexOf(fltNorm) < 0) return; }
        else if (!chOn(d, chOfCard(d, c))) return;
        list.push({ d: d, c: c, gid: d.id + "/" + c.i });
      });
    });
    selCache = { v: ver, list: list };
    return list;
  }

  /* ── fronty ako v Anki ─────────────────────────────────────────────── */
  function classify(r, now, end) {
    if (r && r.sus) return "s";
    if (!r || !r.st) return "n";
    if (r.st === 1 || r.st === 3) return r.due <= now ? "l" : r.due <= now + LEARN_AHEAD ? "a" : "w";
    return r.due < end ? "r" : "w";
  }
  function pools(now) {
    var end = dayEnd(), o = { learn: [], ahead: [], rev: [], fresh: [] };
    selCards().forEach(function (x) {
      var r = rec(x.d, x.c), k = classify(r, now, end);
      if (k === "n") o.fresh.push(x); else if (k === "l") o.learn.push(x); else if (k === "a") o.ahead.push(x); else if (k === "r") o.rev.push(x);
    });
    var due = function (a, b) { return rec(a.d, a.c).due - rec(b.d, b.c).due; };
    o.learn.sort(due); o.ahead.sort(due);
    var dk = dayKey();
    o.rev.sort(function (a, b) { return SM.dayIndex(rec(a.d, a.c).due) - SM.dayIndex(rec(b.d, b.c).due) || hashId(a.gid + dk) - hashId(b.gid + dk); });
    if (set.order === "rnd") o.fresh.sort(function (a, b) { return hashId(a.gid + dk) - hashId(b.gid + dk); });
    return o;
  }
  function newLeft() {
    var x = set.extra[dayKey()] || 0, pend = items.filter(function (it, i) { return i >= cur && !it.g && it.wasNew; }).length;
    return Math.max(0, set.newDay + x - today().n - pend);
  }
  function revLeft() { return set.revDay > 0 ? Math.max(0, set.revDay - (today().r - today().n)) : Infinity; }

  /* ── kanál ─────────────────────────────────────────────────────────── */
  var feed = $("feed"), items = [], cur = 0, S = null, endT = 0;
  function H() { return feed.clientHeight || 1; }
  function restart() {
    items = []; cur = 0; feed.innerHTML = ""; clearInterval(endT);
    S = { mode: set.mode, key: selKey(), k: 0, rep: [], seq: null, pos: 0 };
    if (S.mode === "uc") {
      var end = dayEnd(), now = Date.now();
      S.seq = selCards().filter(function (x) {
        var r = rec(x.d, x.c);
        if (r && r.sus) return false;
        return !(set.ucSkip && r && r.st === 2 && r.ivl >= 21 && classify(r, now, end) !== "r");
      });
      S.pos = Math.min(set.lp[S.key] || 0, Math.max(0, S.seq.length - 1));
      if (S.pos >= S.seq.length) S.pos = 0;
    }
    fill(); paint(); feed.scrollTop = 0; top(); side(); amb();
  }
  function next() {
    var now = Date.now(), pend = {}, recent = {};
    items.forEach(function (it, i) { if (it.end) return; if (i >= cur && !it.g) pend[it.gid] = 1; });
    items.slice(-RECENT).forEach(function (it) { if (!it.end) recent[it.gid] = 1; });
    var free = function (x) { return !pend[x.gid] && !recent[x.gid]; };
    if (S.mode === "uc") {
      var nx = S.seq[S.pos], ck = nx ? nx.d.id + ":" + chOfCard(nx.d, nx.c) : "";
      for (var j = 0; j < S.rep.length; j++) {
        var rp = S.rep[j];
        if ((rp.ck !== ck) && free(rp)) { S.rep.splice(j, 1); return { x: rp, rep: 1 }; }
      }
      while (S.pos < S.seq.length) { var x = S.seq[S.pos++]; if (!pend[x.gid]) return { x: x, seq: S.pos - 1 }; }
      for (var k = 0; k < S.rep.length; k++) if (!pend[S.rep[k].gid]) return { x: S.rep.splice(k, 1)[0], rep: 1 };
      return null;
    }
    var p = pools(now), first = function (l) { for (var i = 0; i < l.length; i++) if (free(l[i])) return l[i]; return null; };
    var l = first(p.learn);
    if (l) return { x: l };
    var nl = newLeft(), rv = revLeft() > 0 ? first(p.rev) : null, fr = nl > 0 ? first(p.fresh) : null;
    S.k++;
    /* nové sa primiešajú medzi opakovania rovnomerne (ako Anki), keď je oboch dosť */
    var every = rv && fr ? Math.max(2, Math.round((p.rev.length + nl) / Math.max(1, Math.min(nl, p.fresh.length)))) : 0;
    if (rv && fr && S.k % every === 0) return { x: fr, wasNew: 1 };
    if (rv) return { x: rv };
    if (fr) return { x: fr, wasNew: 1 };
    var a = first(p.ahead);
    if (a) return { x: a };
    /* malý výber: karta v učení smie prísť aj krátko po sebe, len nie dvakrát za sebou */
    var last = items.length && !items[items.length - 1].end ? items[items.length - 1].gid : "";
    var fb = function (l) { for (var i = 0; i < l.length; i++) if (!pend[l[i].gid] && l[i].gid !== last) return l[i]; return null; };
    var z = fb(p.learn) || fb(p.ahead);
    return z ? { x: z } : null;
  }
  function addItem(n) {
    var it = { gid: n.x.gid, d: n.x.d, c: n.x.c, seq: n.seq, rep: n.rep, wasNew: n.wasNew || (!rec(n.x.d, n.x.c) || !rec(n.x.d, n.x.c).st ? 1 : 0), open: false, g: 0 };
    items.push(it);
    var pg = document.createElement("div"); pg.className = "kt-page"; feed.appendChild(pg);
  }
  function fill() {
    if (items.length && items[items.length - 1].end) return;
    while (items.length - cur <= AHEAD) {
      var n = next();
      if (!n) { items.push({ end: 1 }); var pg = document.createElement("div"); pg.className = "kt-page kt-endp"; feed.appendChild(pg); break; }
      addItem(n);
    }
  }
  /* koncová karta: keď medzitým dozrela karta v učení (o minútu, o 10 minút), nahradí ju */
  function refreshEnd() {
    var last = items.length - 1;
    if (last < 0 || !items[last].end) return;
    var n = next();
    if (!n) { if (cur === last) render(last, true); return; }
    items.pop(); feed.lastChild.remove();
    addItem(n); fill(); paint(); top();
  }
  function paint() {
    var pages = feed.children;
    for (var i = 0; i < pages.length; i++) {
      var want = Math.abs(i - cur) <= WIN;
      if (want && !pages[i].dataset.r) render(i);
      else if (!want && pages[i].dataset.r) { pages[i].innerHTML = ""; delete pages[i].dataset.r; }
      pages[i].classList.toggle("run", Math.abs(i - cur) <= 1);
    }
  }
  function setCur(i) {
    i = Math.max(0, Math.min(items.length - 1, i));
    if (i === cur) return;
    pendFlush(); cancelHold(); closeRadial();
    cur = i;
    var it = items[cur];
    if (S.mode === "uc" && it && it.seq != null) { set.lp[S.key] = it.seq; saveSet(); }
    fill(); paint(); top(); amb();
    clearInterval(endT);
    if (it && it.end) endT = setInterval(refreshEnd, 15000);
  }
  var raf = 0;
  feed.addEventListener("scroll", function () {
    if (raf) return;
    raf = requestAnimationFrame(function () { raf = 0; setCur(Math.round(feed.scrollTop / H())); });
  }, { passive: true });
  function goTo(i, instant) { feed.scrollTo({ top: Math.max(0, i) * H(), behavior: instant ? "auto" : "smooth" }); }
  addEventListener("resize", function () { later("rs", function () { feed.scrollTop = cur * H(); }, 120); });

  /* ── vykreslenie karty ─────────────────────────────────────────────── */
  var artCache = {};
  function artOf(it) {
    var a = artCache[it.gid];
    if (!a) a = artCache[it.gid] = ART.art({ i: it.gid, f: it.c.f, a: it.c.a || "", k: it.c.k, z: 0 });
    return a;
  }
  function mediaize(h) {   // relatívny obrázok/zvuk z balíka → data-m, adresa sa doplní z IndexedDB
    return String(h || "").replace(/(<(?:img|audio|source)\b[^>]*?)\ssrc\s*=\s*(["'])(.*?)\2/gi, function (m, pre, q, src) {
      return /^(https?:|data:|blob:)/i.test(src) ? m : pre + ' data-m="' + src + '"';
    });
  }
  var mediaUrls = {};
  function mediaUrl(deck, name) {
    var k = deck + "\u0000" + name;
    if (!mediaUrls[k]) {
      mediaUrls[k] = DB.getMedia(deck, name).then(function (m) {
        if (!m) { var dn = ""; try { dn = decodeURIComponent(name); } catch (e) {} if (dn && dn !== name) return DB.getMedia(deck, dn); }
        return m;
      }).then(function (m) { return m ? URL.createObjectURL(m.blob) : null; });
    }
    return mediaUrls[k];
  }
  function resolveMedia(el, deck) {
    el.querySelectorAll("[data-m]").forEach(function (x) {
      var n = x.getAttribute("data-m");
      mediaUrl(deck, n).then(function (u) {
        if (u) { x.src = u; if (x.tagName === "SOURCE" && x.parentNode.load) x.parentNode.load(); }
        else if (x.tagName === "IMG") { x.alt = "🖼 " + n; x.classList.add("miss"); }
      });
    });
  }
  function fsClass(h) { var n = plain(h).length; return n <= 24 ? "s1" : n <= 70 ? "s2" : n <= 160 ? "s3" : n <= 320 ? "s4" : "s5"; }
  function ivlLabel(it, now) {
    var r = it.g ? it.prev : rec(it.d, it.c), pv = preview(r || {}, now, it.c.i), out = {};
    [1, 2, 3, 4].forEach(function (g) { out[g] = FS.label(pv[g].due - now); });
    return out;
  }
  function railHtml(it) {
    var lab = ivlLabel(it, Date.now());
    return '<aside class="kt-rail" aria-label="Hodnotenie">' + [1, 2, 3, 4].map(function (g) {
      return '<button type="button" class="kt-rate r' + g + (it.g === g ? " sel" : "") + '" data-g="' + g + '" aria-pressed="' + (it.g === g) + '" title="' + NAME[g] + " (" + g + ')">' +
        '<span class="i">' + SVG(ICON[g]) + "</span><b>" + NAME[g] + "</b><small>" + esc(lab[g] || "") + "</small></button>";
    }).join("") + '<button type="button" class="kt-more" data-more aria-label="Viac">' + SVG('<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>') + "</button></aside>";
  }
  /* viac správnych: d.ks > 1, alebo d.mc = správnych môže byť 0 až všetky (vždy sa vyhodnocuje tlačidlom).
     Test bez kľúča sa správa ako 0 až všetky: označíš, čo považuješ za správne (aj nič), a vyhodnotíš tlačidlom –
     inak by otázka, kde neplatí ani jedna možnosť, nemala ako skončiť. */
  function noKeyD(d) { return !d.mc && !(d.ks && d.ks.length) && !(d.k >= 0); }
  function anyN(d) { return !!(d.mc || noKeyD(d)); }
  function isMulti(d) { return !!(anyN(d) || (d.ks && d.ks.length > 1)); }
  function abcHtml(it) {
    var c = it.c, d = c.d, multi = isMulti(d), st = it.st;
    if (!st) {
      var fx = d.fx || [], idx = d.o.map(function (x, i) { return i; }).filter(function (i) { return fx.indexOf(i) < 0; });
      for (var i = idx.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
      st = it.st = { o: idx.concat(fx), p: [], done: false };
    }
    var good = IO.keysOf(c), nokey = !IO.hasKey(c);
    var h = '<div class="kt-abc' + (st.done ? " done" : "") + (nokey ? " nokey" : "") + (d.o.join("").length > 360 ? " tight" : "") + '">' + st.o.map(function (n, j) {
      var cls = "kt-op";
      if (st.p.indexOf(n) >= 0) cls += " pick";
      if (st.done && !nokey) { if (good.indexOf(n) >= 0) cls += " ok" + (d.mc && st.p.indexOf(n) < 0 ? " miss" : ""); else if (st.p.indexOf(n) >= 0) cls += " bad"; }
      return '<button type="button" class="' + cls + '" data-o="' + n + '"><i>' + String.fromCharCode(65 + j) + "</i><span>" + mediaize(d.o[n]) + "</span></button>";
    }).join("") + "</div>";
    if (multi && !st.done) h += '<button type="button" class="kt-btn pri kt-chk" data-check>Vyhodnotiť' + (st.p.length ? " (" + st.p.length + ")" : anyN(d) ? " – žiadna nie je správna" : "") + "</button>";
    if (multi && !st.done && !nokey) h = '<p class="kt-hint2">' + (d.mc ? "Správnych môže byť 0 až " + d.o.length + " – označ všetky správne" : "Viac správnych odpovedí") + "</p>" + h;
    if (nokey && !st.done) h = '<p class="kt-hint2">Správna odpoveď v zdroji chýba – označ, čo platí (0 až ' + d.o.length + '), vyhodnoť a potom to môžeš uložiť</p>' + h;
    return h;
  }
  function answerHtml(it) {
    var c = it.c, h = "";
    if (c.it === "abc" && c.d) {
      var w = c.d.w || "", st = it.st;
      if (!IO.hasKey(c) && st && st.done) {
        var L = st.p.map(function (n) { return String.fromCharCode(65 + st.o.indexOf(n)); }).sort();
        h += '<div class="kt-nokey"><p>Túto otázku zdroj nemá vyriešenú. Ohodnoť sa sám, alebo ulož svoju voľbu ako správnu.</p>' +
          '<button type="button" class="kt-btn pri" data-setkey="' + st.p.join(",") + '">✓ ' +
          (L.length ? (L.length > 1 ? "Správne sú „" + L.join(", ") + "“" : "„" + L[0] + "“ je správna") : "Žiadna nie je správna") + " – uložiť</button></div>";
      }
      if (c.d.mc && st && st.done) {
        var g0 = IO.keysOf(c), ok0 = st.p.length === g0.length && st.p.every(function (x) { return g0.indexOf(x) >= 0; });
        h += '<p class="kt-mcres ' + (ok0 ? "ok" : "no") + '">' + (ok0 ? "✓ Správne" : "✗ Nesprávne") + " · " +
          (g0.length ? "správne: " + g0.map(function (k) { return String.fromCharCode(65 + st.o.indexOf(k)); }).sort().join(", ") : "žiadna z možností nie je správna") + "</p>";
      }
      if (c.d.gen && (!st || st.done)) h += '<p class="kt-gen">Nesprávne možnosti vybrala appka z iných odpovedí balíka.</p>';
      return h + (w ? '<div class="kt-d kt-w">' + mediaize(w) + "</div>" : "");
    }
    if (!c.cz && c.a) h += '<div class="kt-d ' + (plain(c.a).length > 420 ? "long" : "") + '">' + mediaize(c.a) + "</div>";
    if (c.e) h += '<p class="kt-y">' + c.e + "</p>";
    if (c.x && c.x.t) h += '<p class="kt-x">' + c.x.t + "</p>";
    if (c.r && c.r.length) h += '<ul class="kt-r">' + c.r.map(function (x) { return "<li" + (x.k ? ' class="' + esc(x.k) + '"' : "") + ">" + x.t + "</li>"; }).join("") + "</ul>";
    if (c.m && c.m !== c.a) h += '<div class="kt-m">' + mediaize(c.m) + "</div>";
    if (c.p && c.p.s) h += '<figure class="kt-fig"><img src="' + esc(c.p.s) + '" alt="' + esc(c.p.a || "") + '" loading="lazy">' + (c.p.cr ? "<figcaption>" + esc(c.p.cr) + "</figcaption>" : "") + "</figure>";
    if (c.tg && c.tg.length) h += '<p class="kt-tags">' + c.tg.map(function (t) { return "#" + esc(t); }).join(" ") + "</p>";
    return h;
  }
  function render(i) {
    var pg = feed.children[i], it = items[i];
    if (!pg) return;
    pg.dataset.r = 1;
    if (it.end) { pg.innerHTML = endHtml(); return; }
    var c = it.c, d = it.d, a = artOf(it), abc = c.it === "abc" && c.d && c.d.o;
    var chip = (c.it === "abc" ? "test" : KIND[c.k] || "karta") + (it.rep ? " · znova" : "") + (it.wasNew && !it.rep ? " · nová" : "");
    var ci = chOfCard(d, c), front = mediaize(c.f);
    var body = (a.hero && !abc && plain(c.f).length < 60 ? '<div class="kt-hero" style="' + a.heroStyle + '">' + a.hero + "</div>" : "") +
      '<span class="kt-chip">' + esc(chip) + "</span>" +
      (c.cz ? '<div class="kt-f ' + fsClass(c.f) + '"><div class="fq">' + front + '</div><div class="fa">' + mediaize(c.a) + "</div></div>"
            : '<div class="kt-f ' + fsClass(c.f) + '">' + front + "</div>") +
      (abc ? abcHtml(it) : '<p class="kt-hint">Ťukni pre odpoveď</p>') +
      '<div class="kt-a"><i class="kt-line"></i>' + answerHtml(it) + "</div>";
    pg.innerHTML = '<div class="kt-slide' + (abc ? " abc" : "") + (c.k === "p" || c.k === "e" ? "" : " q") + (it.open ? " open" : "") + '" data-i="' + i + '"' + (it.g ? ' data-g="' + it.g + '"' : "") + ' style="--ac:' + a.accent + '">' +
      '<div class="kt-bg"><div class="kt-bgz" style="' + a.openStyle + '">' + a.grad + a.html + "</div></div>" +
      '<div class="kt-body"><div class="kt-in">' + body + "</div></div>" + railHtml(it) +
      '<div class="kt-meta"><button type="button" class="kt-who" data-where title="Len táto kapitola"><span class="kt-av" style="background:' + esc(color(d)) + '">' + esc(mono(d.name)) + "</span><b>" + esc(d.name) + "</b></button>" +
      '<span class="kt-sec">' + esc(ci >= 0 ? chName(d, ci) : "") + "</span></div></div>";
    resolveMedia(pg, d.id);
  }
  function mono(n) {
    var w = String(n || "?").split(/[^\p{L}\d]+/u).filter(Boolean);
    return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || "?").slice(0, 2)).toUpperCase();
  }
  /* farba balíka: vlastná (Upraviť balík) alebo stála z id */
  var COLORS = ["#7350b8", "#c54e62", "#2e7d61", "#1d5fa8", "#a15c07", "#8b2fc9", "#0e8070", "#b0265e", "#4c7a12", "#0369a1", "#a43e12", "#5b5393"];
  function color(d) { return d.theme || COLORS[hashId(d.id) % COLORS.length]; }
  function rerender(i) { var pg = feed.children[i]; if (pg && pg.dataset.r) render(i); }

  function endHtml() {
    var h = "", sel = selCards().length, now = Date.now();
    if (!decks.length) {
      h = '<div class="big">📚</div><h2>Zatiaľ žiadne balíky</h2><p>Importuj otázky (Anki, txt, csv, Excel, Flows…) alebo vytvor nový balík.</p>' +
        '<button type="button" class="kt-btn pri" data-act="import">Importovať</button> <button type="button" class="kt-btn" data-act="newdeck">Nový balík</button>';
    } else if (!sel) {
      h = '<div class="big">☰</div><h2>Vyber, čo sa chceš učiť</h2><p>V menu vľavo začiarkni balíky alebo kapitoly. Ťuknutie na názov vyberie len ten.</p>' +
        '<button type="button" class="kt-btn pri" data-act="menu">Otvoriť menu</button>';
    } else if (S.mode === "uc") {
      h = '<div class="big">🏁</div><h2>Prešiel si celý výber</h2><p>' + sel + " kariet.</p>" +
        '<button type="button" class="kt-btn pri" data-act="fromstart">Od začiatku</button> <button type="button" class="kt-btn" data-act="sk">Skúšať sa</button>';
    } else {
      var p = pools(now), t = today(), wait = p.ahead.length ? rec(p.ahead[0].d, p.ahead[0].c).due - now : 0;
      h = '<div class="big">✓</div><h2>Na dnes hotovo</h2><p>Dnes: ' + t.r + " " + plural(t.r, "karta", "karty", "kariet") + (t.r ? " · " + Math.round(t.ok / t.r * 100) + " % správne" : "") + "</p>" +
        (wait > 0 ? "<p>Ďalšia karta v učení o " + FS.label(wait) + ".</p>" : "") +
        (p.fresh.length ? '<p class="dim">Nových ešte ' + p.fresh.length + ".</p>" : "") +
        (p.fresh.length ? '<button type="button" class="kt-btn pri" data-act="more">+10 nových</button> ' : "") +
        '<button type="button" class="kt-btn" data-act="uc">Učiť sa po poradí</button>';
    }
    return '<div class="kt-slide kt-end"><div class="kt-body"><div class="kt-in">' + h + "</div></div></div>";
  }
  function plural(n, a, b, c) { return n === 1 ? a : n >= 2 && n <= 4 ? b : c; }

  /* ── hodnotenie ────────────────────────────────────────────────────── */
  function unapply(it) {
    var pc = P(it.d).cards;
    if (it.prev === undefined) delete pc[it.c.i]; else pc[it.c.i] = it.prev;
    var t = today(); if (it.dd) { t.r = Math.max(0, t.r - 1); t.n = Math.max(0, t.n - it.dd.n); t.ok = Math.max(0, t.ok - it.dd.ok); }
    it.g = 0; it.dd = null;
  }
  /* keep: dvojklik a podržanie hodnotenie nezrušia (len tlačidlo a kláves ho prepínajú) */
  function mark(i, g, quiet, keep) {
    var it = items[i]; if (!it || it.end) return;
    var same = it.g === g;
    if (same && keep) return;
    if (it.g) unapply(it);
    if (!same) {
      var now = Date.now(), r = rec(it.d, it.c), isNew = !r || !r.st;
      it.prev = r ? JSON.parse(JSON.stringify(r)) : undefined;
      var nr = review(r || {}, g, now, it.c.i);
      if (r && r.sus) nr.sus = 1;
      P(it.d).cards[it.c.i] = nr;
      var t = today(); t.r++; if (isNew) t.n++; if (g >= 3) t.ok++;
      it.dd = { n: isNew ? 1 : 0, ok: g >= 3 ? 1 : 0 };
      it.g = g;
      if (S.mode === "uc" && g <= 2 && !S.rep.some(function (x) { return x.gid === it.gid; })) S.rep.push({ d: it.d, c: it.c, gid: it.gid, ck: it.d.id + ":" + chOfCard(it.d, it.c) });
    }
    saveProg(it.d); saveDays();
    var pg = feed.children[i], sl = pg && pg.querySelector(".kt-slide");
    if (sl) {
      if (it.g) sl.setAttribute("data-g", it.g); else sl.removeAttribute("data-g");
      sl.querySelectorAll(".kt-rate").forEach(function (b) {
        var on = +b.dataset.g === it.g; b.classList.toggle("sel", on); b.setAttribute("aria-pressed", on);
        if (on && !quiet) { b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); }
      });
    }
    later("cnt", function () { top(); side(); }, 250);
    if (it.g && set.auto && !quiet && i === cur) setTimeout(function () { if (cur === i) goTo(i + 1); }, 380);
  }
  function reveal(i, force) {
    var it = items[i]; if (!it || it.end) return;
    it.open = force != null ? force : !it.open;
    var sl = feed.children[i] && feed.children[i].querySelector(".kt-slide");
    if (sl) sl.classList.toggle("open", it.open);
  }
  function abcPick(i, n) {
    var it = items[i], d = it.c.d, st = it.st; if (!st || st.done) return;
    var multi = isMulti(d);
    if (multi) { var k = st.p.indexOf(n); if (k >= 0) st.p.splice(k, 1); else st.p.push(n); rerender(i); return; }
    st.p = [n]; abcDone(i);
  }
  function abcDone(i) {
    var it = items[i], d = it.c.d, st = it.st, good = IO.keysOf(it.c);
    st.done = true;
    if (!good.length && !d.mc) { it.open = true; rerender(i); return; }   // bez kľúča: hodnotí sa ručne
    var ok = st.p.length === good.length && st.p.every(function (x) { return good.indexOf(x) >= 0; });
    it.open = true;
    rerender(i);
    if (!it.g) mark(i, ok ? 4 : 1, true);   // správne = Ľahké, nesprávne = Neviem
    else mark(i, it.g, true);   // len prekreslí pás
  }
  /* test bez kľúča: zvolená možnosť sa uloží ako správna (a rovnaká otázka v ostatných balíkoch sa doplní tiež) */
  async function setKey(i, ns) {
    var it = items[i], c = it.c, d = it.d;
    /* uloží sa ako 0 až všetky (tak sa otázka aj vyhodnocovala) – platí aj pre „žiadna nie je správna“ */
    c.d.mc = 1; c.d.ks = ns.slice(); c.d.k = ns.length ? ns[0] : -1;
    c.a = ns.length ? ns.map(function (n) { return c.d.o[n]; }).join("; ") : "Žiadna z možností nie je správna";
    d.mod = Date.now();
    await DB.saveDeck(d);
    var more = await fillLibrary();
    it.st.done = false; it.st.p = ns.slice();
    abcDone(i);
    toast("Uložené" + (more ? " · doplnené aj v " + more + " " + plural(more, "ďalšej karte", "ďalších kartách", "ďalších kartách") : ""));
  }
  /* testy bez kľúča vo všetkých balíkoch ← rovnaké otázky s kľúčom inde; vráti počet doplnených */
  async function fillLibrary() {
    var ix = IO.keyIndex(decks), n = 0;
    for (var j = 0; j < decks.length; j++) {
      var k = IO.fillKeys(decks[j], ix);
      if (k) { n += k; decks[j].mod = Date.now(); await DB.saveDeck(decks[j]); }
    }
    return n;
  }

  /* ── udalosti kanála ───────────────────────────────────────────────── */
  /* ťuknutie × dvojklik: po prvom ťuknutí sa karta ani pozadie nezmení (pri dvojkliku by to bliklo), hneď sa ukáže len
     krúžok pod prstom. Odpoveď sa odkryje, ak do dblWin() nezačne druhé ťuknutie – rozhoduje už jeho dotyk (pointerdown),
     nie pustenie, preto môže byť čakanie krátke. Druhé ťuknutie kartu ohodnotí podľa polovice (Nastavenia, predvolene
     ľavá = Neviem, pravá = Viem) a odpoveď ostane, ako bola. Čakanie sa učí, ako rýchlo dvojklikáš (160–260 ms). */
  var app = document.querySelector(".kt"), lastTap = 0, lastPage = -1, lastDown = 0, dragged = false, PEND = null, DBL_MAX = 400, reopen = -1;
  var NOTAP = "a,button,img,audio,video,details,summary,input,label,select,textarea";
  function dblWin() {
    /* medzery pustenie → ďalší dotyk; kým ich nie je 8, dopĺňa sa bežná hodnota, aby pár rýchlych dvojklikov okno neskrátilo */
    var g = (set.dt || []).slice(-8);
    while (g.length < 8) g.push(130);
    g.sort(function (a, b) { return a - b; });
    return Math.max(160, Math.min(260, Math.round(g[6] * 1.25 + 40)));
  }
  function learnGap(ms) { set.dt = (set.dt || []).slice(-7); set.dt.push(Math.max(0, Math.round(ms))); saveSet(); }
  function pendStart(i, open, x, y) {
    pendFlush();
    var c = document.createElement("div"), box = app.getBoundingClientRect();
    c.className = "kt-tap"; c.style.left = (x - box.left) + "px"; c.style.top = (y - box.top) + "px";
    app.appendChild(c); setTimeout(function () { c.remove(); }, 400);
    PEND = { i: i, open: open, t: setTimeout(pendFlush, dblWin()) };
  }
  function pendDrop() {   // bol to dvojklik: nič sa neodkryje ani neskryje
    if (PEND) { clearTimeout(PEND.t); PEND = null; }
  }
  function pendFlush() {  // druhé ťuknutie neprišlo (alebo sa robí niečo iné): odkry či skry hneď
    if (!PEND) return;
    var p = PEND; PEND = null; clearTimeout(p.t);
    reveal(p.i, p.open);
  }
  /* začalo sa druhé ťuknutie: počkaj, čo z neho bude (klik = dvojklik, posun alebo podržanie = obyčajné odkrytie) */
  feed.addEventListener("pointerdown", function (e) {
    if (e.button) return;
    lastDown = Date.now();
    var pg = e.target.closest(".kt-page");
    if (!PEND || !pg || pg !== feed.children[PEND.i] || e.target.closest(NOTAP)) return;
    clearTimeout(PEND.t); PEND.t = setTimeout(pendFlush, 450);
  });
  document.addEventListener("pointercancel", pendFlush);
  function burst(x, y, g) {
    var b = document.createElement("div"), box = app.getBoundingClientRect();
    b.className = "kt-burst r" + g;
    b.style.left = (x - box.left) + "px"; b.style.top = (y - box.top) + "px";
    b.innerHTML = SVG(ICON[g]);
    app.appendChild(b);
    setTimeout(function () { b.remove(); }, 640);
  }
  function dblRate(pg, i, e) {
    var bx = pg.getBoundingClientRect(), dbl = set.dbl || { l: 1, r: 3 }, g = dbl[e.clientX - bx.left < bx.width / 2 ? "l" : "r"] || 3;
    burst(e.clientX, e.clientY, g);
    mark(i, g, false, true);
  }
  feed.addEventListener("click", function (e) {
    if (dragged) { dragged = false; e.preventDefault(); e.stopPropagation(); return; }
    var t = e.target, pg = t.closest(".kt-page"); if (!pg) return;
    var i = Array.prototype.indexOf.call(feed.children, pg);
    var b;
    if (PEND && (PEND.i !== i || t.closest(NOTAP))) pendFlush();
    if ((b = t.closest("[data-act]"))) { endAct(b.dataset.act); return; }
    if ((b = t.closest("[data-g]")) && b.classList.contains("kt-rate")) { mark(i, +b.dataset.g); return; }
    if (t.closest("[data-more]")) { cardMenu(i); return; }
    if ((b = t.closest("[data-o]"))) { abcPick(i, +b.dataset.o); return; }
    if (t.closest("[data-check]")) { abcDone(i); return; }
    if ((b = t.closest("[data-setkey]"))) { setKey(i, b.dataset.setkey ? b.dataset.setkey.split(",").map(Number) : []); return; }
    if (t.closest("[data-where]")) { var it = items[i]; solo(it.d, chOfCard(it.d, it.c) >= 0 ? chOfCard(it.d, it.c) : -2); saveSet(); restart(); toast("Len: " + it.d.name); return; }
    if (t.closest("a,audio,video,details,summary,button,input,label,select,textarea")) return;
    if (t.closest("img") && items[i].open) { zoom(t.closest("img")); return; }
    var it = items[i];
    if (!t.closest(".kt-slide") || !it || it.end) return;
    var now = Date.now();
    if (now - lastTap < DBL_MAX && lastPage === i) {
      var fast = !!PEND && PEND.i === i;
      learnGap(lastDown - lastTap);
      lastTap = 0;
      pendDrop();
      dblRate(pg, i, e);
      if (!fast && reopen === i && !it.open) reveal(i, true);   // pomalý dvojklik: otvorená karta ostane otvorená
      reopen = -1;
      return;
    }
    lastTap = now; lastPage = i;
    reopen = it.open ? i : -1;
    pendStart(i, !it.open, e.clientX, e.clientY);
  });

  /* podržanie: kruhová ponuka hodnotenia (ťah na ikonu a pustiť; pustiť bez pohybu = ponuka ostane, ikona sa ťukne) */
  var HOLD = 380, LP = null, RAD = null;
  function cancelHold() { if (LP) { clearTimeout(LP.t); LP = null; } }
  function openRadial(i, x, y, pid) {
    var it = items[i];
    if (!it || it.end) return;
    pendFlush();
    var box = app.getBoundingClientRect(), w = box.width, h = feed.clientHeight, R = 98, M = 36;
    var TOP = (document.querySelector(".kt-top") || {}).offsetHeight + 8 || 62;
    var cx = x - box.left, cy = y - box.top, pts = null, dir = -1;
    var arc = function (c) {
      var s = Math.sin(c * Math.PI / 180) > 0 ? -1 : 1;
      return [0, 1, 2, 3].map(function (k) {
        var a = (c + s * (k - 1.5) * 46) * Math.PI / 180;
        return { x: Math.round(R * Math.cos(a)), y: Math.round(R * Math.sin(a)) };
      });
    };
    var fits = function (p) { return p.every(function (q) { return cx + q.x >= M && cx + q.x <= w - M && cy + q.y >= TOP && cy + q.y <= h - M; }); };
    [-90, -55, -125, 90, 55, 125].some(function (c) {
      var p = arc(c);
      if (!fits(p)) return false;
      pts = p; dir = Math.sin(c * Math.PI / 180) > 0 ? 1 : -1;
      return true;
    });
    if (!pts) {   // úzky alebo nízky displej: stred sa posunie, aby boli všetky ikony na obrazovke
      cx = Math.max(M + R, Math.min(w - M - R, cx));
      cy = Math.max(TOP + R, Math.min(h - M, cy));
      pts = arc(-90);
    }
    var lab = ivlLabel(it, Date.now());
    var el = document.createElement("div");
    el.className = "kt-radial";
    el.style.setProperty("--cx", cx + "px");
    el.style.setProperty("--cy", cy + "px");
    el.innerHTML = '<span class="kt-rr"></span>' + pts.map(function (q, k) {
      var g = k + 1;
      return '<button type="button" class="kt-ro r' + g + (it.g === g ? " sel" : "") + '" data-g="' + g + '" aria-label="' + NAME[g] + '" style="--x:' + q.x + "px;--y:" + q.y + "px;--k:" + k + '">' + SVG(ICON[g]) + "</button>";
    }).join("") + '<span class="kt-rlab"></span>';
    var lb = el.querySelector(".kt-rlab");
    lb.style.left = Math.max(70, Math.min(w - 70, cx)) + "px";
    lb.style.top = Math.max(TOP - 6, Math.min(h - 40, cy + dir * (R + 52) - 12)) + "px";
    app.appendChild(el);
    RAD = { el: el, i: i, cx: cx, cy: cy, ox: x, oy: y, box: box, pid: pid, hot: 0, sticky: false, moved: false, lab: lb, pts: pts,
      btn: [].slice.call(el.querySelectorAll(".kt-ro")), text: function (g) { return NAME[g] + (lab[g] ? " · " + lab[g] : ""); } };
    requestAnimationFrame(function () { el.classList.add("on"); });
    el.addEventListener("pointerdown", function (e) { if (RAD && RAD.sticky && !e.target.closest(".kt-ro")) closeRadial(); });
    el.addEventListener("click", function (e) { var b = e.target.closest(".kt-ro"); if (b && RAD && RAD.sticky) chooseRadial(+b.dataset.g); });
    el.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (x) {} }
  }
  function hotRadial(g) {
    if (!RAD || RAD.hot === g) return;
    RAD.hot = g;
    RAD.btn.forEach(function (b) { b.classList.toggle("hot", +b.dataset.g === g); });
    RAD.lab.textContent = g ? RAD.text(g) : "";
    RAD.lab.classList.toggle("on", !!g);
    if (g && navigator.vibrate) { try { navigator.vibrate(6); } catch (x) {} }
  }
  function moveRadial(x, y) {
    var px = x - RAD.box.left - RAD.cx, py = y - RAD.box.top - RAD.cy, best = 0, bd = 66;
    if (Math.hypot(x - RAD.ox, y - RAD.oy) > 14) RAD.moved = true;
    if (Math.hypot(px, py) >= 32) RAD.pts.forEach(function (q, k) {
      var d = Math.hypot(px - q.x, py - q.y);
      if (d < bd) { bd = d; best = k + 1; }
    });
    hotRadial(best);
  }
  function closeRadial() { if (RAD) { RAD.el.remove(); RAD = null; } }
  function chooseRadial(g) {
    var i = RAD.i, q = RAD.pts[g - 1], x = RAD.box.left + RAD.cx + q.x, y = RAD.box.top + RAD.cy + q.y;
    closeRadial();
    burst(x, y, g);
    mark(i, g, false, true);
  }
  feed.addEventListener("pointerdown", function (e) {
    cancelHold();
    if (RAD || e.button || e.target.closest("a,button,input,select,textarea,label,audio,video,details,summary")) return;
    var pg = e.target.closest(".kt-page"); if (!pg) return;
    var i = Array.prototype.indexOf.call(feed.children, pg);
    if (!items[i] || items[i].end) return;
    var hold = { id: e.pointerId, x: e.clientX, y: e.clientY, i: i, top: feed.scrollTop };
    hold.t = setTimeout(function () {
      LP = null;
      if (Math.abs(feed.scrollTop - hold.top) > 2) return;
      openRadial(hold.i, hold.x, hold.y, hold.id);
    }, HOLD);
    LP = hold;
  });
  document.addEventListener("pointermove", function (e) {
    if (LP && e.pointerId === LP.id && Math.hypot(e.clientX - LP.x, e.clientY - LP.y) > 8) cancelHold();
    if (RAD && !RAD.sticky && e.pointerId === RAD.pid) moveRadial(e.clientX, e.clientY);
  });
  document.addEventListener("pointerup", function (e) {
    if (LP && e.pointerId === LP.id) cancelHold();
    if (!RAD || RAD.sticky || e.pointerId !== RAD.pid) return;
    moveRadial(e.clientX, e.clientY);
    dragged = true;   // klik, ktorý príde po pustení, už kartu neodkryje
    setTimeout(function () { dragged = false; }, 90);
    lastTap = 0;
    if (RAD.hot) chooseRadial(RAD.hot);
    else if (RAD.moved) closeRadial();
    else RAD.sticky = true;
  });
  document.addEventListener("pointercancel", function (e) {
    if (LP && e.pointerId === LP.id) cancelHold();
    if (RAD && !RAD.sticky && e.pointerId === RAD.pid) closeRadial();
  });
  /* posun kanála aj dlhej karty (scroll nebublá – preto capture) zruší podržanie */
  feed.addEventListener("scroll", function () { if (LP) cancelHold(); }, { passive: true, capture: true });
  /* kým je ponuka otvorená, prst nesmie posúvať kanál ani menu (iOS by inak poslal pointercancel a ponuka by zmizla) */
  feed.addEventListener("touchmove", function (e) { if (RAD && e.cancelable) e.preventDefault(); }, { passive: false });
  feed.addEventListener("contextmenu", function (e) { if (!e.target.closest("a")) e.preventDefault(); });
  /* iOS Safari: štipnutie hlási vlastnými udalosťami a staršie verzie ignorujú touch-action – stránka sa nesmie priblížiť */
  ["gesturestart", "gesturechange"].forEach(function (ev) { document.addEventListener(ev, function (e) { e.preventDefault(); }, { passive: false }); });
  function endAct(a) {
    if (a === "import") pickFiles();
    else if (a === "newdeck") editDeck(null);
    else if (a === "menu") showSide(true);
    else if (a === "fromstart") { set.lp[S.key] = 0; saveSet(); restart(); }
    else if (a === "sk" || a === "uc") { setMode(a); }
    else if (a === "more") { var k = dayKey(); set.extra[k] = (set.extra[k] || 0) + 10; saveSet(); refreshEnd(); }
  }
  function zoom(img) {
    var b = dialog("Obrázok", '<img class="fl-zoom" src="' + esc(img.src) + '" alt="">', { wide: true });
    b.querySelector("img").addEventListener("click", closeDlg);
  }
  document.addEventListener("keydown", function (e) {
    if ($("dlg").open || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
    var k = e.key;
    if (RAD) { if (k === "Escape") closeRadial(); return; }
    pendFlush();
    if (k === "ArrowDown" || k === "j" || k === "PageDown") { e.preventDefault(); goTo(cur + 1); }
    else if (k === "ArrowUp" || k === "k" || k === "PageUp") { e.preventDefault(); goTo(cur - 1); }
    else if (k === " " || k === "Enter") {
      e.preventDefault();
      var it = items[cur];
      if (it && !it.end && it.c.it === "abc" && it.st && !it.st.done && (it.st.p.length || (anyN(it.c.d) && !it.open))) abcDone(cur); else reveal(cur);
    }
    else if (/^[1-4]$/.test(k)) {
      var x = items[cur];
      if (x && !x.end && x.c.it === "abc" && x.st && !x.st.done && !x.open) { var n = x.st.o[+k - 1]; if (n != null) abcPick(cur, n); }
      else mark(cur, +k);
    }
    else if (k === "e" || k === "E") { var y = items[cur]; if (y && !y.end) editCard(y.d, y.c); }
    else if (k === "Escape") showSide(false);
  });

  /* ── horná lišta ───────────────────────────────────────────────────── */
  function top() {
    document.querySelectorAll("#mode button").forEach(function (b) { b.classList.toggle("on", b.dataset.mode === set.mode); });
    var el = $("count"), pr = $("prog");
    if (!S) return;
    if (S.mode === "uc") {
      var it = items[cur], n = S.seq.length, at = it && it.seq != null ? it.seq + 1 : it && it.end ? n : Math.min(S.pos, n);
      el.innerHTML = n ? at + " / " + n + (S.rep.length ? ' · <span class="c-l">' + S.rep.length + " znova</span>" : "") : "";
      pr.style.width = n ? Math.round(at / n * 100) + "%" : "0";
    } else {
      var p = pools(Date.now()), nl = Math.min(p.fresh.length, newLeft());
      el.innerHTML = '<span class="c-n" title="nové">' + nl + '</span> · <span class="c-l" title="učia sa">' + (p.learn.length + p.ahead.length) + '</span> · <span class="c-r" title="na opakovanie">' + p.rev.length + "</span>";
      var t = today(), left = nl + p.learn.length + p.rev.length;
      pr.style.width = t.r + left ? Math.round(t.r / (t.r + left) * 100) + "%" : "0";
    }
    var f = $("fltChip");
    f.hidden = !flt; $("fltT").textContent = flt ? "„" + flt + "“" : "";
  }
  function setMode(m) { set.mode = m; saveSet(); restart(); }
  $("mode").addEventListener("click", function (e) { var b = e.target.closest("button"); if (b && b.dataset.mode !== set.mode) setMode(b.dataset.mode); });
  $("fltChip").addEventListener("click", function () { flt = fltNorm = ""; $("q").value = ""; ver++; restart(); side(); });
  $("btnMenu").addEventListener("click", function () { showSide(true); });
  $("btnTop").addEventListener("click", topMenu);
  function topMenu() {
    var it = items[cur], has = it && !it.end;
    var b = dialog("Flows", '<div class="fl-menu">' +
      (S && S.mode === "uc" ? '<button data-x="fromstart">↺ Učiť od začiatku</button>' : "") +
      (has ? '<button data-x="edit">✎ Upraviť túto kartu</button>' : "") +
      '<button data-x="add">＋ Pridať kartu</button><button data-x="import">⤓ Importovať</button><button data-x="export">⤒ Exportovať</button>' +
      '<button data-x="stats">▥ Prehľad</button><button data-x="settings">⚙ Nastavenia</button><button data-x="help">? Pomoc a klávesy</button></div>');
    b.onclick = function (e) {
      var x = e.target.closest("[data-x]"); if (!x) return;
      var a = x.dataset.x; closeDlg();
      if (a === "fromstart") endAct("fromstart");
      else if (a === "edit") editCard(it.d, it.c);
      else if (a === "add") addCardTo();
      else if (a === "import") pickFiles();
      else if (a === "export") exportDlg();
      else if (a === "stats") stats();
      else if (a === "settings") settings();
      else if (a === "help") help();
    };
  }

  /* pozadie na počítači: rozmazané farby aktuálnej karty */
  function amb() {
    var it = items[cur], el = $("amb");
    if (!el) return;
    el.style.background = it && !it.end ? artOf(it).bg : "";
  }

  /* ── ľavé menu ─────────────────────────────────────────────────────── */
  var rail = $("rail"), sideEl = $("side");
  function wide() { return matchMedia("(min-width: 900px)").matches; }
  function showSide(on) {
    if (wide()) { if (on) $("q").focus(); return; }
    rail.scrollTo({ left: on ? 0 : sideEl.offsetWidth, behavior: "smooth" });
  }
  $("btnBack").addEventListener("click", function () { showSide(false); });
  /* mobil: kým je otvorené menu, vpravo vidno okraj karty – ťuknutie naň len zavrie menu (kartu neodkryje) */
  ["pointerdown", "click"].forEach(function (ev) {
    document.querySelector(".fl-main").addEventListener(ev, function (e) {
      if (wide() || rail.scrollLeft > sideEl.offsetWidth / 2) return;
      e.stopPropagation();
      if (ev === "click") { e.preventDefault(); showSide(false); }
    }, true);
  });
  function counts() {
    var now = Date.now(), end = dayEnd(), out = {};
    decks.forEach(function (d) {
      var tot = { n: 0, l: 0, r: 0, all: d.c.length }, per = {};
      d.c.forEach(function (c) {
        var k = classify(rec(d, c), now, end); if (k === "a") k = "l";
        if (k !== "n" && k !== "l" && k !== "r") return;
        tot[k]++;
        var ci = chOfCard(d, c), x = per[ci] || (per[ci] = { n: 0, l: 0, r: 0 }); x[k]++;
      });
      /* súčty podkapitol do nadradených */
      var sum = {};
      d._pre.slice().reverse().forEach(function (p) {
        var s = { n: 0, l: 0, r: 0 }, own = per[p.i] || s;
        s = { n: own.n, l: own.l, r: own.r };
        (d._kids[p.i] || []).forEach(function (k) { var x = sum[k]; if (x) { s.n += x.n; s.l += x.l; s.r += x.r; } });
        sum[p.i] = s;
      });
      sum[-1] = per[-1] || { n: 0, l: 0, r: 0 };
      out[d.id] = { tot: tot, ch: sum };
    });
    return out;
  }
  function cntHtml(x) {
    return '<span class="fl-cnt">' + (x.n ? '<i class="c-n">' + x.n + "</i>" : "<i></i>") + (x.l ? '<i class="c-l">' + x.l + "</i>" : "<i></i>") + (x.r ? '<i class="c-r">' + x.r + "</i>" : "<i></i>") + "</span>";
  }
  function chkHtml(state) { return '<button type="button" class="fl-chk" role="checkbox" aria-checked="' + state + '" aria-label="Zahrnúť">' + SVG(state === "mixed" ? '<path d="M7 12h10"/>' : '<path d="M5 12.5l4.5 4.5L19 7"/>') + "</button>"; }
  function chState(d, ci) {
    if (chOn(d, ci)) return "true";
    var s = selOf(d); if (!s) return "false";
    return desc(d, ci).some(function (x) { return chOn(d, x); }) ? "mixed" : "false";
  }
  function side() {
    var q = norm($("q").value.trim()), C = counts(), h = "";
    /* výbery */
    var mx = '<button type="button" class="fl-mx' + (decks.length && decks.every(function (d) { return selOf(d) === "all"; }) ? " on" : "") + '" data-mx="all">Všetko</button>';
    set.mixes.forEach(function (m, i) {
      mx += '<span class="fl-mx' + (JSON.stringify(m.sel) === JSON.stringify(set.sel) ? " on" : "") + '"><button type="button" data-mx="' + i + '">' + esc(m.name) + '</button><button type="button" class="x" data-mxdel="' + i + '" aria-label="Zmazať výber">×</button></span>';
    });
    if (decks.some(selOf)) mx += '<button type="button" class="fl-mx add" data-mx="save" title="Uložiť aktuálny výber">＋ Uložiť výber</button>';
    $("mixes").innerHTML = decks.length ? mx : "";
    if (q) {
      var hits = 0;
      decks.forEach(function (d) { d.c.forEach(function (c) { if (hay(c).indexOf(q) >= 0) hits++; }); });
      h += '<button type="button" class="fl-find" data-find>🔎 Karty s „' + esc($("q").value.trim()) + "“: <b>" + hits + "</b> →</button>";
    }
    decks.forEach(function (d) {
      var c = C[d.id], s = selOf(d), st = s === "all" ? "true" : s ? "mixed" : "false";
      var match = !q || norm(d.name).indexOf(q) >= 0, chMatch = {};
      if (q) d.ch.forEach(function (x, i) { if (norm(chName(d, i)).indexOf(q) >= 0) { chMatch[i] = 1; var u = x.u; while (u != null && u >= 0) { chMatch[u] = 1; u = d.ch[u].u; } } });
      if (q && !match && !Object.keys(chMatch).length) return;
      var open = q ? true : !!set.open[d.id], hasCh = d.ch.length > 0;
      h += '<div class="fl-row lv0' + (st !== "false" ? " sel" : "") + '" data-d="' + esc(d.id) + '" data-c="-2">' +
        (hasCh ? '<button type="button" class="fl-car' + (open ? " open" : "") + '" aria-label="Kapitoly">' + SVG('<path d="M9 6l6 6-6 6"/>') + "</button>" : '<span class="fl-car"></span>') +
        chkHtml(st) + '<span class="fl-dot" style="background:' + esc(color(d)) + '"></span>' +
        '<button type="button" class="fl-nm" title="Len tento balík">' + esc(d.name) + '<small>' + d.c.length + "</small></button>" + cntHtml(c.tot) +
        '<button type="button" class="fl-dm" aria-label="Možnosti balíka">' + SVG('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>') + "</button></div>";
      if (!open || !hasCh) return;
      var hidden = {};
      d._pre.forEach(function (p) {
        var u = d.ch[p.i].u;
        if (u != null && u >= 0 && (hidden[u] || !set.open[d.id + ":" + u]) && !q) { hidden[p.i] = 1; return; }
        if (q && !match && !chMatch[p.i]) return;
        var kids = (d._kids[p.i] || []).length, op = q || set.open[d.id + ":" + p.i];
        h += '<div class="fl-row' + (chState(d, p.i) !== "false" ? " sel" : "") + '" style="--lv:' + (p.depth + 1) + '" data-d="' + esc(d.id) + '" data-c="' + p.i + '">' +
          (kids ? '<button type="button" class="fl-car' + (op ? " open" : "") + '" aria-label="Podkapitoly">' + SVG('<path d="M9 6l6 6-6 6"/>') + "</button>" : '<span class="fl-car"></span>') +
          chkHtml(chState(d, p.i)) + '<button type="button" class="fl-nm">' + (d.ch[p.i].n ? '<em>' + esc(d.ch[p.i].n) + "</em> " : "") + esc(d.ch[p.i].t) + "</button>" + cntHtml(c.ch[p.i] || {}) + "<span class=\"fl-dm\"></span></div>";
      });
      if (d._loose && !q) h += '<div class="fl-row" style="--lv:1" data-d="' + esc(d.id) + '" data-c="-1"><span class="fl-car"></span>' + chkHtml(chOn(d, -1) ? "true" : "false") +
        '<button type="button" class="fl-nm dim">Bez kapitoly</button>' + cntHtml(c.ch[-1]) + "<span class=\"fl-dm\"></span></div>";
    });
    if (!decks.length) h += '<div class="fl-empty"><p>Žiadne balíky.</p><button type="button" class="kt-btn pri" data-act2="import">Importovať</button> <button type="button" class="kt-btn" data-act2="new">Nový balík</button></div>';
    $("tree").innerHTML = h;
    var tot = decks.reduce(function (s, d) { return s + d.c.length; }, 0);
    $("sideInfo").textContent = decks.length + " " + plural(decks.length, "balík", "balíky", "balíkov") + " · " + tot + " " + plural(tot, "karta", "karty", "kariet");
  }
  $("tree").addEventListener("click", function (e) {
    var t = e.target, row = t.closest(".fl-row"), b;
    if ((b = t.closest("[data-find]"))) { flt = $("q").value.trim(); fltNorm = norm(flt); ver++; setMode("uc"); showSide(false); return; }
    if ((b = t.closest("[data-act2]"))) { if (b.dataset.act2 === "import") pickFiles(); else editDeck(null); return; }
    if (!row) return;
    var d = byDeck[row.dataset.d], ci = +row.dataset.c;
    if (t.closest(".fl-car") && t.closest("button")) { var k = ci === -2 ? d.id : d.id + ":" + ci; set.open[k] = !set.open[k]; saveSet(); side(); return; }
    if (t.closest(".fl-chk")) {
      var on = t.closest(".fl-chk").getAttribute("aria-checked") !== "true";
      toggleSel(d, ci, on); if (flt) { flt = fltNorm = ""; $("q").value = ""; }
      saveSet(); side(); restart(); return;
    }
    if (t.closest(".fl-dm")) { deckMenu(d); return; }
    if (t.closest(".fl-nm")) {
      solo(d, ci); if (flt) { flt = fltNorm = ""; $("q").value = ""; }
      if (ci === -2 && d.ch.length && !set.open[d.id]) set.open[d.id] = true;
      saveSet(); side(); restart(); showSide(false);
    }
  });
  $("mixes").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    if (b.dataset.mxdel != null) { var m = set.mixes[+b.dataset.mxdel]; if (confirm("Zmazať výber „" + m.name + "“?")) { set.mixes.splice(+b.dataset.mxdel, 1); saveSet(); side(); } return; }
    var x = b.dataset.mx;
    if (x === "save") {
      var n = prompt("Názov výberu (napr. „Skúška piatok“):", ""); if (!n) return;
      set.mixes.push({ name: n.trim().slice(0, 40), sel: JSON.parse(JSON.stringify(set.sel)) }); saveSet(); side(); return;
    }
    if (x === "all") { set.sel = {}; decks.forEach(function (d) { set.sel[d.id] = "all"; }); }
    else set.sel = JSON.parse(JSON.stringify(set.mixes[+x].sel));
    flt = fltNorm = ""; ver++; saveSet(); side(); restart(); showSide(false);
  });
  $("q").addEventListener("input", function () { later("q", side, 150); });
  $("q").addEventListener("keydown", function (e) { if (e.key === "Enter" && this.value.trim()) { flt = this.value.trim(); fltNorm = norm(flt); ver++; setMode("uc"); showSide(false); } });
  $("btnNew").addEventListener("click", function () { editDeck(null); });
  $("btnImp").addEventListener("click", pickFiles);
  $("sideFoot").addEventListener("click", function (e) {
    var b = e.target.closest("[data-f]"); if (!b) return;
    ({ import: pickFiles, export: function () { exportDlg(); }, stats: stats, settings: settings })[b.dataset.f]();
  });

  function deckMenu(d) {
    var i = decks.indexOf(d), ableN = d.c.filter(IO.abcAble).length, keyless = d.c.filter(function (c) { return c.it === "abc" && !IO.hasKey(c); }).length;
    var b = dialog(d.name, '<div class="fl-menu">' +
      '<button data-x="study">▶ Učiť sa tento balík</button><button data-x="edit">✎ Upraviť balík a kapitoly</button><button data-x="add">＋ Pridať kartu</button>' +
      (ableN ? '<button data-x="abc">◉ Prerobiť na test ABCD (' + ableN + " " + plural(ableN, "karta", "karty", "kariet") + ")</button>" : "") +
      (keyless ? '<button data-x="keys">✓ Doplniť správne odpovede z iných balíkov (' + keyless + " bez kľúča)</button>" : "") +
      '<button data-x="export">⤒ Exportovať</button>' + (i > 0 ? '<button data-x="up">↑ Posunúť vyššie</button>' : "") + (i < decks.length - 1 ? '<button data-x="down">↓ Posunúť nižšie</button>' : "") +
      '<button data-x="reset">↺ Zabudnúť postup</button><button data-x="del" class="danger">🗑 Zmazať balík</button></div>' +
      '<p class="fl-note">' + d.c.length + " kariet · " + d.ch.length + " kapitol" + (d.src && d.src.file ? " · z " + esc(d.src.file) : "") + "</p>");
    b.onclick = async function (e) {
      var x = e.target.closest("[data-x]"); if (!x) return;
      var a = x.dataset.x;
      if (a === "study") { closeDlg(); solo(d, -2); saveSet(); side(); restart(); showSide(false); }
      else if (a === "edit") editDeck(d);
      else if (a === "add") { closeDlg(); editCard(d, null); }
      else if (a === "abc" || a === "keys") {
        if (a === "abc" && !confirm("Prerobiť " + ableN + " " + plural(ableN, "kartu", "karty", "kariet") + " otázka–odpoveď v „" + d.name + "“ na test ABCD?\n\nMožnosti sa vezmú z rovnakej otázky v inom balíku, inak z ostatných odpovedí balíka. Postup učenia ostane.")) return;
        /* na kópii – zrušenie nechá balík, ako bol */
        var copy = Object.assign({}, d, { c: JSON.parse(JSON.stringify(d.c)) });
        var A = await IO.abcify(copy, IO.keyIndex(decks.map(function (o) { return o === d ? copy : o; })), a === "abc", working(d.name, "Prerábam karty na test ABCD"));
        if (!A) { closeDlg(); toast("Zrušené – balík ostal, ako bol"); return; }
        if (A.conv || A.filled) { d.c = copy.c; d.mod = Date.now(); await DB.saveDeck(d); }
        var more = await fillLibrary();
        closeDlg(); ver++; restart(); side();
        toast(A.conv || A.filled || more ? (A.conv ? "Test ABCD: " + A.conv + " kariet" + (A.matched ? " (" + A.matched + " s pôvodnými možnosťami)" : "") : "") + (A.filled + more ? (A.conv ? " · " : "") + "doplnené odpovede: " + (A.filled + more) : "") : "Nič sa nedalo doplniť – rovnaké otázky s riešením v knižnici nie sú");
      }
      else if (a === "export") exportDlg([d.id]);
      else if (a === "up" || a === "down") {
        var j = a === "up" ? i - 1 : i + 1, ids = decks.map(function (x) { return x.id; });
        ids[i] = ids[j]; ids[j] = d.id; set.dorder = ids;
        saveSet(); index(); side(); restart(); closeDlg();
      } else if (a === "reset") {
        if (!confirm("Zabudnúť celý postup balíka „" + d.name + "“? Všetky karty budú znova nové.")) return;
        prog[d.id] = { id: d.id, cards: {} }; await DB.saveProg(prog[d.id]); closeDlg(); restart(); side(); toast("Postup zabudnutý");
      } else if (a === "del") {
        if (!confirm("Natrvalo zmazať balík „" + d.name + "“ (" + d.c.length + " kariet aj s postupom)? Odporúčam najprv export.")) return;
        await DB.delDeck(d.id); decks = decks.filter(function (x) { return x !== d; }); delete prog[d.id]; delete set.sel[d.id];
        set.mixes.forEach(function (m) { delete m.sel[d.id]; });
        index(); saveSet(); closeDlg(); side(); restart(); toast("Balík zmazaný");
      }
    };
  }

  /* ── dialóg ────────────────────────────────────────────────────────── */
  function dialog(title, html, o) {
    o = o || {};
    var dl = $("dlg");
    dl.className = "fl-dlg" + (o.wide ? " wide" : "");
    $("dlgT").textContent = title;
    var b = $("dlgB"); b.onclick = null; b.oninput = null; b.onchange = null; b.innerHTML = html; b.scrollTop = 0;
    $("dlgF").innerHTML = o.foot || ""; $("dlgF").hidden = !o.foot;
    $("dlgF").onclick = null;
    if (!dl.open) dl.showModal();
    return b;
  }
  function closeDlg() { var dl = $("dlg"); if (dl.open) dl.close(); }
  $("dlgX").addEventListener("click", closeDlg);
  $("dlg").addEventListener("click", function (e) { if (e.target === this) closeDlg(); });
  var toastT = 0;
  function toast(t) { var el = $("toast"); el.textContent = t; el.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(function () { el.classList.remove("on"); }, 2600); }

  /* ── karta: ponuka ─────────────────────────────────────────────────── */
  function cardMenu(i) {
    var it = items[i], r = rec(it.d, it.c) || {}, sus = !!r.sus;
    var info = r.st ? "Interval " + (r.ivl || 0) + " d · opakovaní " + (r.reps || 0) + " · zabudnutí " + (r.lapses || 0) + (r.due ? " · ďalej " + new Date(r.due).toLocaleDateString("sk") : "") +
      (r.s != null ? " · stabilita " + (Math.round(r.s * 10) / 10) : r.e ? " · ľahkosť " + Math.round(r.e * 100) + " %" : "") : "Nová karta";
    var b = dialog("Karta", '<p class="fl-note">' + esc(it.d.name) + (chOfCard(it.d, it.c) >= 0 ? " › " + esc(chName(it.d, chOfCard(it.d, it.c))) : "") + "<br>" + info + "</p>" +
      '<div class="fl-menu"><button data-x="edit">✎ Upraviť</button><button data-x="sus">' + (sus ? "▶ Obnoviť (zrušiť pozastavenie)" : "⏸ Pozastaviť – nebude sa ukazovať") + "</button>" +
      '<button data-x="forget">↺ Zabudnúť – znova nová</button><button data-x="del" class="danger">🗑 Zmazať kartu</button></div>');
    b.onclick = async function (e) {
      var x = e.target.closest("[data-x]"); if (!x) return;
      var a = x.dataset.x, pc = P(it.d).cards;
      if (a === "edit") { editCard(it.d, it.c); return; }
      if (a === "sus") { var rr = pc[it.c.i] || { st: 0 }; if (sus) delete rr.sus; else rr.sus = 1; pc[it.c.i] = rr; saveProg(it.d); toast(sus ? "Obnovená" : "Pozastavená"); }
      if (a === "forget") { delete pc[it.c.i]; saveProg(it.d); toast("Karta je znova nová"); }
      if (a === "del") {
        if (!confirm("Zmazať kartu?")) return;
        it.d.c = it.d.c.filter(function (c) { return c !== it.c; }); delete pc[it.c.i];
        await DB.saveDeck(it.d); saveProg(it.d); index(); restart(); side(); closeDlg(); toast("Karta zmazaná"); return;
      }
      closeDlg(); top(); side();
    };
  }

  /* ── úprava karty ──────────────────────────────────────────────────── */
  var TOOLS = '<div class="fl-tools" data-tools>' + [["bold", "<b>B</b>"], ["italic", "<i>I</i>"], ["underline", "<u>U</u>"], ["superscript", "x²"], ["subscript", "x₂"],
    ["insertUnorderedList", "•"], ["removeFormat", "⌫"]].map(function (t) { return '<button type="button" data-cmd="' + t[0] + '" tabindex="-1">' + t[1] + "</button>"; }).join("") +
    '<button type="button" data-img tabindex="-1" title="Obrázok">🖼</button></div>';
  function edHtml(key, html, ph) { return TOOLS + '<div class="fl-ed" contenteditable="true" data-k="' + key + '" data-ph="' + esc(ph || "") + '">' + mediaize(html || "") + "</div>"; }
  function edVal(el) {
    var x = el.cloneNode(true);
    x.querySelectorAll("[data-m]").forEach(function (m) { m.setAttribute("src", m.getAttribute("data-m")); m.removeAttribute("data-m"); });
    var h = IO.sanitize(x.innerHTML.replace(/(<br\s*\/?>\s*)+$/i, "").trim());
    return plain(h) || /<img|<audio/i.test(h) ? h : "";
  }
  function chOptions(d, sel) {
    return '<option value="-1">— bez kapitoly —</option>' + d._pre.map(function (p) {
      return '<option value="' + p.i + '"' + (p.i === sel ? " selected" : "") + ">" + "  ".repeat(p.depth) + esc(chName(d, p.i)) + "</option>";
    }).join("");
  }
  function addCardTo() {
    var it = items[cur];
    var d = it && !it.end ? it.d : decks.filter(selOf)[0] || decks[0];
    if (!d) { editDeck(null); return; }
    editCard(d, null, it && !it.end ? chOfCard(it.d, it.c) : null);
  }
  function editCard(d, c, chDefault, back) {
    var type = !c ? "b" : c.it === "abc" && c.d && c.d.o ? "t" : c.zt ? "z" : "b";
    var d0 = d, draft = {};
    var ci = c ? chOfCard(d, c) : chDefault != null ? chDefault : (function () { var s = selOf(d); var x = Array.isArray(s) ? s.filter(function (x) { return x >= 0; })[0] : -1; return x == null ? -1 : x; })();
    function v(k) { return draft[k] != null ? draft[k] : c && c[k] ? c[k] : ""; }
    function body() {
      var h = '<div class="fl-form"><div class="fl-seg" data-type>' + [["b", "Otázka – odpoveď"], ["t", "Test a–h"], ["z", "Doplňovačka"]].map(function (x) {
        return '<button type="button" data-t="' + x[0] + '"' + (type === x[0] ? ' class="on"' : "") + ">" + x[1] + "</button>";
      }).join("") + "</div>" +
        '<label>Balík <select data-deck>' + decks.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x === d ? " selected" : "") + ">" + esc(x.name) + "</option>"; }).join("") + "</select></label>" +
        '<label>Kapitola <select data-ch>' + chOptions(d, ci) + "</select></label>";
      if (type === "b") h += "<label>Predná strana</label>" + edHtml("f", v("f"), "Otázka alebo pojem") + "<label>Zadná strana</label>" + edHtml("a", v("a"), "Odpoveď") +
        "<label>Doplnok (nepovinné)</label>" + edHtml("m", v("m"), "Vysvetlenie, poznámka…");
      if (type === "t") {
        var dd = draft.d || (c && c.d && c.d.o ? c.d : { o: ["", "", "", ""], k: -1, ks: [], w: "" }), ks = dd.ks || [dd.k];
        h += "<label>Otázka</label>" + edHtml("f", v("f"), "Znenie otázky") + '<label>Možnosti <small>(zaškrtni správne – môže ich byť viac)</small></label><div class="fl-opts" data-opts>' +
          dd.o.map(function (o, i) { return optRow(o, ks.indexOf(i) >= 0); }).join("") + '</div><button type="button" class="kt-btn" data-addopt>＋ Možnosť</button>' +
          '<label class="fl-mc"><input type="checkbox" data-mc' + ((draft.mc != null ? draft.mc : dd.mc) ? " checked" : "") + '> Správnych môže byť 0 až všetky (vždy vyhodnotiť tlačidlom, aj „žiadna“)</label>' +
          "<label>Vysvetlenie (nepovinné)</label>" + edHtml("w", draft.w != null ? draft.w : dd.w || "", "Prečo je to tak");
      }
      if (type === "z") h += '<label>Text <small>– označ slovo a stlač „[…] Skryť“ (každé skrytie = vlastná karta; „K tej istej“ = skryje sa spolu s predošlým)</small></label>' +
        TOOLS.replace('<button type="button" data-img', '<button type="button" data-cloze tabindex="-1" class="cz">[…] Skryť</button><button type="button" data-cloze2 tabindex="-1" class="cz">[…] K tej istej</button><button type="button" data-img') +
        '<div class="fl-ed" contenteditable="true" data-k="zt" data-ph="Srdce má {{c1::štyri}} dutiny.">' + mediaize(v("zt") || (draft.f && !c ? draft.f : "")) + "</div>" +
        "<label>Doplnok (nepovinné)</label>" + edHtml("m", v("m"), "Ukáže sa po odkrytí");
      h += '<label>Štítky <input type="text" data-tags value="' + esc(c && c.tg ? c.tg.join(" ") : "") + '" placeholder="oddelené medzerou"></label></div>';
      return h;
    }
    function optRow(o, on) { return '<div class="fl-opt"><input type="checkbox"' + (on ? " checked" : "") + ' aria-label="Správna"><div class="fl-ed one" contenteditable="true" data-ph="Možnosť">' + mediaize(o) + '</div><button type="button" data-delopt aria-label="Odstrániť">×</button></div>'; }
    function draw() {
      var b = dialog(c ? "Upraviť kartu" : "Nová karta", body(), { wide: true, foot: (c ? "" : '<button type="button" class="kt-btn" data-save="next">Uložiť a ďalšia</button>') + '<button type="button" class="kt-btn pri" data-save="1">Uložiť</button>' });
      b.querySelectorAll(".fl-ed").forEach(function (x) { resolveMedia(x, d.id); });
      b.onclick = function (e) {
        var t = e.target, x;
        if ((x = t.closest("[data-t]"))) { keep(); type = x.dataset.t; draw(); return; }
        if ((x = t.closest("[data-cmd]"))) { e.preventDefault(); document.execCommand(x.dataset.cmd, false, null); return; }
        if (t.closest("[data-addopt]")) { b.querySelector("[data-opts]").insertAdjacentHTML("beforeend", optRow("", false)); return; }
        if (t.closest("[data-delopt]")) { t.closest(".fl-opt").remove(); return; }
        if ((x = t.closest("[data-cloze],[data-cloze2]"))) { clozeWrap(b, !!x.hasAttribute("data-cloze2")); return; }
        if (t.closest("[data-img]")) { var ed = t.closest("[data-tools]").nextElementSibling; insertImg(ed); }
      };
      b.querySelector("[data-deck]").onchange = function () { keep(); d = byDeck[this.value]; ci = -1; draw(); };
      $("dlgF").onclick = function (e) { var s = e.target.closest("[data-save]"); if (s) save(s.dataset.save === "next"); };
    }
    function keep() {   // pri prepnutí typu sa text nestratí (karta c ostáva pôvodná – podľa nej sa nahradí v balíku)
      var b = $("dlgB");
      b.querySelectorAll(".fl-ed[data-k]").forEach(function (x) { draft[x.dataset.k] = edVal(x); });
      var opts = b.querySelectorAll(".fl-opt");
      if (opts.length) {
        var o = [], ks = [];
        opts.forEach(function (r) { if (r.querySelector("input").checked) ks.push(o.length); o.push(edVal(r.querySelector(".fl-ed"))); });
        draft.d = { o: o, k: ks[0] || 0, ks: ks };
      }
      var mcb = b.querySelector("[data-mc]"); if (mcb) draft.mc = mcb.checked;
      var chs = b.querySelector("[data-ch]"); if (chs) ci = +chs.value;
    }
    function clozeWrap(b, same) {
      var ed = b.querySelector('[data-k="zt"]'), sel = getSelection();
      if (!sel.rangeCount || !ed.contains(sel.anchorNode) || sel.isCollapsed) { toast("Najprv označ text, ktorý sa má skryť"); return; }
      var nums = IO.clozeNums(ed.innerText), n = nums.length ? Math.max.apply(null, nums) + (same ? 0 : 1) : 1;
      var txt = sel.toString();
      document.execCommand("insertText", false, "{{c" + n + "::" + txt + "}}");
    }
    function insertImg(ed) {
      var inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
      inp.onchange = async function () {
        var f = inp.files[0]; if (!f) return;
        var name = "img-" + Date.now().toString(36) + "." + (/\.(\w+)$/.exec(f.name) || [0, "png"])[1].toLowerCase();
        await DB.putMedia(d.id, [{ name: name, blob: f }]);
        var u = URL.createObjectURL(f); mediaUrls[d.id + "\u0000" + name] = Promise.resolve(u);
        ed.focus(); document.execCommand("insertHTML", false, '<img src="' + u + '" data-m="' + esc(name) + '">');
      };
      inp.click();
    }
    async function save(again) {
      keep();
      var b = $("dlgB"), tg = b.querySelector("[data-tags]").value.trim().split(/\s+/).filter(Boolean), old = c || null;
      if (old && d !== d0) {   // karta sa presúva do iného balíka (aj s postupom)
        var moved = (old.zg ? d0.c.filter(function (x) { return x.zg === old.zg; }) : [old]);
        d0.c = d0.c.filter(function (x) { return moved.indexOf(x) < 0; });
        moved.forEach(function (x) { var r = P(d0).cards[x.i]; if (r) { P(d).cards[x.i] = r; delete P(d0).cards[x.i]; } });
        await DB.saveDeck(d0); saveProg(d0); saveProg(d);
        old = null;
      }
      var list = d.c;
      var base = { c: ci, tg: tg.length ? tg : undefined };
      var out = [];
      if (type === "b") {
        if (!draft.f) { toast("Chýba predná strana"); return; }
        out.push(Object.assign({}, c && !c.zt && c.it !== "abc" ? c : {}, base, { i: c && !c.zt && c.it !== "abc" ? c.i :"u" + IO.idOf(draft.f + Date.now()), k: IO.kindOf(draft.f), f: draft.f, a: draft.a || "", m: draft.m || undefined }));
      } else if (type === "t") {
        var opts = [], ks = [];
        b.querySelectorAll(".fl-opt").forEach(function (r) { var v = edVal(r.querySelector(".fl-ed")); if (!v) return; if (r.querySelector("input").checked) ks.push(opts.length); opts.push(v); });
        if (!draft.f || opts.length < 2) { toast("Treba otázku a aspoň 2 možnosti"); return; }
        if (!ks.length && !draft.mc) { toast("Zaškrtni správnu možnosť (alebo zapni „0 až všetky“)"); return; }
        var w = edVal(b.querySelector('[data-k="w"]'));
        var dd = { o: opts, k: ks[0], w: w, fx: opts.map(function (x, i) { return /^(všetk|ani jed|žiadn)/i.test(plain(x)) ? i : -1; }).filter(function (i) { return i >= 0; }) };
        if (draft.mc) { dd.mc = 1; dd.ks = ks; dd.k = ks.length ? ks[0] : -1; } else if (ks.length > 1) dd.ks = ks;
        out.push(Object.assign({}, base, { i: c && c.it === "abc" ? c.i : "u" + IO.idOf(draft.f + Date.now()), k: "i", it: "abc", f: draft.f, d: dd,
          a: ks.map(function (k) { return opts[k]; }).join("<br>"), m: w ? "<p>" + w + "</p>" : undefined }));
      } else {
        var zt = draft.zt || "";
        if (!IO.hasCloze(zt)) { toast("Označ v texte aspoň jedno slovo na skrytie"); return; }
        var zg = c && c.zg ? c.zg : "u" + IO.idOf(zt + Date.now());
        IO.clozeNums(zt).forEach(function (n) {
          out.push(Object.assign({}, base, { i: zg + "-c" + n, zg: zg, zt: zt, k: "z", cz: 1, f: IO.cloze(zt, n, false), a: IO.cloze(zt, n, true), m: draft.m || undefined }));
        });
      }
      /* nahradí starú kartu (pri doplňovačke celú skupinu) na tom istom mieste */
      var at = old ? list.indexOf(old) : -1;
      if (old && old.zg) list = list.filter(function (x, i) { if (x.zg === old.zg && x !== old) { if (i < at) at--; return false; } return true; });
      if (at >= 0) list.splice.apply(list, [at, 1].concat(out)); else list.push.apply(list, out);
      d.c = list;
      if (old && old.zg) { var keepIds = out.map(function (x) { return x.i; }); Object.keys(P(d).cards).forEach(function (id) { if (id.indexOf(old.zg + "-c") === 0 && keepIds.indexOf(id) < 0) delete P(d).cards[id]; }); saveProg(d); }
      d.mod = Date.now();
      await DB.saveDeck(d); index();
      out.forEach(function (x) { delete artCache[d.id + "/" + x.i]; });
      /* karta v kanáli sa prekreslí na mieste */
      items.forEach(function (it, i) { if (it.d === d && out.some(function (x) { return x.i === it.c.i; })) { it.c = out.filter(function (x) { return x.i === it.c.i; })[0]; it.st = null; rerender(i); } });
      side(); top();
      toast(old ? "Uložené" : out.length > 1 ? "Pridaných " + out.length + " kariet" : "Karta pridaná");
      if (again) { c = null; draft = {}; draw(); return; }
      if (back) back(); else closeDlg();
    }
    draw();
  }

  /* ── úprava balíka a kapitol ───────────────────────────────────────── */
  function editDeck(d0) {
    var isNew = !d0, d = d0 || { id: IO.newId("d"), name: "", ch: [], c: [], made: Date.now() };
    /* pracovná kópia kapitol ako uzly so smerníkom na rodiča; karty sa na uzly prepoja pri uložení */
    var nodes = d.ch.map(function (c, i) { return { t: c.t, n: c.n || "", s: c.s, old: i, up: null }; });
    nodes.forEach(function (x, i) { var u = d.ch[i].u; x.up = u != null && u >= 0 && nodes[u] ? nodes[u] : null; });
    var order = d._pre ? d._pre.map(function (p) { return nodes[p.i]; }) : nodes.slice();
    var q = "", fch = "all", limit = 150;
    function depth(x) { var n = 0; for (var u = x.up; u && n < 30; u = u.up) n++; return n; }
    function subtree(x) { var out = [x], i = order.indexOf(x) + 1; while (i < order.length && isUnder(order[i], x)) out.push(order[i++]); return out; }
    function isUnder(a, b) { for (var u = a.up; u; u = u.up) if (u === b) return true; return false; }
    function draw() {
      var h = '<div class="fl-form"><label>Názov <input type="text" data-name value="' + esc(d.name) + '" placeholder="napr. Patológia – skúška" maxlength="80"></label>' +
        '<label class="row">Farba <input type="color" data-theme value="' + esc(color(d)) + '"></label>' +
        '<h3>Kapitoly <small>(' + order.length + ")</small></h3>" + '<div class="fl-chs">' + order.map(function (x, i) {
          return '<div class="fl-chrow" style="--lv:' + depth(x) + '" data-i="' + i + '"><input type="text" class="n" value="' + esc(x.n) + '" placeholder="č." aria-label="Číslo">' +
            '<input type="text" class="t" value="' + esc(x.t) + '" placeholder="Názov kapitoly">' +
            '<span class="ops"><button type="button" data-op="up" title="Vyššie">↑</button><button type="button" data-op="down" title="Nižšie">↓</button>' +
            '<button type="button" data-op="in" title="Podkapitola">→</button><button type="button" data-op="out" title="O úroveň vyššie">←</button><button type="button" data-op="del" title="Zmazať">×</button></span></div>';
        }).join("") + '</div><button type="button" class="kt-btn" data-addch>＋ Kapitola</button>';
      if (!isNew) {
        var list = d.c.filter(function (c) {
          if (fch !== "all" && String(chOfCard(d, c)) !== fch) return false;
          return !q || hay(c).indexOf(q) >= 0;
        });
        h += '<h3>Karty <small>(' + d.c.length + ')</small></h3><div class="fl-cbar"><input type="search" data-cq placeholder="Hľadať v kartách" value="' + esc(q) + '">' +
          '<select data-cf><option value="all">Všetky kapitoly</option>' + chOptions(d, fch === "all" ? null : +fch).replace('value="-1"', 'value="-1"' + (fch === "-1" ? " selected" : "")) + "</select>" +
          '<button type="button" class="kt-btn pri" data-addc>＋ Karta</button></div><div class="fl-clist">' + list.slice(0, limit).map(function (c) {
            var ci = chOfCard(d, c);
            return '<div class="fl-citem" data-id="' + esc(c.i) + '"><span class="f">' + esc(plain(c.f).slice(0, 140) || "(obrázok)") + '</span><span class="a">' + esc(plain(c.it === "abc" ? c.a : c.a).slice(0, 90)) + "</span>" +
              (ci >= 0 ? '<span class="ch">' + esc(chName(d, ci)) + "</span>" : "") + "</div>";
          }).join("") + (list.length > limit ? '<button type="button" class="kt-btn" data-morec>Zobraziť ďalšie (' + (list.length - limit) + ")</button>" : "") +
          (!list.length ? '<p class="fl-note">Žiadne karty.</p>' : "") + "</div>";
      }
      h += "</div>";
      var b = dialog(isNew ? "Nový balík" : "Upraviť balík", h, { wide: true, foot: '<button type="button" class="kt-btn pri" data-save>' + (isNew ? "Vytvoriť" : "Uložiť") + "</button>" });
      b.onclick = function (e) {
        var t = e.target, x;
        if ((x = t.closest("[data-op]"))) { pull(); chOp(+t.closest(".fl-chrow").dataset.i, x.dataset.op); draw(); return; }
        if (t.closest("[data-addch]")) { pull(); order.push({ t: "", n: "", up: null, old: -1 }); draw(); var ins = b.querySelectorAll(".fl-chrow .t"); ins[ins.length - 1].focus(); return; }
        if (t.closest("[data-addc]")) { pull(); commit(false).then(function () { editCard(d, null, fch !== "all" && fch !== "-1" ? +fch : null, function () { editDeck(d); }); }); return; }
        if (t.closest("[data-morec]")) { pull(); limit += 300; draw(); return; }
        if ((x = t.closest(".fl-citem"))) {
          pull();
          var card = d.c.filter(function (c) { return c.i === x.dataset.id; })[0];
          commit(false).then(function () { editCard(d, card, null, function () { editDeck(d); }); });
        }
      };
      var cq = b.querySelector("[data-cq]");
      if (cq) cq.oninput = function () { pull(); q = norm(this.value.trim()); later("dq", function () { draw(); var n = $("dlgB").querySelector("[data-cq]"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200); };
      var cf = b.querySelector("[data-cf]");
      if (cf) cf.onchange = function () { pull(); fch = this.value; draw(); };
      $("dlgF").onclick = function (e) { if (e.target.closest("[data-save]")) { pull(); commit(true); } };
    }
    function pull() {
      var b = $("dlgB");
      d.name = b.querySelector("[data-name]").value.trim();
      d.theme = b.querySelector("[data-theme]").value;
      b.querySelectorAll(".fl-chrow").forEach(function (r) { var x = order[+r.dataset.i]; x.t = r.querySelector(".t").value.trim(); x.n = r.querySelector(".n").value.trim(); });
    }
    function chOp(i, op) {
      var x = order[i], sub = subtree(x);
      if (op === "del") {
        var nKids = sub.length - 1, nCards = d.c.filter(function (c) { return sub.some(function (s) { return s.old === chOfCard(d, c) && s.old >= 0; }); }).length;
        if ((nKids || nCards) && !confirm("Zmazať kapitolu" + (nKids ? " aj s " + nKids + " podkapitolami" : "") + "? " + (nCards ? nCards + " kariet ostane v balíku bez kapitoly." : ""))) return;
        order = order.filter(function (y) { return sub.indexOf(y) < 0; });
        sub.forEach(function (y) { y.dead = 1; });
        return;
      }
      var sibs = order.filter(function (y) { return y.up === x.up; }), k = sibs.indexOf(x);
      if (op === "up" && k > 0) { move(sub, order.indexOf(sibs[k - 1])); }
      if (op === "down" && k < sibs.length - 1) { var nb = subtree(sibs[k + 1]); move(sub, order.indexOf(nb[nb.length - 1]) + 1 - sub.length); }
      if (op === "in" && k > 0) x.up = sibs[k - 1];
      if (op === "out" && x.up) { var par = x.up, ps = subtree(par); x.up = par.up; order = order.filter(function (y) { return sub.indexOf(y) < 0; }); var at = order.indexOf(ps[ps.length - 1]) + 1; order.splice.apply(order, [at, 0].concat(sub)); }
    }
    function move(sub, at) { order = order.filter(function (y) { return sub.indexOf(y) < 0; }); at = Math.max(0, Math.min(order.length, at)); order.splice.apply(order, [at, 0].concat(sub)); }
    async function commit(close) {
      if (!d.name) { if (close) { toast("Zadaj názov balíka"); return; } d.name = "Nový balík"; }
      order = order.filter(function (x) { return x.t || x.n; });
      var map = {};
      order.forEach(function (x, i) { if (x.old >= 0) map[x.old] = i; });
      var oldCh = d.ch;
      d.ch = order.map(function (x, i) { return { n: x.n, t: x.t || x.n, s: x.s || "k" + i + "-" + Date.now().toString(36), u: x.up && order.indexOf(x.up) >= 0 ? order.indexOf(x.up) : -1 }; });
      d.c.forEach(function (c) { c.c = c.c >= 0 && c.c < oldCh.length && map[c.c] != null ? map[c.c] : -1; });
      order.forEach(function (x, i) { x.old = i; });
      /* výber kapitol balíka sa prepočíta na nové indexy */
      var s = selOf(d);
      if (Array.isArray(s)) set.sel[d.id] = s.map(function (x) { return x === -1 ? -1 : map[x]; }).filter(function (x) { return x != null; });
      if (isNew) { d.ord = decks.length ? Math.max.apply(null, decks.map(function (x) { return x.ord || 0; })) + 1 : 0; decks.push(d); set.sel = {}; set.sel[d.id] = "all"; isNew = false; }
      d.mod = Date.now();
      await DB.saveDeck(d); index(); normSel(d); saveSet(); side(); restart();
      if (close) { closeDlg(); toast("Balík uložený"); }
    }
    draw();
    if (isNew) setTimeout(function () { var n = $("dlgB").querySelector("[data-name]"); if (n) n.focus(); }, 50);
  }

  /* ── import ────────────────────────────────────────────────────────── */
  function pickFiles() { closeDlg(); $("file").value = ""; $("file").click(); }
  $("file").addEventListener("change", function () { importFiles(Array.prototype.slice.call(this.files)); });
  ["dragenter", "dragover"].forEach(function (ev) { document.addEventListener(ev, function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0) { e.preventDefault(); document.body.classList.add("drop"); } }); });
  ["dragleave", "drop"].forEach(function (ev) { document.addEventListener(ev, function (e) { if (ev === "dragleave" && e.relatedTarget) return; document.body.classList.remove("drop"); }); });
  document.addEventListener("drop", function (e) { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); importFiles(Array.prototype.slice.call(e.dataTransfer.files)); } });

  /* najprv sa načítajú všetky súbory: testy bez kľúča a karty otázka–odpoveď si berú správnu odpoveď a možnosti
     z knižnice aj z ostatných súborov toho istého importu (napr. Quizlet + Anki s riešeniami naraz) */
  async function importFiles(files) {
    var plans = [], errs = [];
    for (var i = 0; i < files.length; i++) {
      dialog("Import", '<p class="fl-note">Čítam ' + esc(files[i].name) + (files.length > 1 ? " (" + (i + 1) + "/" + files.length + ")" : "") + "…</p>");
      try { var p = await IO.read(files[i]); p.file = files[i].name; plans.push(p); }
      catch (e) { errs.push(files[i].name + ": " + (e.message || e)); }
    }
    if (!plans.length) { dialog("Import sa nepodaril", errs.map(function (x) { return "<p>" + esc(x) + "</p>"; }).join("") + formatsHelp()); return; }
    if (errs.length) plans[0].warn = (plans[0].warn || []).concat(errs.map(function (x) { return "Nenačítané – " + x; }));
    var ix = IO.keyIndex(plans.reduce(function (a, p) { return a.concat(p.decks || []); }, decks.slice()));
    for (var j = 0; j < plans.length; j++) {
      plans[j].ix = ix; plans[j].pos = plans.length > 1 ? (j + 1) + "/" + plans.length : "";
      await prepAbc(plans[j], false);
      var ok = await review_(plans[j]);
      if (!ok) break;
    }
    var n = await fillLibrary();
    if (n) { restart(); side(); toast("Doplnené správne odpovede z iných balíkov: " + n); }
  }
  /* priebeh dlhšej práce v dialógu (ukáže sa pri prvom tick); tick vráti false po Zrušiť alebo zavretí okna */
  function working(title, text) {
    var el = null, stop = false;
    return function (done, total) {
      if (stop || (el && !$("dlg").open)) return false;
      if (!el) {
        el = dialog(title, '<p class="fl-note" role="status">' + esc(text) + '… <span></span></p><progress class="fl-prog"></progress>', { foot: '<button type="button" class="kt-btn" data-no>Zrušiť</button>' });
        $("dlgF").onclick = function (e) { if (e.target.closest("[data-no]")) stop = true; };
      }
      el.querySelector("span").textContent = done.toLocaleString("sk") + " / " + total.toLocaleString("sk");
      var pr = el.querySelector("progress"); pr.max = total; pr.value = done;
      return true;
    };
  }
  /* test ABCD pri importe: kľúč z iných balíkov vždy; karty otázka–odpoveď → test len keď to používateľ zaškrtne.
     Po zrušení ostanú karty neprerobené. */
  async function prepAbc(plan, convert) {
    if (!plan.decks || plan.kind === "progress") return;
    if (plan._raw) plan.decks = JSON.parse(plan._raw); else plan._raw = JSON.stringify(plan.decks);
    plan.abcConv = convert;
    var A = { conv: 0, matched: 0, gen: 0, filled: 0, keyless: 0, able: 0 };
    var show = working("Import" + (plan.pos ? " " + plan.pos : ""), "Prerábam karty na test ABCD"), base = 0;
    var total = convert ? plan.decks.reduce(function (n, d) { return n + d.c.filter(IO.abcAble).length; }, 0) : 0;
    for (var i = 0; i < plan.decks.length; i++) {
      var s = await IO.abcify(plan.decks[i], plan.ix || {}, convert, function (done) { return show(base + done, total); });
      if (!s) return prepAbc(plan, false);
      base += s.able;
      for (var k in A) A[k] += s[k];
    }
    plan.abc = A;
  }
  function abcInfo(plan) {
    var A = plan.abc; if (!A) return "";
    var tests = 0, all = 0;
    plan.decks.forEach(function (d) { all += d.c.length; d.c.forEach(function (c) { if (c.it === "abc") tests++; }); });
    if (!tests && !A.able) return "";
    var li = [];
    if (A.filled) li.push("✓ " + A.filled + " " + plural(A.filled, "otázke", "otázkam", "otázkam") + " doplnená správna odpoveď z iného balíka (aj s vysvetlením, ak ho tam má)");
    if (A.matched) li.push("✓ " + A.matched + " " + plural(A.matched, "karta", "karty", "kariet") + " otázka–odpoveď → pôvodné možnosti z iného balíka");
    if (A.gen) li.push("◇ " + A.gen + " " + plural(A.gen, "karta", "karty", "kariet") + " otázka–odpoveď → nesprávne možnosti vybrané z ostatných odpovedí");
    if (A.keyless) li.push("⚠ " + A.keyless + " " + plural(A.keyless, "otázka", "otázky", "otázok") + " bez správnej odpovede – doplní sa, keď importuješ zdroj s riešením, alebo ju označíš pri učení");
    return '<div class="fl-abcinfo"><b>Test ABCD: ' + tests + " z " + all + "</b>" + (li.length ? "<ul>" + li.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      (A.able ? '<label class="chk"><input type="checkbox" data-abc' + (plan.abcConv ? " checked" : "") + "> Prerobiť karty otázka–odpoveď na test ABCD (" + A.able + ")</label>" : "") + "</div>";
  }
  function formatsHelp() {
    return '<details class="fl-help"><summary>Čo sa dá importovať</summary><ul>' +
      "<li><b>Anki</b> .apkg / .colpkg (aj s postupom, obrázkami a zvukom; podbalíky = kapitoly)</li>" +
      "<li><b>Flows</b> .flows (vlastný formát, aj s postupom), .json/.js z Flows kníh, postup z knihy</li>" +
      "<li><b>Tabuľka</b> .csv .tsv .txt (Quizlet, Excel, export z Anki), <b>Excel</b> .xlsx – hárky = kapitoly</li>" +
      "<li><b>Text</b> .txt .md: <code>otázka::odpoveď</code>, <code>Q: / A:</code>, <code>pojem – význam</code>, bloky oddelené prázdnym riadkom, " +
      "testy <code>a) b) c)</code> so správnou označenou <code>*</code> alebo riadkom <code>Správne: b</code>; nadpisy <code>#</code> = kapitoly</li>" +
      "<li><b>.zip</b> s ktorýmkoľvek z nich (aj s obrázkami)</li></ul></details>";
  }
  /* kontrola pred uložením; vráti Promise<true|false> */
  function review_(plan) {
    return new Promise(function (resolve) {
      if (plan.kind === "progress") { progressImport(plan, resolve); return; }
      var opt = { names: plan.decks.map(function (d) { return d.name; }), mode: plan.decks.map(function (d) { return byDeck[d.id] ? "update" : "new"; }), into: "", withProg: true, setts: false };
      /* ten istý balík Anki znova (id kariet sú z poznámok): predvolene obnoviť karty v existujúcom, postup ostane */
      if (plan.decks.length === 1 && plan.decks[0].src && plan.decks[0].src.type === "anki") {
        var ids = {}; plan.decks[0].c.forEach(function (c) { ids[c.i] = 1; });
        decks.forEach(function (d) { if (!opt.into && d.c.filter(function (c) { return ids[c.i]; }).length > plan.decks[0].c.length / 2) opt.into = d.id; });
      }
      function cardsN() { return plan.decks.reduce(function (s, d) { return s + d.c.length; }, 0); }
      /* prepočet testov; ak používateľ medzitým okno zavrel, import sa skončil */
      async function redo(convert) {
        await prepAbc(plan, convert);
        if ($("dlg").open) draw(); else resolve(false);
      }
      function draw() {
        var h = '<p class="fl-note">' + esc(plan.file) + " · " + esc(plan.fmt || "") + "</p>";
        (plan.warn || []).forEach(function (w) { h += '<p class="fl-warn">⚠ ' + esc(w) + "</p>"; });
        if (plan.kind === "table") h += tableUi(plan.table);
        h += abcInfo(plan);
        plan.decks.forEach(function (d, i) {
          var ex = byDeck[d.id];
          h += '<div class="fl-imp"><label>Balík <input type="text" data-nm="' + i + '" value="' + esc(opt.names[i]) + '"></label><p class="fl-note">' + d.c.length + " " + plural(d.c.length, "karta", "karty", "kariet") +
            (d.ch.length ? " · " + d.ch.length + " " + plural(d.ch.length, "kapitola", "kapitoly", "kapitol") : "") + "</p>" +
            (ex ? '<div class="fl-seg" data-md="' + i + '"><button type="button" data-v="update"' + (opt.mode[i] === "update" ? ' class="on"' : "") + ">Aktualizovať „" + esc(ex.name) + "“</button>" +
              '<button type="button" data-v="new"' + (opt.mode[i] === "new" ? ' class="on"' : "") + ">Ako nový balík</button></div>" +
              '<p class="fl-note">Aktualizácia nahradí karty a kapitoly, postup kariet s rovnakým id ostane.</p>' : "") +
            sample(d) + "</div>";
        });
        if (plan.decks.length === 1 && decks.length && !byDeck[plan.decks[0].id]) {
          h += '<label>Kam <select data-into><option value="">Nový balík</option>' + decks.map(function (x) { return '<option value="' + esc(x.id) + '"' + (opt.into === x.id ? " selected" : "") + ">Pridať do: " + esc(x.name) + "</option>"; }).join("") + "</select></label>" +
            '<p class="fl-note">Pridanie do balíka obnoví karty, ktoré v ňom už sú, a ich postup ostane.</p>';
        }
        if (plan.prog && plan.progCount) h += '<label class="chk"><input type="checkbox" data-wp' + (opt.withProg ? " checked" : "") + "> Zachovať postup učenia (" + plan.progCount + " kariet s históriou)</label>";
        if (plan.set) h += '<label class="chk"><input type="checkbox" data-st' + (opt.setts ? " checked" : "") + "> Obnoviť aj nastavenia, výbery a dennú štatistiku (celá záloha)</label>";
        var b = dialog("Import" + (plan.pos ? " " + plan.pos : ""), h, { wide: true, foot: '<button type="button" class="kt-btn" data-no>Zrušiť</button><button type="button" class="kt-btn pri" data-go>Importovať ' + cardsN() + " " + plural(cardsN(), "kartu", "karty", "kariet") + "</button>" });
        b.oninput = function (e) { var n = e.target.closest("[data-nm]"); if (n) opt.names[+n.dataset.nm] = n.value; };
        b.onchange = function (e) {
          var t = e.target;
          if (t.closest("[data-into]")) opt.into = t.value;
          if (t.closest("[data-wp]")) opt.withProg = t.checked;
          if (t.closest("[data-st]")) opt.setts = t.checked;
          if (t.closest("[data-abc]")) redo(t.checked);
          if (t.closest("[data-role]") || t.closest("[data-hdr]") || t.closest("[data-html]")) {
            var T = plan.table;
            if (t.closest("[data-role]")) T.roles[+t.dataset.role] = t.value;
            if (t.closest("[data-hdr]")) T.header = t.checked;
            if (t.closest("[data-html]")) T.html = t.checked;
            var keepId = plan.decks[0].id, np = IO.fromTable(T);
            np.decks[0].id = keepId; plan.decks = np.decks; plan._raw = null; redo(plan.abcConv);
          }
        };
        b.onclick = function (e) { var s = e.target.closest("[data-md] [data-v]"); if (s) { opt.mode[+s.parentNode.dataset.md] = s.dataset.v; draw(); } };
        $("dlgF").onclick = async function (e) {
          if (e.target.closest("[data-no]")) { closeDlg(); resolve(false); return; }
          if (!e.target.closest("[data-go]")) return;
          if (!cardsN()) { toast("Nie je čo importovať"); return; }
          e.target.disabled = true; e.target.textContent = "Ukladám…";
          try { await commitPlan(plan, opt); closeDlg(); resolve(true); }
          catch (er) { dialog("Import sa nepodaril", "<p>" + esc(er.message || er) + "</p>"); resolve(false); }
        };
      }
      draw();
    });
  }
  function sample(d) {
    var s = d.c.slice(0, 3);
    if (!s.length) return '<p class="fl-warn">Žiadne karty – skontroluj stĺpce.</p>';
    return '<div class="fl-sample">' + s.map(function (c) {
      return '<div><b>' + esc(plain(c.f).slice(0, 160)) + "</b>" + (c.it === "abc" ? "<ol type=A>" + c.d.o.map(function (o, i) { return "<li" + ((c.d.ks || [c.d.k]).indexOf(i) >= 0 ? ' class="ok"' : "") + ">" + esc(plain(o).slice(0, 80)) + "</li>"; }).join("") + "</ol>" : "<span>" + esc(plain(c.a).slice(0, 200)) + "</span>") +
        (c.c >= 0 && d.ch[c.c] ? '<small>' + esc(IO.chPath(d, c.c).join(" › ")) + "</small>" : "") + "</div>";
    }).join("") + "</div>";
  }
  function tableUi(T) {
    var rows = T.rows.slice(0, 4), w = Math.max.apply(null, T.rows.slice(0, 50).map(function (r) { return r.length; }));
    var h = '<div class="fl-map"><table><thead><tr>';
    for (var i = 0; i < w; i++) {
      h += '<th><select data-role="' + i + '">' + Object.keys(IO.ROLE_NAMES).map(function (k) { return '<option value="' + k + '"' + (T.roles[i] === k ? " selected" : "") + ">" + IO.ROLE_NAMES[k] + "</option>"; }).join("") + "</select></th>";
    }
    h += "</tr></thead><tbody>" + rows.map(function (r, ri) {
      var cells = ""; for (var j = 0; j < w; j++) cells += "<td>" + esc(plain(r[j] || "").slice(0, 70)) + "</td>";
      return '<tr class="' + (T.header && ri === 0 ? "hdr" : "") + '">' + cells + "</tr>";
    }).join("") + "</tbody></table></div>" +
      '<label class="chk"><input type="checkbox" data-hdr' + (T.header ? " checked" : "") + "> Prvý riadok je hlavička</label>" +
      '<label class="chk"><input type="checkbox" data-html' + (T.html ? " checked" : "") + "> Bunky obsahujú HTML</label>";
    return h;
  }
  async function commitPlan(plan, opt) {
    var media = await IO.loadMedia(plan), touched = [], idMap = {};
    for (var i = 0; i < plan.decks.length; i++) {
      var pd = plan.decks[i], name = (opt.names[i] || pd.name || "Balík").trim(), mode = opt.mode[i], target;
      if (plan.decks.length === 1 && opt.into && byDeck[opt.into]) {
        target = byDeck[opt.into];
        mergeInto(target, pd);
        idMap[pd.id] = target.id;
      } else if (mode === "update" && byDeck[pd.id]) {
        target = byDeck[pd.id];
        target.name = name; target.ch = pd.ch; target.c = pd.c; if (pd.theme) target.theme = pd.theme; target.src = pd.src || target.src;
        idMap[pd.id] = target.id;
      } else {
        var nid = byDeck[pd.id] ? IO.newId("d") : pd.id;
        target = { id: nid, name: name, theme: pd.theme, ch: pd.ch, c: pd.c, src: pd.src || { type: "import", file: plan.file }, made: Date.now(),
          ord: decks.length ? Math.max.apply(null, decks.map(function (x) { return x.ord || 0; })) + 1 + i : i };
        decks.push(target); idMap[pd.id] = nid;
      }
      target.mod = Date.now();
      await DB.saveDeck(target);
      touched.push(target);
    }
    index();   // nové balíky do byDeck skôr, než sa k nim priradí postup
    if (media.length) {
      var by = {};
      media.forEach(function (m) { var id = idMap[m.deck] || (touched[0] && touched[0].id); (by[id] || (by[id] = [])).push({ name: m.name, blob: m.blob }); });
      for (var k in by) await DB.putMedia(k, by[k]);
      Object.keys(mediaUrls).forEach(function (x) { delete mediaUrls[x]; });
    }
    if (plan.prog && opt.withProg) {
      for (var pid in plan.prog) {
        var tid = idMap[pid]; if (!tid) continue;
        var dst = P(byDeck[tid]).cards, src = plan.prog[pid].cards || {};
        for (var cid in src) { var a = dst[cid], b = src[cid]; if (!a || (b.reps || 0) >= (a.reps || 0)) dst[cid] = b; }
        await DB.saveProg(P(byDeck[tid]));
      }
    }
    if (plan.set && opt.setts) {
      var ns = Object.assign(defaults(), plan.set); set = ns;
      if (plan.days) { for (var dk in plan.days) days[dk] = plan.days[dk]; saveDays(); }
      makeSched();
    }
    index();
    set.sel = {}; touched.forEach(function (d) { set.sel[d.id] = "all"; set.open[d.id] = true; });
    flt = fltNorm = ""; ver++;
    saveSet(); side(); restart();
    toast("Importované: " + touched.map(function (d) { return d.name; }).join(", "));
  }
  /* pridanie do existujúceho balíka: kapitoly podľa názvu (cesty), karty podľa id */
  function mergeInto(t, s) {
    var key = function (d, ci) { return IO.chPath(d, ci).join("\u0001"); }, have = {};
    t.ch.forEach(function (c, i) { have[key(t, i)] = i; });
    var map = {};
    s.ch.forEach(function (c, i) {
      var k = key(s, i);
      if (have[k] == null) { var u = c.u != null && c.u >= 0 ? map[c.u] : -1; t.ch.push({ n: c.n, t: c.t, s: c.s, u: u == null ? -1 : u }); have[k] = t.ch.length - 1; }
      map[i] = have[k];
    });
    var idx = {}; t.c.forEach(function (c, i) { idx[c.i] = i; });
    s.c.forEach(function (c) {
      var n = Object.assign({}, c, { c: c.c >= 0 && map[c.c] != null ? map[c.c] : -1 });
      if (idx[c.i] != null) t.c[idx[c.i]] = n; else t.c.push(n);
    });
  }
  function progressImport(plan, resolve) {
    var ids = Object.keys(plan.prog.cards || {}), best = null, bestN = 0;
    decks.forEach(function (d) { var have = {}; d.c.forEach(function (c) { have[c.i] = 1; }); var n = ids.filter(function (x) { return have[x]; }).length; if (n > bestN) { bestN = n; best = d; } });
    if (!best) { dialog("Postup z knihy", "<p>Tento súbor je postup učenia z Flows knihy (" + ids.length + " kariet), ale žiadny balík nemá tie isté karty. Najprv importuj karty knihy (assets/karty/karty-data.js).</p>"); resolve(false); return; }
    var b = dialog("Postup z knihy", "<p>" + ids.length + " záznamov. Priradiť k balíku:</p><label><select data-pd>" + decks.map(function (d) { return '<option value="' + esc(d.id) + '"' + (d === best ? " selected" : "") + ">" + esc(d.name) + "</option>"; }).join("") + "</select></label>" +
      '<p class="fl-note">Zhoda: ' + bestN + " kariet. Pri karte s postupom aj tu vyhrá záznam s viac opakovaniami.</p>",
      { foot: '<button type="button" class="kt-btn pri" data-go>Načítať postup</button>' });
    $("dlgF").onclick = async function (e) {
      if (!e.target.closest("[data-go]")) return;
      var d = byDeck[b.querySelector("[data-pd]").value], dst = P(d).cards, n = 0;
      for (var id in plan.prog.cards) { var a = dst[id], x = plan.prog.cards[id]; if (!a || (x.reps || 0) >= (a.reps || 0)) { dst[id] = x; n++; } }
      if (plan.prog.days) for (var k in plan.prog.days) if (!days[k]) days[k] = plan.prog.days[k];
      await DB.saveProg(P(d)); saveDays(); closeDlg(); restart(); side(); toast("Postup načítaný: " + n + " kariet"); resolve(true);
    };
  }

  /* ── export ────────────────────────────────────────────────────────── */
  function exportDlg(only) {
    var chosen = {}, fmt = "flows", wp = true, hp = false, wm = true, full = false;   // hp = postup v HTML: stránka je na posielanie, preto predvolene bez
    (only || decks.filter(selOf).map(function (d) { return d.id; })).forEach(function (id) { chosen[id] = 1; });
    if (!Object.keys(chosen).length) decks.forEach(function (d) { chosen[d.id] = 1; });
    function draw() {
      var n = Object.keys(chosen).length;
      var h = '<h3>Balíky</h3><div class="fl-dl">' + decks.map(function (d) { return '<label class="chk"><input type="checkbox" data-dk="' + esc(d.id) + '"' + (chosen[d.id] ? " checked" : "") + "> " + esc(d.name) + " <small>" + d.c.length + "</small></label>"; }).join("") + "</div>" +
        '<h3>Formát</h3><div class="fl-seg col" data-fm>' + [["flows", "Flows (.flows)", "vlastný formát – dá sa importovať späť, aj s postupom a obrázkami"],
          ["html", "HTML → FLOWS (.html)", "stránka na poslanie – po otvorení hneď stiahne súbor .flows, funguje aj bez internetu"],
          ["anki", "Anki (.txt)", "v Anki: Súbor → Importovať; balík a kapitoly ako podbalíky"],
          ["csv", "Tabuľka (.csv)", "Excel, Tabuľky Google, Quizlet"],
          ["book", "Flows knihy (.json)", "tvar assets/karty/karty-data.js – len jeden balík"]].map(function (x) {
          return '<button type="button" data-v="' + x[0] + '"' + (fmt === x[0] ? ' class="on"' : "") + "><b>" + x[1] + "</b><small>" + x[2] + "</small></button>";
        }).join("") + "</div>";
      if (fmt === "flows") h += '<label class="chk"><input type="checkbox" data-wp' + (wp ? " checked" : "") + "> S postupom učenia (intervaly, pozastavené karty)</label>" +
        '<label class="chk"><input type="checkbox" data-wm' + (wm ? " checked" : "") + "> S obrázkami a zvukom</label>" +
        '<label class="chk"><input type="checkbox" data-full' + (full ? " checked" : "") + "> Celá záloha (aj nastavenia, výbery a denná štatistika)</label>";
      if (fmt === "html") h += '<label class="chk"><input type="checkbox" data-hp' + (hp ? " checked" : "") + "> S mojím postupom učenia</label>" +
        '<label class="chk"><input type="checkbox" data-wm' + (wm ? " checked" : "") + "> S obrázkami a zvukom</label>";
      if (fmt === "book" && n !== 1) h += '<p class="fl-warn">Vyber práve jeden balík.</p>';
      var b = dialog("Export", h, { wide: true, foot: '<button type="button" class="kt-btn pri" data-go' + (!n || (fmt === "book" && n !== 1) ? " disabled" : "") + ">Exportovať</button>" });
      b.onchange = function (e) {
        var t = e.target;
        if (t.dataset.dk) { if (t.checked) chosen[t.dataset.dk] = 1; else delete chosen[t.dataset.dk]; draw(); }
        if (t.hasAttribute("data-wp")) wp = t.checked;
        if (t.hasAttribute("data-hp")) hp = t.checked;
        if (t.hasAttribute("data-wm")) wm = t.checked;
        if (t.hasAttribute("data-full")) full = t.checked;
      };
      b.onclick = function (e) { var x = e.target.closest("[data-fm] [data-v]"); if (x) { fmt = x.dataset.v; draw(); } };
      $("dlgF").onclick = async function (e) {
        var go = e.target.closest("[data-go]"); if (!go) return;
        go.disabled = true; go.textContent = "Pripravujem…";
        var list = decks.filter(function (d) { return chosen[d.id]; }), blob, name, stamp = dayKey();
        var slug = list.length === 1 ? fileSlug(list[0].name) : "flows";
        try {
          if (fmt === "flows" || fmt === "html") {
            var pr = null, media = [];
            if (fmt === "html" ? hp : wp) { pr = {}; list.forEach(function (d) { if (prog[d.id] && Object.keys(prog[d.id].cards).length) pr[d.id] = { cards: prog[d.id].cards }; }); }
            if (wm) for (var i = 0; i < list.length; i++) { (await DB.deckMedia(list[i].id)).forEach(function (m) { media.push({ deck: m.deck, name: m.name, blob: m.blob }); }); }
            if (fmt === "html") {
              if (list.length > 1) slug = "flows-baliky";
              blob = await IO.exportHtml({ decks: list, prog: pr, media: media, name: slug + ".flows", color: list.length === 1 ? color(list[0]) : "" });
              name = slug + (list.length > 1 ? "" : "-flows") + ".html";
            } else {
              blob = await IO.exportFlows({ decks: list, prog: pr, media: media, days: full ? days : null, set: full ? set : null });
              name = slug + "-" + stamp + ".flows";
            }
          } else if (fmt === "anki") { blob = IO.exportAnkiTxt(list); name = slug + "-anki.txt"; }
          else if (fmt === "csv") { blob = IO.exportCsv(list); name = slug + ".csv"; }
          else { blob = IO.exportBook(list[0]); name = slug + "-karty.json"; }
          download(blob, name); closeDlg(); toast("Uložené: " + name);
        } catch (er) { dialog("Export sa nepodaril", "<p>" + esc(er.message || er) + "</p>"); }
      };
    }
    draw();
  }
  function fileSlug(s) { return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "balik"; }
  function download(blob, name) {
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  /* ── prehľad ───────────────────────────────────────────────────────── */
  function stats() {
    var sel = selCards(), now = Date.now(), end = dayEnd(), c = { n: 0, l: 0, y: 0, m: 0, s: 0 }, fc = [], today0 = SM.dayIndex(now);
    for (var i = 0; i < 14; i++) fc.push(0);
    sel.forEach(function (x) {
      var r = rec(x.d, x.c);
      if (r && r.sus) { c.s++; return; }
      if (!r || !r.st) { c.n++; return; }
      if (r.st !== 2) { c.l++; fc[0]++; return; }
      if (r.ivl >= 21) c.m++; else c.y++;
      var k = Math.max(0, SM.dayIndex(r.due) - today0); if (k < 14) fc[k]++;
    });
    var t = today(), streak = 0;
    for (var d = 0; d < 400; d++) { var dd = days[dayKey(now - d * DAY)]; if (dd && dd.r) streak++; else if (d > 0) break; }
    var mx = Math.max.apply(null, fc.concat([1])), last = [];
    for (var j = 29; j >= 0; j--) { var x = days[dayKey(now - j * DAY)] || { r: 0 }; last.push(x.r); }
    var mx2 = Math.max.apply(null, last.concat([1]));
    var tot = sel.length || 1;
    var h = '<div class="fl-kpi"><div><b>' + t.r + "</b><span>dnes kariet</span></div><div><b>" + (t.r ? Math.round(t.ok / t.r * 100) + " %" : "–") + "</b><span>správne</span></div><div><b>" + t.n + "</b><span>nových dnes</span></div><div><b>" + streak + "</b><span>" + plural(streak, "deň", "dni", "dní") + " v rade</span></div></div>" +
      "<h3>Výber (" + sel.length + " kariet)</h3>" +
      '<div class="fl-stack">' + [["n", c.n, "nové", "var(--c-n)"], ["l", c.l, "učia sa", "var(--c-l)"], ["y", c.y, "mladé (< 21 d)", "var(--c-y)"], ["m", c.m, "zrelé", "var(--c-r)"], ["s", c.s, "pozastavené", "var(--fl-dim)"]].map(function (x) {
        return x[1] ? '<i style="flex:' + x[1] + ";background:" + x[3] + '" title="' + x[2] + ": " + x[1] + '"></i>' : "";
      }).join("") + '</div><div class="fl-leg">' + [["nové", c.n, "var(--c-n)"], ["učia sa", c.l, "var(--c-l)"], ["mladé", c.y, "var(--c-y)"], ["zrelé", c.m, "var(--c-r)"], ["pozastavené", c.s, "var(--fl-dim)"]].map(function (x) {
        return '<span><i style="background:' + x[2] + '"></i>' + x[0] + " " + x[1] + " (" + Math.round(x[1] / tot * 100) + " %)</span>";
      }).join("") + "</div>" +
      "<h3>Na opakovanie – ďalších 14 dní</h3>" + bars(fc, mx, function (i) { return i === 0 ? "dnes" : i === 1 ? "zajtra" : "+" + i; }) +
      "<h3>Posledných 30 dní</h3>" + bars(last, mx2, function (i) { return i === 29 ? "dnes" : i % 7 === 1 ? "−" + (29 - i) : ""; }) +
      "<h3>Balíky</h3><table class=\"fl-tab\"><tr><th>Balík</th><th>kariet</th><th>nové</th><th>naučené</th></tr>" + decks.map(function (d) {
        var n = 0, l = 0; d.c.forEach(function (x) { var r = rec(d, x); if (!r || !r.st) n++; else if (r.st === 2) l++; });
        return "<tr><td>" + esc(d.name) + "</td><td>" + d.c.length + "</td><td>" + n + "</td><td>" + l + "</td></tr>";
      }).join("") + "</table>";
    dialog("Prehľad", h, { wide: true });
  }
  function bars(v, mx, lab) {
    return '<div class="fl-bars">' + v.map(function (x, i) { return '<div title="' + x + '"><i style="height:' + Math.round(x / mx * 100) + '%"></i><b>' + (x || "") + "</b><small>" + lab(i) + "</small></div>"; }).join("") + "</div>";
  }

  /* ── nastavenia ────────────────────────────────────────────────────── */
  function settings() {
    var h = '<div class="fl-form">' +
      '<label>Plánovač opakovania <select data-s="algo"><option value="anki"' + (set.algo === "anki" ? " selected" : "") + '>SM-2 ako v Anki (predvolené)</option><option value="fsrs"' + (set.algo === "fsrs" ? " selected" : "") + ">FSRS (modernejší)</option></select></label>" +
      (set.algo === "fsrs" ? '<label>Cieľová úspešnosť FSRS <span><input type="range" min="0.8" max="0.97" step="0.01" data-s="retention" value="' + set.retention + '"> <b data-rv>' + Math.round(set.retention * 100) + " %</b></span></label>" : "") +
      '<label>Nových kariet denne <input type="number" min="0" max="9999" data-s="newDay" value="' + set.newDay + '"></label>' +
      '<label>Najviac opakovaní denne <small>(0 = bez obmedzenia)</small><input type="number" min="0" max="99999" data-s="revDay" value="' + set.revDay + '"></label>' +
      '<label>Poradie nových kariet <select data-s="order"><option value="seq"' + (set.order === "seq" ? " selected" : "") + '>Po poradí (balík → kapitola)</option><option value="rnd"' + (set.order === "rnd" ? " selected" : "") + ">Náhodne</option></select></label>" +
      '<label class="chk"><input type="checkbox" data-s="ucSkip"' + (set.ucSkip ? " checked" : "") + "> Učiť: preskočiť zrelé karty (interval ≥ 21 dní)</label>" +
      '<label class="chk"><input type="checkbox" data-s="auto"' + (set.auto ? " checked" : "") + "> Po hodnotení posunúť na ďalšiu kartu</label>" +
      '<label class="chk"><input type="checkbox" data-s="motion"' + (set.motion ? " checked" : "") + "> Pohyblivé pozadia kariet</label>" +
      '<h3>Dvojité ťuknutie na kartu</h3>' + ["l", "r"].map(function (s) {
        var cur = (set.dbl || {})[s] || (s === "l" ? 1 : 3);
        return "<label>" + (s === "l" ? "Ľavá" : "Pravá") + ' polovica karty <select data-dbl="' + s + '">' + [1, 2, 3, 4].map(function (g) {
          return '<option value="' + g + '"' + (cur === g ? " selected" : "") + ">" + NAME[g] + "</option>";
        }).join("") + "</select></label>";
      }).join("") + '<p class="fl-note">Podržanie prsta na karte otvorí kruhovú ponuku hodnotenia – potiahni na ikonu a pusť.</p>' +
      '<label>Veľkosť písma <span><input type="range" min="0.85" max="1.35" step="0.05" data-s="z" value="' + set.z + '"> <b data-zv>' + Math.round(set.z * 100) + " %</b></span></label>" +
      '<h3>Údaje</h3><p class="fl-note" data-usage>Všetko je len v tomto prehliadači (IndexedDB). Na prenos do iného zariadenia použi Export → Flows → Celá záloha.</p>' +
      '<button type="button" class="kt-btn" data-backup>⤒ Celá záloha (.flows)</button> <button type="button" class="kt-btn danger" data-wipe>🗑 Zmazať všetky údaje</button></div>';
    var b = dialog("Nastavenia", h, { wide: true });
    DB.usage().then(function (u) { if (u && u.usage != null) { var el = b.querySelector("[data-usage]"); if (el) el.textContent += " Zabraté: " + (u.usage / 1048576).toFixed(1) + " MB."; } });
    b.oninput = function (e) {
      var t = e.target, k = t.dataset.s; if (!k) return;
      if (k === "z") { set.z = +t.value; b.querySelector("[data-zv]").textContent = Math.round(set.z * 100) + " %"; applyLook(); saveSet(); }
      if (k === "retention") { set.retention = +t.value; b.querySelector("[data-rv]").textContent = Math.round(set.retention * 100) + " %"; }
    };
    b.onchange = function (e) {
      var t = e.target, k = t.dataset.s;
      if (t.dataset.dbl) { set.dbl = Object.assign({ l: 1, r: 3 }, set.dbl); set.dbl[t.dataset.dbl] = +t.value; saveSet(); return; }
      if (!k) return;
      if (t.type === "checkbox") set[k] = t.checked ? 1 : 0;
      else if (t.type === "number" || t.type === "range") set[k] = Math.max(0, +t.value || 0);
      else set[k] = t.value;
      applyLook(); makeSched(); saveSet();
      if (k === "algo") settings();
      if (/^(algo|retention|newDay|revDay|order|ucSkip)$/.test(k)) restart();
    };
    b.onclick = async function (e) {
      if (e.target.closest("[data-backup]")) { exportDlg(decks.map(function (d) { return d.id; })); return; }
      if (e.target.closest("[data-wipe]")) {
        if (!confirm("Naozaj zmazať všetky balíky, postup aj nastavenia? Nedá sa vrátiť.")) return;
        if (!confirm("Posledná šanca – zmazať všetko?")) return;
        await DB.clearAll(); location.reload();
      }
    };
  }
  function applyLook() {
    document.documentElement.style.setProperty("--z", set.z);
    document.documentElement.classList.toggle("fl-still", !set.motion);
  }
  function help() {
    dialog("Pomoc", '<div class="fl-prose"><p><b>Menu vľavo</b>: ťuknutie na názov balíka alebo kapitoly = učíš sa len to. Začiarkávaním kombinuješ viac balíkov a kapitol naraz; kombináciu si ulož ako <i>Výber</i>.</p>' +
      "<p><b>Skúšať</b> = opakovanie v odstupoch ako v Anki (nové, učia sa, na opakovanie). <b>Učiť</b> = všetko po poradí, čo nevieš, sa zopakuje na konci kapitoly; appka si pamätá, kde si skončil.</p>" +
      "<p>Ťuknutie na kartu ukáže odpoveď. Hodnotenie vpravo kartu neposunie – rolluj ďalej sám (alebo zapni posun v Nastaveniach). Druhé ťuknutie na to isté hodnotenie ho zruší.</p>" +
      "<p><b>Dvojklik</b> na kartu ju ohodnotí bez odkrytia odpovede: ľavá polovica = Neviem, pravá = Viem (zmeníš v Nastaveniach). <b>Podržanie</b> prsta otvorí kruhovú ponuku všetkých štyroch hodnotení – potiahni na ikonu a pusť.</p>" +
      "<p><b>Klávesy</b>: ↑ ↓ (j k) karty · medzera/Enter odpoveď · 1–4 hodnotenie (pri teste výber možnosti) · E úprava karty · Esc zavrie okno.</p>" +
      "<p><b>Import</b>: pretiahni súbor do okna alebo ⤓ v menu.</p>" + formatsHelp() +
      '<p class="fl-note">Flows nie je spojený s aplikáciou Anki ani s jej autormi. Anki je ochranná známka svojho vlastníka.</p></div>', { wide: true });
  }

  /* ── ukážkový balík pri prvom spustení ─────────────────────────────── */
  function sampleDeck() {
    var rows = [
      { path: ["Ako to funguje"], f: "Ako sa ukáže odpoveď?", a: "Ťukni kamkoľvek na kartu. Ďalšie ťuknutie ju znova skryje." },
      { path: ["Ako to funguje"], f: "Čo robia tlačidlá vpravo?", a: "Hodnotíš, ako si to vedel: <b>Neviem</b>, <b>Ťažké</b>, <b>Viem</b>, <b>Ľahké</b>. Pod každým je, kedy sa karta vráti." },
      { path: ["Ako to funguje"], f: "Skúšať × Učiť", a: "<b>Skúšať</b> = opakovanie v odstupoch ako v Anki.<br><b>Učiť</b> = celý výber po poradí, chyby sa zopakujú na konci kapitoly." },
      { path: ["Ako to funguje"], f: "Ako si vyberiem, čo sa učím?", a: "V menu vľavo ťukni na balík alebo kapitolu. Začiarkávaním kombinuješ viac balíkov aj kapitol naraz." },
      { path: ["Typy kariet"], f: "Ktorá možnosť je testová karta?", mcq: { o: ["Karta s možnosťami a–d", "Karta so skrytým slovom", "Obyčajná otázka a odpoveď"], k: 0, w: "Testovú kartu vytvoríš v úprave (Test a–h) alebo importom otázok s <code>a)</code>, <code>b)</code>… a označenou správnou." } },
      { path: ["Typy kariet"], f: "Flows vie importovať balíky z {{c1::Anki}} aj s {{c2::postupom učenia}}.", a: "" },
      { path: ["Typy kariet"], f: "Odkiaľ sa dá importovať?", a: "Anki (.apkg), Flows (.flows), tabuľky (.csv, .tsv, .xlsx), text (.txt, .md) a Flows kníh (.json)." }
    ];
    var built = IO.buildCards(rows);
    return { id: "ukazka", name: "Ukážka – ako na Flows", theme: "#7350b8", ch: built.ch, c: built.c, made: Date.now(), ord: 0, src: { type: "ukážka" } };
  }

  /* ── štart ─────────────────────────────────────────────────────────── */
  async function boot() {
    await DB.open();
    DB.persist();
    var r = await Promise.all([DB.decks(), DB.progs(), DB.kvGet("set"), DB.kvGet("days")]);
    decks = r[0] || []; (r[1] || []).forEach(function (p) { prog[p.id] = p; });
    if (r[2]) set = Object.assign(defaults(), r[2]);
    days = r[3] || {};
    if (!decks.length && !r[2]) { var s = sampleDeck(); decks.push(s); await DB.saveDeck(s); set.sel = { ukazka: "all" }; set.open = { ukazka: true }; set.mode = "uc"; saveSet(); }
    index();
    Object.keys(set.sel).forEach(function (id) { if (!byDeck[id]) delete set.sel[id]; else normSel(byDeck[id]); });
    makeSched(); applyLook(); side(); restart();
    if (!wide()) rail.scrollLeft = sideEl.offsetWidth;
    document.documentElement.classList.add("ready");
    /* nainštalovaná appka: otvorenie súboru .flows/.apkg/.txt cez „Otvoriť v programe“ */
    if ("launchQueue" in window) window.launchQueue.setConsumer(function (p) {
      if (p.files && p.files.length) Promise.all(p.files.map(function (h) { return h.getFile(); })).then(importFiles);
    });
  }
  boot();

  /* pre skúšky a konzolu */
  window.FLOWS = {
    importFile: function (f) { return IO.read(f).then(function (p) { p.file = f.name; return p; }); },
    commit: function (p, o) { return commitPlan(p, Object.assign({ names: p.decks.map(function (d) { return d.name; }), mode: p.decks.map(function () { return "new"; }), into: "", withProg: true }, o || {})); },
    state: function () { return { decks: decks, prog: prog, set: set, days: days, items: items, cur: cur, S: S }; },
    importFiles: importFiles, exportDlg: exportDlg, flush: flush, mark: mark, reveal: reveal, restart: restart, goTo: goTo, selCards: selCards
  };
})();
