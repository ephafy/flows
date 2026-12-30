/* ══════════════════════════════════════════════════════════════════════════
   flows-io.js — import a export balíkov Flows (bez knižníc; zstd sa načíta len pri novom formáte Anki)

   IMPORT  (FLOWS_IO.read(file) → plán, ktorý appka ukáže na kontrolu a potom uloží)
     .flows            vlastný formát (zip: flows.json + media/<balík>/<súbor>), voliteľne s postupom
     .apkg / .colpkg   Anki (starý collection.anki2/.anki21 aj nový .anki21b so zstd), šablóny, cloze, obrázky, zvuk,
                       podbalíky → kapitoly, voliteľne aj postup opakovania (interval, ľahkosť, FSRS s/d, pozastavené)
     .txt .csv .tsv    tabuľka (oddeľovač sa zistí sám; hlavičky exportu Anki #separator, #html, #deck column, #tags column),
     .md               „otázka::odpoveď“, „otázka\n?\nodpoveď“, Q:/A:, Otázka:/Odpoveď:, „pojem – význam“, bloky oddelené
                       prázdnym riadkom, testové otázky a)–h) so správnou (*, ✓, „Správne: b“) a vysvetlením; # nadpisy = kapitoly
     .xlsx             tabuľka (každý hárok = kapitola)
     .json / .js       Flows kníh (window.PF_KARTY z assets/karty/karty-data.js), otázky appky (otazky/*.json),
                       postup z knihy (export „pf-karty“ z Nastavení Flows), pole objektov {front, back} / {question, answer, options…}
     .zip              všetko vyššie naraz (+ obrázky v ňom)
     Quizlet           .txt s vlastným oddeľovačom kariet (###, ;;, ;…)

   TEST ABCD  keyIndex(balíky) → fillKeys(balík, ix): test bez kľúča ← rovnaká otázka inde; await abcify(balík, ix, convert,
              tick): navyše karty otázka → odpoveď na test (možnosti z rovnakej otázky inde, inak z ostatných odpovedí balíka)

   EXPORT  .flows (s postupom alebo bez, s médiami) · .txt pre Anki (tabulátor, #hlavičky – Súbor → Importovať v Anki)
           · .csv · .json vo formáte Flows kníh (window.PF_KARTY) · .html, ktoré po otvorení samo stiahne .flows (exportHtml)
   ══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  "use strict";
  var TD = new TextDecoder(), TE = new TextEncoder();
  var DAY = 86400000;

  /* ── drobnosti ─────────────────────────────────────────────────────── */
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  var ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  function plain(h) {
    return String(h == null ? "" : h).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "")
      .replace(/&(#x?[0-9a-f]+|\w+);/gi, function (m, e) {
        if (e[0] === "#") { var n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isFinite(n) ? String.fromCodePoint(n) : m; }
        return ENT[e.toLowerCase()] != null ? ENT[e.toLowerCase()] : m;
      }).replace(/\s+/g, " ").trim();
  }
  function hash(s, seed) {
    var h = 2166136261 ^ (seed || 0);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  /* stabilné id z obsahu: opätovný import toho istého súboru zachová postup kariet, ktoré sa nezmenili */
  function idOf(s) { return (hash(s) .toString(36) + hash(s, 0x9e3779b9).toString(36)).slice(0, 11); }
  function newId(p) { return (p || "d") + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); }
  function baseName(n) { return String(n || "").split(/[\\/]/).pop().replace(/\.[^.]+$/, ""); }
  function ext(n) { var m = /\.([^.\\/]+)$/.exec(String(n || "")); return m ? m[1].toLowerCase() : ""; }
  var MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
    bmp: "image/bmp", avif: "image/avif", mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4",
    aac: "audio/aac", opus: "audio/ogg", flac: "audio/flac", webm: "audio/webm", mp4: "video/mp4" };
  function isMedia(n) { return !!MIME[ext(n)]; }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = function () { rej(new Error("nepodarilo sa načítať " + src)); };
      document.head.appendChild(s);
    });
  }
  function bytesOf(file) { return file.arrayBuffer().then(function (b) { return new Uint8Array(b); }); }
  function textOf(u8) {
    if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder("utf-16le").decode(u8.subarray(2));
    if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder("utf-16be").decode(u8.subarray(2));
    var t = TD.decode(u8);
    /* súbor z Excelu v kódovaní Windows-1250 (slovenčina) – UTF-8 by dal náhradné znaky */
    if (t.indexOf("\ufffd") >= 0) { try { var w = new TextDecoder("windows-1250").decode(u8); if (w.indexOf("\ufffd") < 0) t = w; } catch (e) {} }
    return t.replace(/^\ufeff/, "");
  }

  /* ── ZIP ───────────────────────────────────────────────────────────── */
  function pipe(u8, stream) { return new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer().then(function (b) { return new Uint8Array(b); }); }
  function inflateRaw(u8) { return pipe(u8, new DecompressionStream("deflate-raw")); }
  function deflateRaw(u8) { return pipe(u8, new CompressionStream("deflate-raw")); }
  function gunzip(u8) { return pipe(u8, new DecompressionStream("gzip")); }
  function isZip(u8) { return u8[0] === 0x50 && u8[1] === 0x4b && (u8[2] === 3 || u8[2] === 5); }
  function isGz(u8) { return u8[0] === 0x1f && u8[1] === 0x8b; }
  function isZstd(u8) { return u8[0] === 0x28 && u8[1] === 0xb5 && u8[2] === 0x2f && u8[3] === 0xfd; }
  function u64(dv, o) { return dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296; }

  function unzip(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), e = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("poškodený ZIP");
    var count = dv.getUint16(e + 10, true), off = dv.getUint32(e + 16, true);
    if ((off === 0xffffffff || count === 0xffff) && e >= 20 && dv.getUint32(e - 20, true) === 0x07064b50) {
      var z = u64(dv, e - 12);
      count = u64(dv, z + 32); off = u64(dv, z + 48);
    }
    var out = {}, p = off;
    for (var k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      var nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
      var name = TD.decode(u8.subarray(p + 46, p + 46 + nl));
      for (var x = p + 46 + nl, xe = x + xl; x + 4 <= xe;) {   // zip64: skutočné veľkosti a posun v doplnku 0x0001
        var id = dv.getUint16(x, true), sz = dv.getUint16(x + 2, true), q = x + 4;
        if (id === 1) {
          if (usize === 0xffffffff) { usize = u64(dv, q); q += 8; }
          if (csize === 0xffffffff) { csize = u64(dv, q); q += 8; }
          if (lho === 0xffffffff) { lho = u64(dv, q); }
        }
        x += 4 + sz;
      }
      p += 46 + nl + xl + cl;
      if (/\/$/.test(name)) continue;
      out[name] = { name: name, size: usize, data: (function (method, csize, lho) {
        return function () {
          var s = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true), raw = u8.subarray(s, s + csize);
          if (method === 0) return Promise.resolve(raw.slice());
          if (method === 8) return inflateRaw(raw);
          return Promise.reject(new Error("ZIP: nepodporovaná kompresia " + method));
        };
      })(method, csize, lho) };
    }
    return out;
  }

  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { var c = 0xffffffff; for (var i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  /* files: [{ name, data: Uint8Array }] → Blob (deflate, kde to pomôže; už stlačené obrázky ostanú tak) */
  async function zip(files) {
    var parts = [], central = [], off = 0, d = new Date();
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (var i = 0; i < files.length; i++) {
      var f = files[i], name = TE.encode(f.name), raw = f.data, crc = crc32(raw), method = 0, body = raw;
      if (raw.length > 64 && !/\.(jpe?g|png|gif|webp|avif|mp3|ogg|m4a|aac|opus|mp4|zip|apkg|woff2?)$/i.test(f.name)) {
        var c = await deflateRaw(raw);
        if (c.length < raw.length) { method = 8; body = c; }
      }
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, body.length, true);
      h.setUint32(22, raw.length, true); h.setUint16(26, name.length, true);
      var cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
      cd.setUint16(10, method, true); cd.setUint16(12, time, true); cd.setUint16(14, date, true); cd.setUint32(16, crc, true);
      cd.setUint32(20, body.length, true); cd.setUint32(24, raw.length, true); cd.setUint16(28, name.length, true); cd.setUint32(42, off, true);
      parts.push(new Uint8Array(h.buffer), name, body);
      central.push(new Uint8Array(cd.buffer), name);
      off += 30 + name.length + body.length;
    }
    var cdSize = central.reduce(function (s, x) { return s + x.length; }, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(central, [new Uint8Array(e.buffer)]), { type: "application/zip" });
  }

  /* ── SQLite (len čítanie, pre balíky Anki) ─────────────────────────── */
  function sqlite(u8) {
    if (TD.decode(u8.subarray(0, 15)) !== "SQLite format 3") throw new Error("nie je to databáza SQLite");
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var ps = dv.getUint16(16); if (ps === 1) ps = 65536;
    var usable = ps - u8[20], encN = dv.getUint32(56);
    var dec = encN === 2 ? new TextDecoder("utf-16le") : encN === 3 ? new TextDecoder("utf-16be") : TD;
    function varint(a, p) {
      var v = 0;
      for (var i = 0; i < 8; i++) { var b = a[p + i]; v = v * 128 + (b & 0x7f); if (!(b & 0x80)) return [v, p + i + 1]; }
      return [v * 256 + a[p + 8], p + 9];
    }
    function payload(p, P, index) {
      var X = index ? Math.floor((usable - 12) * 64 / 255) - 23 : usable - 35;
      if (P <= X) return u8.subarray(p, p + P);
      var M = Math.floor((usable - 12) * 32 / 255) - 23, K = M + ((P - M) % (usable - 4)), local = K <= X ? K : M;
      var out = new Uint8Array(P), at = local, next = dv.getUint32(p + local);
      out.set(u8.subarray(p, p + local));
      while (at < P && next) {
        var b = (next - 1) * ps, n = Math.min(usable - 4, P - at);
        out.set(u8.subarray(b + 4, b + 4 + n), at); at += n; next = dv.getUint32(b);
      }
      return out;
    }
    var SZ = [0, 1, 2, 3, 4, 6, 8];
    function record(a) {
      var d = new DataView(a.buffer, a.byteOffset, a.byteLength), r = varint(a, 0), hl = r[0], p = r[1], types = [];
      while (p < hl) { r = varint(a, p); types.push(r[0]); p = r[1]; }
      var q = hl, vals = [];
      types.forEach(function (t) {
        if (t === 0) vals.push(null);
        else if (t >= 1 && t <= 6) {
          var n = SZ[t], v;
          if (n === 8) v = d.getInt32(q) * 4294967296 + d.getUint32(q + 4);
          else { v = 0; for (var i = 0; i < n; i++) v = v * 256 + a[q + i]; if (a[q] & 0x80) v -= Math.pow(2, 8 * n); }
          vals.push(v); q += n;
        } else if (t === 7) { vals.push(d.getFloat64(q)); q += 8; }
        else if (t === 8 || t === 9) vals.push(t - 8);
        else if (t >= 12) {
          var len = Math.floor((t - 12) / 2), s = a.subarray(q, q + len);
          vals.push(t % 2 ? dec.decode(s) : s.slice()); q += len;
        } else vals.push(null);
      });
      return vals;
    }
    function walk(pg, cb, depth) {
      if ((depth || 0) > 40) throw new Error("SQLite: príliš hlboký strom");
      var off = (pg - 1) * ps, h = off + (pg === 1 ? 100 : 0), type = u8[h], n = dv.getUint16(h + 3);
      var interior = type === 2 || type === 5, cp = h + (interior ? 12 : 8);
      for (var i = 0; i < n; i++) {
        var c = off + dv.getUint16(cp + 2 * i), r;
        if (type === 13) { r = varint(u8, c); var P = r[0]; r = varint(u8, r[1]); cb(r[0], record(payload(r[1], P, false))); }
        else if (type === 5) walk(dv.getUint32(c), cb, (depth || 0) + 1);
        else if (type === 10) { r = varint(u8, c); cb(null, record(payload(r[1], r[0], true))); }
        else if (type === 2) { walk(dv.getUint32(c), cb, (depth || 0) + 1); r = varint(u8, c + 4); cb(null, record(payload(r[1], r[0], true))); }
      }
      if (interior) walk(dv.getUint32(h + 8), cb, (depth || 0) + 1);
    }
    var master = [];
    walk(1, function (rowid, v) { master.push({ type: v[0], name: v[1], root: v[3], sql: v[4] || "" }); });
    function cols(sql) {
      var body = sql.slice(sql.indexOf("(") + 1, sql.lastIndexOf(")")), parts = [], depth = 0, cur = "", qch = "";
      for (var i = 0; i < body.length; i++) {
        var ch = body[i];
        if (qch) { if (ch === qch) qch = ""; cur += ch; continue; }
        if (ch === "'" || ch === '"' || ch === "`" || ch === "[") { qch = ch === "[" ? "]" : ch; cur += ch; continue; }
        if (ch === "(") depth++; else if (ch === ")") depth--;
        if (ch === "," && !depth) { parts.push(cur.trim()); cur = ""; } else cur += ch;
      }
      if (cur.trim()) parts.push(cur.trim());
      var list = [], pk = [], noRowid = /without\s+rowid\s*$/i.test(sql.trim());
      parts.forEach(function (p) {
        var m = /^primary\s+key\s*\(([^)]*)\)/i.exec(p);
        if (m) { pk = m[1].split(",").map(function (x) { return x.trim().replace(/^["`[]|["`\]]$/g, "").split(/\s+/)[0]; }); return; }
        if (/^(unique|check|foreign|constraint)\b/i.test(p)) return;
        var name = /^("[^"]+"|`[^`]+`|\[[^\]]+\]|\S+)/.exec(p)[1].replace(/^["`[]|["`\]]$/g, "");
        var ipk = /^\S+\s+integer\b/i.test(p) && /primary\s+key/i.test(p);
        if (/primary\s+key/i.test(p)) pk = [name];
        list.push({ name: name, ipk: ipk && !noRowid });
      });
      if (noRowid && pk.length) {   // tabuľka bez rowid: v zázname sú najprv stĺpce kľúča
        var first = pk.map(function (k) { return list.filter(function (c) { return c.name === k; })[0]; }).filter(Boolean);
        list = first.concat(list.filter(function (c) { return first.indexOf(c) < 0; }));
      }
      return list;
    }
    function table(name) {
      var m = master.filter(function (x) { return x.type === "table" && String(x.name).toLowerCase() === name; })[0];
      if (!m) return null;
      var cs = cols(m.sql), rows = [];
      walk(m.root, function (rowid, v) {
        var o = {};
        cs.forEach(function (c, i) { o[c.name] = c.ipk && v[i] == null ? rowid : v[i] === undefined ? null : v[i]; });
        rows.push(o);
      });
      return rows;
    }
    return { table: table, tables: master.filter(function (x) { return x.type === "table"; }).map(function (x) { return x.name; }) };
  }

  /* ── protobuf (konfigurácia nového formátu Anki) ──────────────────── */
  function pb(u8) {
    var out = {}, p = 0;
    function vi() { var v = 0, m = 1, b; do { b = u8[p++]; v += (b & 0x7f) * m; m *= 128; } while (b & 0x80 && p < u8.length); return v; }
    while (p < u8.length) {
      var key = vi(), f = Math.floor(key / 8), wt = key & 7, v;
      if (wt === 0) v = vi(); else if (wt === 1) { v = null; p += 8; } else if (wt === 2) { var n = vi(); v = u8.subarray(p, p + n); p += n; }
      else if (wt === 5) { v = null; p += 4; } else break;
      (out[f] || (out[f] = [])).push(v);
    }
    return out;
  }
  function pbStr(v) { return v && v[0] && v[0].length != null ? TD.decode(v[0]) : ""; }
  async function unzstd(u8) {
    if (!root.fzstd) await loadScript("assets/js/vendor/fzstd.js");
    return root.fzstd.decompress(u8);
  }

  /* ── očistenie HTML z cudzích súborov (bez skriptov, udalostí a javascript: odkazov) ── */
  var DROP = /^(script|style|iframe|object|embed|link|meta|base|form|input|button|select|textarea|frame|frameset|noscript|template|svg|math|canvas|title|head)$/i;
  var KEEP = /^(b|i|u|s|em|strong|sup|sub|br|p|div|span|ul|ol|li|img|audio|source|table|thead|tbody|tfoot|tr|td|th|caption|colgroup|col|hr|h[1-6]|mark|code|pre|kbd|blockquote|font|small|big|a|ruby|rt|rp|details|summary|figure|figcaption|dl|dt|dd|center|strike|del|ins|abbr|cite|q|var|wbr)$/i;
  var ATTR = /^(class|style|alt|title|colspan|rowspan|color|face|size|width|height|dir|lang|align|valign|start|type|open)$/i;
  function cleanStyle(s) { return String(s).replace(/(expression|javascript:|behavior|-moz-binding|url\s*\()[^;]*;?/gi, "").replace(/(^|;)\s*position\s*:[^;]*/gi, "$1"); }
  function cleanNode(node) {
    Array.prototype.slice.call(node.childNodes).forEach(function (ch) {
      if (ch.nodeType === 8) { ch.remove(); return; }
      if (ch.nodeType !== 1) return;
      var tag = ch.tagName.toLowerCase();
      if (DROP.test(tag)) { ch.remove(); return; }
      cleanNode(ch);
      if (!KEEP.test(tag)) { while (ch.firstChild) node.insertBefore(ch.firstChild, ch); ch.remove(); return; }
      Array.prototype.slice.call(ch.attributes).forEach(function (a) {
        var n = a.name.toLowerCase(), v = a.value;
        if (n === "src" && /^(img|audio|source)$/.test(tag) && !/^\s*(javascript|vbscript):/i.test(v) && (!/^\s*data:/i.test(v) || /^\s*data:(image|audio)\//i.test(v))) return;
        if (n === "href" && tag === "a" && /^\s*(https?:|mailto:)/i.test(v)) return;
        if (n === "style") { ch.setAttribute("style", cleanStyle(v)); return; }
        if (n === "controls" && tag === "audio") return;
        if (ATTR.test(n)) return;
        ch.removeAttribute(a.name);
      });
      if (tag === "a") { ch.setAttribute("target", "_blank"); ch.setAttribute("rel", "noopener noreferrer"); }
    });
  }
  var parser = null;
  function sanitize(html) {
    html = String(html == null ? "" : html);
    if (!/[<]/.test(html)) return html;
    parser = parser || new DOMParser();
    var doc = parser.parseFromString("<!doctype html><body>" + html, "text/html");
    cleanNode(doc.body);
    return doc.body.innerHTML.trim();
  }
  /* text bez HTML → HTML (riadky ako <br>) */
  function textHtml(s) { return esc(String(s == null ? "" : s).trim()).replace(/\r?\n/g, "<br>"); }
  function soundTags(h) { return String(h).replace(/\[sound:([^\]]+)\]/g, function (m, f) { return '<audio controls preload="none" src="' + esc(f) + '"></audio>'; }); }

  /* ── karty ─────────────────────────────────────────────────────────── */
  var CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([^}]*?))?\}\}/g;
  function hasCloze(s) { CLOZE.lastIndex = 0; return CLOZE.test(String(s)); }
  function cloze(text, n, reveal) {
    return String(text).replace(CLOZE, function (m, k, body, hint) {
      if (+k !== n) return body;
      return reveal ? '<span class="cloze">' + body + "</span>" : '<span class="cloze">[' + (hint ? hint : "…") + "]</span>";
    });
  }
  function clozeNums(text) { var s = {}; String(text).replace(CLOZE, function (m, k) { s[k] = 1; return m; }); return Object.keys(s).map(Number).sort(function (a, b) { return a - b; }); }
  /* kind: krátka predná strana = pojem (veľké písmo, ako v knihách „p“), inak otázka („q“) */
  function kindOf(f) { var t = plain(String(f).replace(/<details[\s\S]*?<\/details>/gi, "")); return t.length <= 42 && !/\?\s*$/.test(t) ? "p" : "q"; }

  /* rows: [{ f, a, m, path: [kapitoly], tg, mcq: { o, k, ks, w }, id }] → { ch, c } (f, a sú už HTML) */
  function buildCards(rows) {
    var ch = [], idx = {}, cards = [], used = {};
    function chapter(path) {
      if (!path || !path.length) return -1;
      var key = "", parent = -1;
      path.forEach(function (raw) {
        var t = String(raw).trim(); if (!t) return;
        key += "\u0001" + t;
        if (idx[key] == null) {
          var m = /^(\d+(?:\.\d+)*)[.)]?\s+(.+)$/.exec(t);
          idx[key] = ch.length;
          ch.push({ n: m ? m[1] : "", t: m ? m[2] : t, s: "k" + ch.length, u: parent });
        }
        parent = idx[key];
      });
      return parent;
    }
    function uniq(id) { var x = id, n = 2; while (used[x]) x = id + "-" + n++; used[x] = 1; return x; }
    rows.forEach(function (r) {
      var c = chapter(r.path), tg = r.tg && r.tg.length ? r.tg : undefined;
      if (!r.mcq && !hasCloze(r.f)) r.mcq = toMcq(r.f, r.a);
      /* test aj bez kľúča (k = -1): správna sa doplní z iného balíka (fillKeys) alebo sa označí pri učení */
      if (r.mcq && r.mcq.o && r.mcq.o.length >= 2) {
        var q = r.mcq, all = (q.ks && q.ks.length ? q.ks : q.k >= 0 ? [q.k] : []), ks = all.length > 1 ? all : undefined, k = all.length ? all[0] : -1;
        var fx = q.o.map(function (x, i) { return /^(všetk|ani jed|žiadn|neplatí ani|platí všetko|all of|none of|both)/i.test(plain(x)) ? i : -1; }).filter(function (i) { return i >= 0; });
        var card = { i: uniq(r.id || "q" + idOf(plain(r.f) + "\u0001" + q.o.map(plain).join("\u0001"))), k: "i", it: "abc", c: c, f: q.q || r.f,
          d: { o: q.o, k: k, w: q.w || "", fx: fx }, a: all.map(function (j) { return q.o[j]; }).join("<br>"), m: q.w ? "<p>" + q.w + "</p>" : undefined, tg: tg };
        if (ks) card.d.ks = ks;
        cards.push(card);
        return;
      }
      if (hasCloze(r.f)) {
        clozeNums(r.f).forEach(function (n) {
          cards.push({ i: uniq((r.id || "z" + idOf(plain(r.f))) + "-c" + n), k: "z", cz: 1, c: c, f: cloze(r.f, n, false),
            a: cloze(r.f, n, true) + (r.a ? '<div class="kt-x">' + r.a + "</div>" : ""), m: r.m || undefined, tg: tg });
        });
        return;
      }
      if (!plain(r.f) && !/<img|<audio/i.test(r.f)) return;
      cards.push({ i: uniq(r.id || "t" + idOf(plain(r.f) + "\u0001" + plain(r.a))), k: kindOf(r.f), c: c, f: r.f, a: r.a || "", m: r.m || undefined, tg: tg });
      if (r.rev) cards.push({ i: uniq((r.id || "t" + idOf(plain(r.f) + "\u0001" + plain(r.a))) + "-r"), k: kindOf(r.a), c: c, f: r.a, a: r.f, tg: tg });
    });
    return { ch: ch, c: cards };
  }
  /* testová otázka schovaná v obyčajnej karte (častý tvar balíkov Anki aj tabuliek):
     predná = otázka + riadky „A) …“, „B) …“; zadná = správna („✅ D) …“, „Správne: B“, „B) text možnosti“) a vysvetlenie,
     alebo každá možnosť zvlášť so značkou „✓ a) …“ / „✗ b) …“ a vlastným vysvetlením pod ňou (tie sa zložia do
     „Ostatné možnosti“). Prázdna zadná strana = test bez kľúča (k = -1). */
  function htmlLines(h) {
    return String(h || "").replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n").split("\n").map(plain).filter(Boolean);
  }
  var MOPT = /^[^\p{L}\d(]{0,4}\(?([A-Ha-h])\s*[).:]\s*(.+)$/u;
  var LETL = /^[^\p{L}\d(]{0,4}\(?([A-Ha-h])\s*[).:](?:\s+|(?=[^\s.])|$)(.*)$/u;
  var OKM = /[✓✔✅☑]|\((správn[ae]|spravne|correct|ok)\)/i, BADM = /[✗✘❌☒]/;
  var KEYW = /^[^\p{L}\d(]{0,4}(?:správn\S*|spravn\S*|odpove\S*|answer|correct|kľúč|kluc)\s*(?:je|is)?\s*[:\-–=]?\s*\(?([A-Ha-h](?:\s*[,;&]\s*[A-Ha-h])*)\s*\)?\s*[).:]?(?:\s|$)/iu;
  /* prvok s triedou ok/correct (vykreslené „Riešenie“) → značka ✓, aby ju našiel textový rozbor */
  function markOk(h) { return String(h || "").replace(/(<[a-z][^>]*\bclass\s*=\s*["'][^"']*\b(ok|correct|right|good|spravne)\b[^"']*["'][^>]*>)/gi, "$1✓ "); }
  function unmark(s) { return String(s).replace(/\s*[✓✔✅☑✗✘❌☒]\s*/g, " ").replace(/\((správn[ae]|spravne|correct|ok)\)/gi, "").trim(); }
  function sameOpt(x, y) {
    var a = optKey(x), b = optKey(y);
    if (!a || !b) return false;
    return a === b || (Math.min(a.length, b.length) >= 14 && (a.indexOf(b.slice(0, 40)) === 0 || b.indexOf(a.slice(0, 40)) === 0));
  }
  function splitOpts(L) {
    var q = [], o = [];
    for (var i = 0; i < L.length; i++) {
      var m = MOPT.exec(L[i]);
      if (m && m[1].toLowerCase().charCodeAt(0) - 97 === o.length) o.push(m[2].trim());
      else if (o.length) o[o.length - 1] += " " + L[i];
      else q.push(L[i]);
    }
    return { q: q, o: o };
  }
  /* zadná strana → { ks, w } podľa možností o (text bez HTML); skip = riadky, ktoré sa len opakujú z prednej strany */
  function keyFrom(a, o, skip) {
    var B = htmlLines(markOk(a)), marked = B.some(function (ln) { return OKM.test(ln) || BADM.test(ln); });
    var ks = [], rest = [], per = {}, cur = -1, legacy = !marked;
    skip = skip || {};
    B.forEach(function (ln) {
      var k = KEYW.exec(ln);
      if (k && !ks.length) { ks = letters(k[1]); cur = -1; return; }
      var m = LETL.exec(ln), idx = m ? m[1].toLowerCase().charCodeAt(0) - 97 : -1, txt = m ? unmark(m[2]) : "";
      if (m && idx < o.length && (!txt || sameOpt(txt, o[idx]) || (marked && txt.length < 3))) {
        if (marked) { if (OKM.test(ln) && ks.indexOf(idx) < 0) ks.push(idx); cur = idx; }
        else if (legacy && !ks.length) { ks = [idx]; cur = -1; }
        return;
      }
      var hit = -1, u = unmark(ln.replace(/^[^\p{L}\d]+/u, ""));
      o.forEach(function (x, i) { if (hit < 0 && sameOpt(u, x)) hit = i; });
      if (hit >= 0) {
        if (marked ? OKM.test(ln) : !ks.length) { if (ks.indexOf(hit) < 0) ks.push(hit); }
        if (marked) cur = hit;
        return;
      }
      if (skip[optKey(ln)]) return;
      var t = ln.replace(/^[💡ℹ️📌👉\s]+/u, "");
      if (cur >= 0) (per[cur] || (per[cur] = [])).push(t); else rest.push(t);
    });
    ks = ks.filter(function (k, i, s) { return k >= 0 && k < o.length && s.indexOf(k) === i; });
    /* vysvetlenia pri jednotlivých možnostiach: najprv pri správnej, potom „Ostatné možnosti“ */
    var w = rest.map(textHtml), other = [];
    ks.forEach(function (k) { if (per[k]) w = w.concat(per[k].map(textHtml)); });
    o.forEach(function (x, i) { if (ks.indexOf(i) < 0 && per[i]) other.push("• <i>" + textHtml(x) + "</i> – " + per[i].map(textHtml).join(" ")); });
    if (other.length) w.push((w.length ? "<br>" : "") + "<b>Ostatné možnosti:</b>", other.join("<br>"));
    return { ks: ks, w: w.join("<br>") };
  }
  function toMcq(f, a) {
    if (!/[A-Ha-h]\s*[).:]/.test(plain(f))) return null;
    var L = htmlLines(f), s = splitOpts(L), q = s.q, o = s.o;
    if (o.length < 2 || !q.length) return null;
    var skip = {}; L.forEach(function (x) { skip[optKey(x)] = 1; });
    var r = keyFrom(a, o, skip);
    /* bez kľúča: len ak zadná strana nič nehovorí (inak ostane obyčajná karta s odpoveďou) */
    if (!r.ks.length && (plain(a) || /<img|<audio/i.test(a || ""))) return null;
    return { o: o.map(textHtml), k: r.ks.length ? r.ks[0] : -1, ks: r.ks, w: r.w,
      q: textHtml(q.join("\n").replace(/^[^\p{L}\d]+/u, "").replace(QNUM, "")) };
  }
  /* Anki s poľami testu (Otázka / Možnosti alebo A, B, C… / Riešenie alebo Správna / Vysvetlenie): rovno z polí,
     bez šablóny (tá často pridá tému, číslo a pod.) */
  var FQ = /^(otázka|otazka|question|q|front|predná strana|zadanie|text)$/i, FO = /^(možnosti|moznosti|options|choices|answers|odpovede|ponuky)$/i;
  var FO1 = /^(?:možnosť|moznost|option|choice|answer|odpoveď|odpoved|opt)?\s*\(?([a-h]|[1-8])\)?$/i;
  var FK = /^(správn\w*|spravn\w*|riešenie|riesenie|correct\w*|answer key|key|kľúč|kluc|solution|right)/i, FW = /^(vysvetl\w*|explanation|zdôvod\w*|zdovod\w*|why|back extra|extra|pozn\w*|komentár|komentar|notes?)$/i;
  function mcqFromFields(names, F) {
    var qn = names.filter(function (n) { return FQ.test(n.trim()); })[0], on = names.filter(function (n) { return FO.test(n.trim()); })[0];
    var one = names.filter(function (n) { return FO1.test(n.trim()) && plain(F[n]); });
    var kn = names.filter(function (n) { return FK.test(n.trim()); })[0], wn = names.filter(function (n) { return FW.test(n.trim()); })[0];
    if (!qn || !plain(F[qn]) || (!on && one.length < 2)) return null;
    var o;
    if (on) {
      var L = htmlLines(F[on]), s = splitOpts(L);
      o = s.o.length >= 2 ? s.o : L.length >= 2 && L.length <= 8 ? L : [];
    } else o = one.map(function (n) { return plain(F[n]); });
    o = o.map(function (x) { return unmark(x); });
    if (o.length < 2) return null;
    var ks = [], kv = kn ? F[kn] : "", kp = plain(kv);
    if (kp && /^\(?[A-Ha-h](\s*[,;&\s]\s*[A-Ha-h])*\)?\.?$/.test(kp)) ks = letters(kp);
    else if (kp && /^\d(\s*[,;\s]\s*\d)*$/.test(kp)) ks = kp.split(/[,;\s]+/).map(function (x) { return +x - 1; });
    else if (kp) ks = keyFrom(kv, o).ks;
    ks = ks.filter(function (k, i, a) { return k >= 0 && k < o.length && a.indexOf(k) === i; });
    return { q: sanitize(F[qn]).replace(/^(\s|<br\s*\/?>)+/i, ""), o: o.map(textHtml), k: ks.length ? ks[0] : -1, ks: ks, w: wn ? sanitize(F[wn]) : "" };
  }
  function deckOf(name, built, extra) {
    var d = { id: newId("d"), name: name || "Balík", ch: built.ch, c: built.c };
    for (var k in extra || {}) d[k] = extra[k];
    return d;
  }

  /* ── test ABCD: kľúč z iných balíkov, otázka–odpoveď → test ─────────── */
  function fold(s) { return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  /* poznámka za odpoveďou zo zdroja („K+ ⚠ sporné“) – nie je súčasť odpovede */
  var NOTE = /\s*⚠️?\s*(.*)$/;
  /* kľúče na porovnanie: bez diakritiky, medzier a interpunkcie („kompenzačno- adaptačné“ = „kompenzačno-adaptačné“) */
  function optKey(h) { return fold(unmark(plain(h).replace(NOTE, ""))).replace(/[^\p{L}\d%+]+/gu, ""); }
  /* otázka bez poznámok v zátvorkách („psychogénna (v zadaní preklep …) bolesť“) */
  function qKey(h) { return fold(plain(h).replace(/^[^\p{L}\d]+/u, "").replace(QNUM, "").replace(/\([^)]*\)/g, "")).replace(/[^\p{L}\d%+]+/gu, ""); }
  function optLoose(h) { return fold(unmark(plain(h).replace(NOTE, "")).replace(/\([^)]*\)/g, "")).replace(/[^\p{L}\d%+]+/gu, ""); }
  var ALLOPT = /^(vsetk|oboma|obidv|obe\s)|pod a aj|a aj (pod )?b\b/;
  /* index možnosti v opts, ktorá znamená to isté ako odpoveď ans: presne → bez zátvoriek → jednoznačný začiatok →
     „všetky uvedené“ = „oboma … pod a aj b“; -1 = nič isté */
  function findOpt(opts, ans) {
    var k = optKey(ans), i = opts.map(optKey).indexOf(k);
    if (k && i >= 0) return i;
    var l = optLoose(ans), loose = opts.map(optLoose);
    if (l.length >= 2) { i = loose.indexOf(l); if (i >= 0 && loose.lastIndexOf(l) === i) return i; }
    var pre = loose.map(function (x, j) { return l.length >= 6 && x.length >= 6 && (x.indexOf(l) === 0 || l.indexOf(x) === 0) ? j : -1; }).filter(function (j) { return j >= 0; });
    if (pre.length === 1) return pre[0];
    if (ALLOPT.test(fold(plain(ans)))) {
      var al = opts.map(function (o, j) { return ALLOPT.test(fold(plain(o))) ? j : -1; }).filter(function (j) { return j >= 0; });
      if (al.length === 1) return al[0];
    }
    return -1;
  }
  /* d.mc = test s ľubovoľným počtom správnych (0 až všetky): kľúč je vždy d.ks, aj prázdny („žiadna nie je správna“) */
  function hasKey(c) { return !!(c.d && (c.d.mc || (c.d.ks && c.d.ks.length) || c.d.k >= 0)); }
  function keysOf(c) { return c.d.mc ? (c.d.ks || []).slice() : c.d.ks && c.d.ks.length ? c.d.ks : c.d.k >= 0 ? [c.d.k] : []; }
  /* všetky testy (aj bez kľúča) podľa znenia otázky; živé odkazy, takže neskôr doplnený kľúč už index pozná */
  function keyIndex(decks) {
    var ix = {};
    (decks || []).forEach(function (d) {
      (d.c || []).forEach(function (c) { if ((c.it === "abc" && c.d && c.d.o) || abcAble(c)) { var k = qKey(c.f); if (k) (ix[k] || (ix[k] = [])).push(c); } });
    });
    return ix;
  }
  /* test bez kľúča ← rovnaká otázka inde: najprv s rovnakými možnosťami (poradie môže byť iné), potom aspoň so
     správnou odpoveďou medzi mojimi možnosťami (napr. Quizlet „otázka → správna“); vráti počet doplnených */
  function fillKeys(deck, ix) {
    var n = 0;
    deck.c.forEach(function (c) {
      if (c.it !== "abc" || !c.d || !c.d.o || hasKey(c)) return;
      var mine = c.d.o.map(optKey);
      var src = (ix[qKey(c.f)] || []).filter(function (s) { return s !== c && (s.it === "abc" ? hasKey(s) : abcAble(s)); });
      var same = function (s) { if (s.it !== "abc") return false; var t = s.d.o.map(optKey); return t.length === mine.length && mine.every(function (x) { return t.indexOf(x) >= 0; }); };
      var rank = function (s) { return same(s) ? 0 : s.it !== "abc" ? 1 : s.d.gen ? 3 : 2; };
      src.sort(function (a, b) { return rank(a) - rank(b); });
      src.some(function (s) {
        /* správne odpovede zdroja (test: označené možnosti, karta otázka–odpoveď: jej odpoveď) → moje možnosti */
        var good = s.it === "abc" ? keysOf(s).map(function (k) { return s.d.o[k]; }) : [s.a];
        var ks = good.map(function (x) { return findOpt(c.d.o, x); });
        var mc = s.it === "abc" && s.d.mc;   // test 0–všetky správne: len z tej istej otázky s rovnakými možnosťami
        if (mc ? !same(s) || ks.some(function (k) { return k < 0; }) : !ks.length || ks.some(function (k) { return k < 0; })) return false;
        var note = s.it === "abc" ? "" : (NOTE.exec(plain(s.a)) || [])[1];
        c.d.k = ks.length ? ks[0] : -1;
        if (mc) { c.d.mc = 1; c.d.ks = ks; } else if (ks.length > 1) c.d.ks = ks; else delete c.d.ks;
        if (!plain(c.d.w) && s.it === "abc" && s.d.w && (same(s) || !s.d.gen)) c.d.w = s.d.w;
        if (!plain(c.d.w) && s.it !== "abc" && plain(s.m)) c.d.w = s.m;
        if (note && String(c.d.w || "").indexOf("⚠") < 0) c.d.w = "⚠ " + textHtml(note) + (c.d.w ? "<br><br>" + c.d.w : "");
        c.a = ks.map(function (k) { return c.d.o[k]; }).join("<br>");
        if (!c.m && c.d.w) c.m = "<p>" + c.d.w + "</p>";
        n++;
        return true;
      });
    });
    return n;
  }

  /* nesprávne možnosti pre kartu otázka → odpoveď:
     1. tá istá otázka už je ako test (iný balík / iný súbor v tom istom importe) → jej možnosti a vysvetlenie
     2. inak z odpovedí iných kariet balíka: rovnaký druh (číslo, %, jednotky, áno/nie), podobná dĺžka, príbuzná téma
        otázky (spoločné slová), tá istá kapitola; plus opak správnej odpovede (zvyšuje ↔ znižuje, hyper ↔ hypo…) */
  var STOP = /^(ktor|alebo|ktore|ktory|ktora|preto|tento|tieto|tymto|ktorom|vsetk|nasled|moze|mozu|byva|byvaj|spoje|charak|hlavn|najm|uvede|platí|plati|patri|nepat|tzv|teda|vtedy|potom|okrem|podla|ziadn|jedin|dochad)/;
  function stems(h) {
    var out = {};
    fold(plain(h)).split(/[^\p{L}\d]+/u).forEach(function (w) { if (w.length >= 4 && !STOP.test(w)) out[w.slice(0, 5)] = 1; else if (/\d/.test(w)) out[w] = 1; });
    return out;
  }
  function jac(a, b) {
    var n = 0, u = 0, k;
    for (k in a) { u++; if (b[k]) n++; }
    for (k in b) if (!a[k]) u++;
    return u ? n / u : 0;
  }
  var YESNO = [["áno", "nie"], ["správne", "nesprávne"], ["pravda", "nepravda"], ["platí", "neplatí"], ["yes", "no"], ["true", "false"]];
  /* protiklady (kmene, ktoré sa dajú vymeniť bez zmeny koncovky) */
  var FLIP = [["zvyšuj", "znižuj"], ["zvýšen", "znížen"], ["zvýši", "zníži"], ["zvyšov", "znižov"], ["vzostup", "pokles"], ["stúpa", "klesá"],
    ["hyper", "hypo"], ["vyšš", "nižš"], ["väčš", "menš"], ["silnejš", "slabš"], ["zúžen", "rozšíren"], ["konstrikci", "dilatáci"],
    ["konstrikčn", "dilatačn"], ["acidóz", "alkalóz"], ["pozitív", "negatív"], ["aktiváci", "inhibíci"], ["vždy", "nikdy"],
    ["intracelulár", "extracelulár"], ["tachykard", "bradykard"], ["pravostrann", "ľavostrann"], ["proximál", "distál"], ["akútn", "chronick"]];
  var TRIAD = [["zvyšuje sa", "znižuje sa", "nemení sa"], ["zvyšuje", "znižuje", "nemení"], ["zvýšená", "znížená", "nezmenená"],
    ["zvýšený", "znížený", "nezmenený"], ["zvýšené", "znížené", "nezmenené"], ["zvýši sa", "zníži sa", "nezmení sa"], ["stúpa", "klesá", "nemení sa"]];
  function flipText(t) {
    var s = String(t), out = null;
    FLIP.some(function (p) {
      for (var j = 0; j < 2; j++) {
        var re = new RegExp(p[j], "i"), m = re.exec(s);
        if (m && !new RegExp(p[1 - j], "i").test(s)) {
          var r = p[1 - j], w = m[0];
          out = s.slice(0, m.index) + (w[0] !== w[0].toLowerCase() ? r[0].toUpperCase() + r.slice(1) : r) + s.slice(m.index + w.length);
          return true;
        }
      }
      return false;
    });
    var up = s[0] !== s[0].toLowerCase(), cap = function (x) { return up ? x[0].toUpperCase() + x.slice(1) : x; };
    var V = "má|majú|môže|môžu|dochádza|vzniká|vznikajú|platí|ovplyvňuje|spôsobuje|vedie|patrí";
    if (!out && /^(je|sú)(\s|$)/i.test(s)) out = cap("nie " + s[0].toLowerCase() + s.slice(1));
    else if (!out && /^nie (je|sú)(\s|$)/i.test(s)) out = cap(s.slice(4));
    else if (!out && new RegExp("^(" + V + ")(\\s|$)", "i").test(s)) out = cap("ne" + s[0].toLowerCase() + s.slice(1));
    else if (!out && new RegExp("^ne(" + V + ")(\\s|$)", "i").test(s)) out = cap(s.slice(2));
    return out;
  }
  function triad(t) {
    var f = fold(t).trim(), out = [];
    TRIAD.forEach(function (g) { var i = g.map(fold).indexOf(f); if (i >= 0) g.forEach(function (x, j) { if (j !== i) out.push(t[0] !== t[0].toLowerCase() ? x[0].toUpperCase() + x.slice(1) : x); }); });
    return out;
  }
  var NUM = /^[~≈<>≤≥]?\s*\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(%|[\p{L}/·0-9]{0,12})$/u;
  function numVariants(t) {
    var m = /(\d+(?:[.,]\d+)?)/.exec(t); if (!m) return [];
    var x = parseFloat(m[1].replace(",", ".")), dec = (m[1].split(/[.,]/)[1] || "").length, comma = m[1].indexOf(",") >= 0;
    return [0.5, 2, 1.5, 0.25, 3].map(function (f) {
      var v = x * f; v = dec ? v.toFixed(dec) : String(Math.max(1, Math.round(v)));
      if (comma) v = v.replace(".", ",");
      return t.slice(0, m.index) + v + t.slice(m.index + m[1].length);
    }).filter(function (v) { return v !== t; });
  }
  function kindOfAns(t) {
    var f = fold(t).replace(/[.!]+$/, "").trim();
    if (YESNO.some(function (p) { return p.some(function (x) { return fold(x) === f; }); })) return "yn";
    if (NUM.test(t.trim())) return /%/.test(t) ? "pct" : "num";
    return t.split(/\s+/).length <= 3 ? "short" : "text";
  }
  function hash32(s) { return hash(String(s)); }
  /* vzhľad odpovede: koncovky prvého a posledného slova (slovenské pády), veľké písmeno, ión/vzorec, počet slov */
  var CHEM = /^([A-Z][a-z]?\d*)+(\d?[+\-−]|\s*\d?[+\-−])$|^(H2O|CO2|O2|N2|NH3|NH4\+|HCO3\S*|Glc|ATP|ADP|pH|K\+|Na\+|Ca2\+|Cl-|Mg2\+)\b/;
  function shape(t) {
    var w = fold(t).split(/[^\p{L}\d+\-]+/u).filter(Boolean), last = w[w.length - 1] || "", first = w[0] || "";
    return { e1: first.length > 3 ? first.slice(-2) : "", e2: last.length > 3 ? last.slice(-2) : "", up: t[0] !== t[0].toLowerCase(),
      chem: CHEM.test(t.trim()), n: Math.min(8, w.length) };
  }
  function seeded(arr, seed) {   // stále rovnaké poradie pre tú istú kartu (opätovný import → rovnaké možnosti)
    return arr.map(function (x, i) { return { x: x, h: hash32(seed + "\u0001" + i + "\u0001" + plain(x)) }; }).sort(function (a, b) { return a.h - b.h; }).map(function (y) { return y.x; });
  }
  /* karta otázka → odpoveď sa hodí na test, ak má krátku jednoznačnú odpoveď (nie zoznam, nie obrázok, nie doplňovačka) */
  function abcAble(c) {
    if (c.it || c.cz || c.zt || !c.a) return false;
    var a = plain(c.a).replace(NOTE, "");
    if (!a || a.length > 180 || /<img|<audio/i.test(c.a) || !plain(c.f)) return false;
    return htmlLines(c.a).length <= 2;
  }
  /* pustí prehliadač k slovu (kreslenie, ťuknutia); MessageChannel sa na rozdiel od setTimeout nebrzdí v karte na pozadí */
  function pause() { return new Promise(function (ok) { var ch = new MessageChannel(); ch.port1.onmessage = function () { ch.port1.close(); ok(); }; ch.port2.postMessage(0); }); }
  /* pre každé slovo (kmeň) zoznam položiek, ktoré ho majú → počet spoločných slov s kartou naraz pre celý balík */
  function postings(sets) {
    var by = new Map(), size = sets.map(function (s, i) { var ks = Object.keys(s); ks.forEach(function (k) { var l = by.get(k); if (l) l.push(i); else by.set(k, [i]); }); return ks.length; });
    var cnt = new Int32Array(sets.length);
    return { size: size, common: function (i) { cnt.fill(0); for (var k in sets[i]) { var l = by.get(k); for (var j = 0; j < l.length; j++) cnt[l[j]]++; } return cnt; } };
  }
  /* deck → { conv, matched, gen, filled, keyless, able } ; convert = prerobiť aj karty otázka → odpoveď
     Beží po kúskoch, aby okno nezamrzlo: tick(hotových, spolu) sa volá asi každých 40 ms; keď vráti false, práca sa
     zruší a výsledok je null (balík je vtedy prerobený len sčasti – volaj na kópii). */
  async function abcify(deck, ix, convert, tick) {
    var st = { conv: 0, matched: 0, gen: 0, filled: fillKeys(deck, ix), keyless: 0, able: 0 };
    var able = deck.c.filter(abcAble);
    st.able = able.length;
    if (convert && able.length) {
      var last = Date.now(), go = async function (done) {
        if (!tick || Date.now() - last < 40) return true;
        if (tick(done, able.length) === false) return false;
        await pause(); last = Date.now();
        return true;
      };
      var pool = [];
      for (var pi = 0; pi < able.length; pi++) {
        if (!await go(0)) return null;
        var pa = plain(able[pi].a).replace(NOTE, "").trim();
        pool.push({ c: able[pi], a: pa, k: optKey(pa), kind: kindOfAns(pa), qs: stems(able[pi].f), as: stems(pa), sh: shape(pa), w1: fold(pa).split(" ")[0] });
      }
      var PQ = postings(pool.map(function (x) { return x.qs; })), PA = postings(pool.map(function (x) { return x.as; })), score = new Float64Array(pool.length);
      var one = function (p, at) {
        var c = p.c, note = (NOTE.exec(plain(c.a)) || [])[1] || "", o = null, k = 0, w = "", gen = false;
        /* 1. tá istá otázka ako test inde (s kľúčom, ktorý súhlasí; alebo bez kľúča – moja odpoveď ho doplní) */
        var same = (ix[qKey(c.f)] || []).filter(function (s) { return s.it === "abc" && s.d && !s.d.gen && findOpt(s.d.o, p.a) >= 0; });
        same.sort(function (a, b) { return (hasKey(b) ? 1 : 0) - (hasKey(a) ? 1 : 0); });
        same.some(function (s) {
          var hit = findOpt(s.d.o, p.a), ks = keysOf(s);
          if (ks.length && (ks.length > 1 || ks[0] !== hit)) return false;   // iná správna alebo viac správnych – nemiešať
          o = s.d.o.slice(); k = hit; w = s.d.w || "";
          return true;
        });
        if (o) { st.matched++; }
        else {
          /* 2. vlastné nesprávne možnosti */
          var picks = [], seen = {}; seen[p.k] = 1;
          var add = function (t) { var kk = optKey(t); if (!kk || seen[kk] || picks.length >= 3) return; seen[kk] = 1; picks.push(t); };
          if (p.kind === "yn") {
            var f = fold(p.a).replace(/[.!]+$/, "").trim();
            YESNO.forEach(function (pair) { pair.forEach(function (x, j) { if (fold(x) === f) add(pair[1 - j].replace(/^./, function (ch) { return p.a[0] === p.a[0].toUpperCase() ? ch.toUpperCase() : ch; })); }); });
          } else {
            triad(p.a).forEach(add);
            var fl = flipText(p.a); if (fl) add(fl);
            /* podobnosť (jac) sa počíta zo spoločných slov; score = -Infinity → nehodí sa */
            var cq = PQ.common(at), ca = PA.common(at), nq = PQ.size[at], na = PA.size[at], la = Math.max(4, p.a.length), pn = p.kind === "num" || p.kind === "pct", h0 = hash(String(c.i));
            for (var i = 0; i < pool.length; i++) {
              var x = pool[i];
              score[i] = -Infinity;
              if (x === p || !x.k || x.k === p.k) continue;
              var ua = na + PA.size[i] - ca[i], uq = nq + PQ.size[i] - cq[i], sim = ua ? ca[i] / ua : 0;
              if (sim > 0.75) continue;   // takmer rovnaká odpoveď – mohla by byť tiež správna
              var lb = Math.max(4, x.a.length);
              var s = 2.2 * (uq ? cq[i] / uq : 0) + 0.8 * sim + 1.2 * (1 - Math.min(1, Math.abs(Math.log(la / lb)) / 1.6));
              if (x.kind === p.kind) s += pn ? 3 : 0.6;
              else if (pn || x.kind === "num" || x.kind === "pct" || x.kind === "yn") s -= 2.5;
              if (x.c.c === c.c && c.c >= 0) s += 0.8;
              /* rovnaký gramatický tvar (pád, číslo) a vzhľad – zapadne do tej istej vety otázky */
              if (p.sh.e1 && p.sh.e1 === x.sh.e1) s += 0.6;
              if (p.sh.e2 && p.sh.e2 === x.sh.e2) s += 0.4;
              if (p.sh.up === x.sh.up) s += 0.3;
              if (p.sh.chem !== x.sh.chem) s -= 1.5; else if (p.sh.chem) s += 2;
              s -= 0.25 * Math.min(4, Math.abs(p.sh.n - x.sh.n));
              /* rovnaký začiatok vety (časté pri „zvyšuje sa…“, „pri …“) pôsobí prirodzene */
              if (x.w1 === p.w1) s += 0.3;
              var hh = h0; for (var q = 0; q < x.k.length; q++) hh = Math.imul(hh ^ x.k.charCodeAt(q), 16777619);   // = hash32(c.i + x.k)
              score[i] = s + ((hh >>> 0) % 1000) / 20000;
            }
            /* od najlepšej; rozmanitosť: nie dve skoro rovnaké nesprávne */
            var ps = picks.map(stems);
            while (picks.length < 3) {
              var best = -1, top = -Infinity;
              for (var b = 0; b < pool.length; b++) if (score[b] > top) { top = score[b]; best = b; }
              if (best < 0) break;
              score[best] = -Infinity;
              var y = pool[best];
              if (seen[y.k] || ps.some(function (z) { return jac(z, y.as) > 0.7; })) continue;
              add(y.a); ps.push(y.as);
            }
            if (picks.length < 3 && (p.kind === "num" || p.kind === "pct")) numVariants(p.a).forEach(add);
          }
          if (!picks.length) return;
          o = seeded([p.a].concat(picks), c.i).map(textHtml);
          k = o.indexOf(textHtml(p.a));
          st.gen++; gen = true;
        }
        if (note && w.indexOf("⚠") < 0) w = "⚠ " + textHtml(note) + (w ? "<br><br>" + w : "");
        if (plain(c.m) && !w) w = c.m;
        c.it = "abc"; c.k = "i";
        c.d = { o: o, k: k, w: w, fx: o.map(function (x, i) { return /^(všetk|ani jed|žiadn|neplatí ani|platí všetko|all of|none of)/i.test(plain(x)) ? i : -1; }).filter(function (i) { return i >= 0; }) };
        if (gen) c.d.gen = 1;   // možnosti vymyslené appkou (v karte sa to ukáže)
        c.a = o[k];
        if (w) c.m = "<p>" + w + "</p>";
        st.conv++;
      };
      for (var n = 0; n < pool.length; n++) { if (!await go(n)) return null; one(pool[n], n); }
    }
    deck.c.forEach(function (c) { if (c.it === "abc" && c.d && !hasKey(c)) st.keyless++; });
    return st;
  }

  /* ── text ──────────────────────────────────────────────────────────── */
  var OPT = /^\s*([*+✓✔]\s*)?[(\[]?([a-hA-H])\s*[)\].:]\s+(.*)$/;
  var MARK_END = /\s*(\*|✓|✔|✅|\((správn[ae]|spravne|correct|ok)\))\s*$/i;
  var KEYL = /^\s*(správn[aáe]?\s*(odpove[ďd]e?|je)?|odpove[ďd]|odp\.?|answer|correct|kľúč|kluc|key|riešenie|spr\.)\s*[:=\-–]\s*\(?\s*([a-hA-H](\s*[,;\s]\s*[a-hA-H])*)\s*\)?\s*\.?\s*$/i;
  var EXPL = /^\s*(vysvetlenie|zdôvodnenie|zdovodnenie|prečo|preco|explanation|why|pozn(ámka|amka)?|komentár)\s*[:\-–]\s*(.*)$/i;
  var QNUM = /^\s*(\d+\s*[.)]|otázka\s*\d+\s*[.:)]?|ot\.\s*\d+|q\s*\d+\s*[.:)])\s*/i;
  var HEAD = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/;
  function letters(s) { return s.toLowerCase().match(/[a-h]/g).map(function (x) { return x.charCodeAt(0) - 97; }); }

  function parseMcq(lines) {
    var rows = [], path = [], cur = null, gap = false, inExpl = false, missing = 0;
    function flush() {
      if (cur && cur.o.length >= 2) {
        var ks = cur.ks.filter(function (k, i, a) { return k < cur.o.length && a.indexOf(k) === i; });
        if (!ks.length) missing++;
        rows.push({ f: textHtml(cur.q.join("\n").replace(QNUM, "")), path: path.slice(), a: "",
          mcq: { o: cur.o.map(textHtml), k: ks.length ? ks[0] : -1, ks: ks, w: textHtml(cur.w.join("\n")) } });
      }
      cur = null; inExpl = false;
    }
    lines.forEach(function (ln) {
      var h = HEAD.exec(ln);
      if (h) { flush(); path = path.slice(0, h[1].length - 1); path[h[1].length - 1] = h[2]; return; }
      if (!ln.trim()) { gap = true; return; }
      var k = KEYL.exec(ln), e = EXPL.exec(ln), o = OPT.exec(ln);
      if (cur && cur.o.length && k) { cur.ks = cur.ks.concat(letters(k[3])); gap = false; return; }
      if (cur && cur.o.length && e) { cur.w.push(e[3]); inExpl = true; gap = false; return; }
      if (o && cur && !(gap && cur.o.length) && !inExpl && o[2].toLowerCase().charCodeAt(0) - 97 === cur.o.length) {
        var t = o[3], good = !!o[1] || MARK_END.test(t);
        cur.o.push(t.replace(MARK_END, "").trim());
        if (good) cur.ks.push(cur.o.length - 1);
        gap = false; return;
      }
      if (cur && cur.o.length && !gap && !QNUM.test(ln)) {
        if (inExpl) cur.w.push(ln); else cur.o[cur.o.length - 1] += " " + ln.trim();
        return;
      }
      if (cur && !cur.o.length && !(gap && QNUM.test(ln))) { cur.q.push(ln); gap = false; return; }
      flush();
      cur = { q: [ln], o: [], ks: [], w: [] }; gap = false;
    });
    flush();
    return { rows: rows, warn: [] };
  }
  function parsePrefixed(lines) {
    var rows = [], path = [], cur = null, part = "";
    var Q = /^\s*(q|otázka|otazka|question|ot)\s*\d*\s*[:.)]\s*(.*)$/i, A = /^\s*(a|odpoveď|odpoved|answer|odp)\s*[:.)]\s*(.*)$/i;
    function flush() { if (cur && cur.f.trim()) rows.push({ f: textHtml(cur.f), a: textHtml(cur.a), path: path.slice() }); cur = null; }
    lines.forEach(function (ln) {
      var h = HEAD.exec(ln), q = Q.exec(ln), a = A.exec(ln);
      if (h) { flush(); path = path.slice(0, h[1].length - 1); path[h[1].length - 1] = h[2]; return; }
      if (q) { flush(); cur = { f: q[2], a: "" }; part = "f"; return; }
      if (a && cur) { cur.a += (cur.a ? "\n" : "") + a[2]; part = "a"; return; }
      if (cur && ln.trim()) cur[part] += "\n" + ln;
    });
    flush();
    return rows;
  }
  /* Obsidian Spaced Repetition, RemNote, Logseq: „otázka::odpoveď“, „a:::b“ obojsmerne, viacriadkové „otázka\n?\nodpoveď“ */
  function parseInline(lines) {
    var rows = [], path = [], i = 0;
    while (i < lines.length) {
      var ln = lines[i], h = HEAD.exec(ln);
      if (h) { path = path.slice(0, h[1].length - 1); path[h[1].length - 1] = h[2]; i++; continue; }
      var m = /^(.*?)\s*(:::|::)\s*(.+)$/.exec(ln);
      if (m && m[1].trim() && !/\{\{c\d+::/.test(ln)) { rows.push({ f: textHtml(m[1].replace(/^\s*[-*]\s+/, "")), a: textHtml(m[3]), path: path.slice(), rev: m[2] === ":::" }); i++; continue; }
      if (hasCloze(ln)) { rows.push({ f: textHtml(ln.replace(/^\s*[-*]\s+/, "")), a: "", path: path.slice() }); i++; continue; }
      if (/^\s*\?\??\s*$/.test(ln)) {
        var rev = /\?\?/.test(ln), f = [], a = [], j = i - 1;
        while (j >= 0 && lines[j].trim() && !HEAD.test(lines[j]) && !/::/.test(lines[j])) { f.unshift(lines[j]); j--; }
        rows.forEach(function () {});
        i++;
        while (i < lines.length && lines[i].trim() && !HEAD.test(lines[i])) { a.push(lines[i]); i++; }
        if (f.length) rows.push({ f: textHtml(f.join("\n")), a: textHtml(a.join("\n")), path: path.slice(), rev: rev });
        continue;
      }
      i++;
    }
    return rows;
  }
  function parseDash(lines, re) {
    var rows = [], path = [];
    lines.forEach(function (ln) {
      var h = HEAD.exec(ln);
      if (h) { path = path.slice(0, h[1].length - 1); path[h[1].length - 1] = h[2]; return; }
      var m = re.exec(ln);
      if (m) rows.push({ f: textHtml(m[1].replace(/^\s*[-*•]\s+/, "")), a: textHtml(m[2]), path: path.slice() });
    });
    return rows;
  }
  function parseBlocks(lines) {
    var rows = [], path = [], blk = [];
    function flush() { if (blk.length >= 2) rows.push({ f: textHtml(blk[0]), a: textHtml(blk.slice(1).join("\n")), path: path.slice() }); blk = []; }
    lines.forEach(function (ln) {
      var h = HEAD.exec(ln);
      if (h) { flush(); path = path.slice(0, h[1].length - 1); path[h[1].length - 1] = h[2]; return; }
      if (!ln.trim()) flush(); else blk.push(ln);
    });
    flush();
    return rows;
  }

  /* CSV/TSV podľa RFC 4180 (úvodzovky, nové riadky v bunke) */
  function csv(text, sep) {
    var rows = [], row = [], cell = "", q = false, i = 0, n = text.length;
    while (i < n) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue; } q = false; i++; continue; }
        cell += ch; i++; continue;
      }
      if (ch === '"' && cell.trim() === "") { q = true; cell = ""; i++; continue; }
      if (text.substr(i, sep.length) === sep) { row.push(cell); cell = ""; i += sep.length; continue; }
      if (ch === "\n" || ch === "\r") { row.push(cell); rows.push(row); row = []; cell = ""; if (ch === "\r" && text[i + 1] === "\n") i++; i++; continue; }
      cell += ch; i++;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return String(c).trim(); }); });
  }
  function guessSep(text) {
    var sample = text.split("\n").slice(0, 60).join("\n"), best = null, bestScore = 0;
    ["\t", ";", ",", "|"].forEach(function (s) {
      var rows = csv(sample, s); if (!rows.length) return;
      var counts = {}; rows.forEach(function (r) { counts[r.length] = (counts[r.length] || 0) + 1; });
      var top = Object.keys(counts).map(Number).filter(function (k) { return k >= 2; }).sort(function (a, b) { return counts[b] - counts[a]; })[0];
      if (!top) return;
      var score = counts[top] / rows.length * (s === "\t" ? 1.3 : s === ";" ? 1.1 : 1) * (top > 8 ? 0.6 : 1);
      if (score > bestScore) { bestScore = score; best = s; }
    });
    return bestScore >= 0.6 ? best : null;
  }

  /* roly stĺpcov tabuľky */
  var ROLE_RE = [
    ["front", /^(front|predn|predná|otázk|otazk|question|term|pojem|slovo|word|prompt|zadanie|text|q)$|^(front|otázka|otazka|question|pojem|term)\b/i],
    ["back", /^(back|zadn|zadná|odpove[ďd]|answer|definíci|definition|význam|vyznam|meaning|riešenie|a)$|^(back|odpoveď|odpoved|answer|definition|definícia)\b/i],
    ["opt", /^(možnosť|moznost|option|choice|odpove[ďd])\s*[a-h1-8]$|^[a-h]\)?$/i],
    ["correct", /^(správn|spravn|correct|key|kľúč|kluc|right|solution|k)\b/i],
    ["expl", /^(vysvetl|zdôvod|zdovod|prečo|preco|explan|why|w)\b/i],
    ["chapter", /^(kapitol|chapter|téma|tema|topic|deck|balík|balik|section|sekci|lekci|lesson|kategóri|category|okruh)/i],
    ["tags", /^(tags?|štítk\w*|stitk\w*|labels?)$/i],
    ["more", /^(extra|poznám|pozn|note|notes|komentár|info|back extra|doplnok|príklad|example)/i],
    ["id", /^(id|guid)$/i]
  ];
  var ROLE_NAMES = { front: "Predná strana", back: "Zadná strana", more: "Doplnok", chapter: "Kapitola", tags: "Štítky", opt: "Možnosť (test)",
    correct: "Správna (test)", expl: "Vysvetlenie (test)", id: "Id", ignore: "— nepoužiť —" };
  function guessRoles(rows, header) {
    var width = Math.max.apply(null, rows.map(function (r) { return r.length; })), roles = [];
    if (header) {
      roles = rows[0].map(function (h) {
        var t = plain(h); for (var i = 0; i < ROLE_RE.length; i++) if (ROLE_RE[i][1].test(t)) return ROLE_RE[i][0];
        return "ignore";
      });
    }
    while (roles.length < width) roles.push("ignore");
    if (roles.indexOf("front") < 0) { var fi = roles.indexOf("ignore"); if (fi >= 0) roles[fi] = "front"; }
    if (roles.indexOf("back") < 0 && roles.indexOf("opt") < 0) { var bi = roles.indexOf("ignore"); if (bi >= 0) roles[bi] = "back"; }
    if (!header) {
      /* bez hlavičky: test, ak je ďalší stĺpec samé písmená a–h a pred ním aspoň 2 stĺpce */
      var body = rows.slice(0, 50);
      for (var c = 3; c < width; c++) {
        if (body.every(function (r) { return /^\s*[a-hA-H](\s*[,;]\s*[a-hA-H])*\s*$/.test(r[c] || ""); })) {
          roles = roles.map(function (x, i) { return i === 0 ? "front" : i < c ? "opt" : i === c ? "correct" : i === c + 1 ? "expl" : "ignore"; });
          break;
        }
      }
      for (var j = 0; j < width; j++) if (roles[j] === "ignore") roles[j] = "more";
    }
    return roles;
  }
  function looksHeader(rows) {
    if (rows.length < 2) return false;
    var r = rows[0].map(plain);
    return r.some(function (h) { return ROLE_RE.some(function (x) { return x[1].test(h); }); }) && r.every(function (h) { return h.length < 40; });
  }
  /* tabuľka → riadky kariet podľa rolí */
  function tableRows(T) {
    var rows = T.header ? T.rows.slice(1) : T.rows, R = T.roles, html = T.html, out = [];
    var cell = function (v) { v = String(v == null ? "" : v); return html ? sanitize(soundTags(v)) : textHtml(v); };
    rows.forEach(function (r) {
      var o = { f: "", a: [], m: [], path: [], tg: [], opts: [], ks: [], w: "" };
      R.forEach(function (role, i) {
        var v = r[i]; if (v == null || String(v).trim() === "") return;
        if (role === "front") o.f = o.f ? o.f + "<br>" + cell(v) : cell(v);
        else if (role === "back") o.a.push(cell(v));
        else if (role === "more") o.m.push(cell(v));
        else if (role === "chapter") o.path = String(v).split(/\s*(?:::|\x1f|\s>\s|\/)\s*/).filter(Boolean);
        else if (role === "tags") o.tg = String(v).split(/[\s,;]+/).filter(Boolean);
        else if (role === "opt") o.opts.push(cell(v));
        else if (role === "correct") o.corr = String(v).trim();
        else if (role === "expl") o.w = cell(v);
        else if (role === "id") o.id = "x" + String(v).trim().replace(/[^\w-]+/g, "-").slice(0, 40);
      });
      if (T.deckRoot && o.path.length && o.path[0] === T.deckRoot) o.path = o.path.slice(1);
      var row = { f: o.f, a: o.a.join("<br>"), m: o.m.length ? o.m.map(function (x) { return "<p>" + x + "</p>"; }).join("") : "", path: o.path, tg: o.tg, id: o.id };
      if (o.opts.length >= 2) {
        var ks = [];
        if (o.corr) {
          if (/^[a-hA-H](\s*[,;\s]\s*[a-hA-H])*$/.test(o.corr)) ks = letters(o.corr);
          else if (/^\d+(\s*[,;\s]\s*\d+)*$/.test(o.corr)) ks = o.corr.split(/[,;\s]+/).map(function (x) { return +x - 1; });
          else { var t = plain(o.corr).toLowerCase(); o.opts.forEach(function (x, i) { if (plain(x).toLowerCase() === t) ks.push(i); }); }
        }
        ks = ks.filter(function (k) { return k >= 0 && k < o.opts.length; });
        row.mcq = { o: o.opts, k: ks.length ? ks[0] : -1, ks: ks, w: o.w };   // bez kľúča: doplní sa z iného balíka alebo pri učení
      }
      out.push(row);
    });
    return out;
  }
  function fromTable(T) {
    var built = buildCards(tableRows(T));
    return { kind: "decks", decks: [deckOf(T.name, built)], table: T };
  }

  /* Quizlet a pod.: vlastný oddeľovač kariet („###“, „;;“, „;“…) namiesto nového riadka, pojem a význam oddelené
     tabulátorom alebo čiarkou → riadky tabuľky (nový riadok v bunke ostane súčasťou textu) */
  function customRows(text) {
    var nl = (text.match(/\n/g) || []).length;
    var seps = ["###", "|||", ";;;", ";;", "~~~", "~~", "%%%", "$$$", "@@@", "&&&", "##", "||", ";"];
    for (var i = 0; i < seps.length; i++) {
      var parts = text.split(seps[i]).filter(function (p) { return p.trim(); });
      if (parts.length < 3 || parts.length < (nl + 1) * 2) continue;
      var cs = ["\t", " - ", " – ", ","].filter(function (c) { return parts.filter(function (p) { return p.indexOf(c) > 0; }).length >= parts.length * 0.8; })[0];
      if (!cs) continue;
      return { sep: seps[i], rows: parts.map(function (p) { var j = p.indexOf(cs); return j < 0 ? [p.trim()] : [p.slice(0, j).trim(), p.slice(j + cs.length).trim()]; }) };
    }
    return null;
  }
  function parseText(name, text) {
    text = text.replace(/\r\n?/g, "\n");
    var cr = !/^#[a-z ]+:/i.test(text) && customRows(text.trim());
    if (cr) {
      var T0 = { name: baseName(name), rows: cr.rows, header: false, sep: cr.sep, html: false };
      T0.roles = guessRoles(cr.rows, false);
      var p0 = fromTable(T0); p0.kind = "table"; p0.fmt = "Quizlet / tabuľka (karty oddelené „" + cr.sep + "“)";
      return p0;
    }
    var lines = text.split("\n"), hdr = {};
    /* hlavičky exportu Anki: #separator:tab, #html:true, #tags column:3, #deck column:4, #columns:… */
    while (lines.length && /^#[a-z ]+:/i.test(lines[0])) {
      var m = /^#([a-z ]+):(.*)$/i.exec(lines.shift());
      hdr[m[1].trim().toLowerCase()] = m[2].trim();
    }
    var body = lines.join("\n"), nonEmpty = lines.filter(function (l) { return l.trim(); });
    var heads = nonEmpty.filter(function (l) { return HEAD.test(l); }).length, cnt = nonEmpty.length - heads || 1;
    if (!Object.keys(hdr).length && cnt) {
      var opts = nonEmpty.filter(function (l) { return OPT.test(l); }).length;
      if (opts >= 4 && opts / cnt > 0.3) {
        var r = parseMcq(lines);
        if (r.rows.length) return { kind: "decks", decks: [deckOf(baseName(name), buildCards(r.rows))], warn: r.warn, fmt: "Testové otázky a), b), c)…" };
      }
      var qa = nonEmpty.filter(function (l) { return /^\s*(q|otázka|otazka|question)\s*\d*\s*[:.)]/i.test(l); }).length;
      if (qa >= 2 && nonEmpty.filter(function (l) { return /^\s*(a|odpoveď|odpoved|answer)\s*[:.)]/i.test(l); }).length >= 2) {
        return { kind: "decks", decks: [deckOf(baseName(name), buildCards(parsePrefixed(lines)))], fmt: "Q: / A:" };
      }
      var inl = nonEmpty.filter(function (l) { return /\S\s*:{2,3}\s*\S/.test(l) || /^\s*\?\??\s*$/.test(l) || hasCloze(l); }).length;
      if (inl >= 1 && (inl / cnt > 0.25 || /\.md$/i.test(name))) {
        var rows = parseInline(lines);
        if (rows.length) return { kind: "decks", decks: [deckOf(baseName(name), buildCards(rows))], fmt: "otázka::odpoveď" };
      }
    }
    var sep = hdr.separator ? ({ tab: "\t", comma: ",", semicolon: ";", pipe: "|", space: " ", colon: ":" }[hdr.separator.toLowerCase()] || hdr.separator) : guessSep(body);
    if (sep) {
      var rowsT = csv(body, sep);
      if (rowsT.length) {
        var header = !Object.keys(hdr).length && looksHeader(rowsT), T = { name: baseName(name), rows: rowsT, header: header, sep: sep,
          html: hdr.html ? /true/i.test(hdr.html) : /<(br|b|i|div|p|img|span|u|sup|sub)\b/i.test(body) };
        T.roles = guessRoles(rowsT, header);
        if (hdr.columns) {
          var names = hdr.columns.split(sep === " " ? /\s+/ : sep);
          T.roles = T.roles.map(function (r, i) { var n = names[i] || ""; for (var k = 0; k < ROLE_RE.length; k++) if (ROLE_RE[k][1].test(n)) return ROLE_RE[k][0]; return r; });
        }
        var nonCol = [];
        ["tags", "deck", "notetype", "guid"].forEach(function (k) {
          var v = hdr[k + " column"]; if (!v) return;
          var i = +v - 1; nonCol.push(i);
          T.roles[i] = k === "tags" ? "tags" : k === "deck" ? "chapter" : k === "guid" ? "id" : "ignore";
        });
        if (Object.keys(hdr).length) {   // export Anki: polia v poradí, prvé = predná, druhé = zadná, ostatné doplnok
          var fi = 0;
          T.roles = T.roles.map(function (r, i) { if (nonCol.indexOf(i) >= 0) return r; fi++; return fi === 1 ? "front" : fi === 2 ? "back" : "more"; });
        }
        if (hdr["deck column"]) {   // spoločný koreň balíkov Anki = názov balíka, zvyšok = kapitoly
          var di = +hdr["deck column"] - 1, roots = {};
          rowsT.forEach(function (r) { roots[String(r[di] || "").split("::")[0]] = 1; });
          var rk = Object.keys(roots);
          if (rk.length === 1 && rk[0]) { T.name = rk[0]; T.deckRoot = rk[0]; }
        }
        if (hdr.deck && !hdr["deck column"]) T.name = hdr.deck.split("::").pop();
        var p = fromTable(T);
        p.kind = "table"; p.fmt = "Tabuľka (" + ({ "\t": "tabulátor", ",": "čiarka", ";": "bodkočiarka", "|": "zvislá čiara" }[sep] || "oddeľovač „" + sep + "“") + ")";
        return p;
      }
    }
    var dashes = [[/^(.+?)\s+[-–—]\s+(.+)$/, "pojem – význam"], [/^(.+?)\s*=\s*(.+)$/, "pojem = význam"], [/^([^:]{1,80}):\s+(.+)$/, "pojem: význam"]];
    for (var d = 0; d < dashes.length; d++) {
      var hit = nonEmpty.filter(function (l) { return !HEAD.test(l) && dashes[d][0].test(l); }).length;
      if (hit >= 2 && hit / cnt > 0.6) return { kind: "decks", decks: [deckOf(baseName(name), buildCards(parseDash(lines, dashes[d][0])))], fmt: dashes[d][1] };
    }
    var blocks = parseBlocks(lines);
    if (blocks.length) return { kind: "decks", decks: [deckOf(baseName(name), buildCards(blocks))], fmt: "bloky (1. riadok = otázka, ďalšie = odpoveď)" };
    throw new Error("v súbore sa nenašli karty");
  }

  /* ── XLSX ──────────────────────────────────────────────────────────── */
  async function parseXlsx(name, files) {
    var X = function (p) { return files[p] ? files[p].data().then(function (u) { return new DOMParser().parseFromString(TD.decode(u), "application/xml"); }) : Promise.resolve(null); };
    var wb = await X("xl/workbook.xml"), rels = await X("xl/_rels/workbook.xml.rels"), ss = await X("xl/sharedStrings.xml");
    if (!wb) throw new Error("XLSX bez zošita");
    var shared = ss ? Array.prototype.map.call(ss.getElementsByTagName("si"), function (si) { return Array.prototype.map.call(si.getElementsByTagName("t"), function (t) { return t.textContent; }).join(""); }) : [];
    var target = {};
    if (rels) Array.prototype.forEach.call(rels.getElementsByTagName("Relationship"), function (r) { target[r.getAttribute("Id")] = r.getAttribute("Target"); });
    var sheets = Array.prototype.map.call(wb.getElementsByTagName("sheet"), function (s) {
      var rid = s.getAttribute("r:id") || s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
      var t = (target[rid] || "").replace(/^\/?(xl\/)?/, "");
      return { name: s.getAttribute("name"), path: "xl/" + t };
    });
    var all = [];
    for (var i = 0; i < sheets.length; i++) {
      var doc = await X(sheets[i].path); if (!doc) continue;
      var rows = [];
      Array.prototype.forEach.call(doc.getElementsByTagName("row"), function (row) {
        var out = [];
        Array.prototype.forEach.call(row.getElementsByTagName("c"), function (c) {
          var ref = c.getAttribute("r") || "", col = 0, m = /^([A-Z]+)/.exec(ref);
          if (m) for (var k = 0; k < m[1].length; k++) col = col * 26 + m[1].charCodeAt(k) - 64;
          col = col ? col - 1 : out.length;
          var t = c.getAttribute("t"), v = c.getElementsByTagName("v")[0], val = "";
          if (t === "s") val = shared[+(v && v.textContent)] || "";
          else if (t === "inlineStr") val = Array.prototype.map.call(c.getElementsByTagName("t"), function (x) { return x.textContent; }).join("");
          else val = v ? v.textContent : "";
          out[col] = val;
        });
        for (var j = 0; j < out.length; j++) if (out[j] == null) out[j] = "";
        if (out.some(function (x) { return String(x).trim(); })) rows.push(out);
      });
      if (rows.length) all.push({ name: sheets[i].name, rows: rows });
    }
    if (!all.length) throw new Error("zošit je prázdny");
    /* viac hárkov = kapitoly: pridá sa stĺpec kapitoly */
    var header = looksHeader(all[0].rows), rowsT = [];
    all.forEach(function (s, si) {
      s.rows.forEach(function (r, ri) {
        if (header && ri === 0 && si > 0) return;
        rowsT.push(all.length > 1 ? r.concat([header && ri === 0 ? "Kapitola" : s.name]) : r);
      });
    });
    var w = Math.max.apply(null, rowsT.map(function (r) { return r.length; }));
    if (all.length > 1) rowsT = rowsT.map(function (r) { var c = r.pop(); while (r.length < w - 1) r.push(""); r.push(c); return r; });
    var T = { name: baseName(name), rows: rowsT, header: header, sep: "xlsx", html: false };
    T.roles = guessRoles(rowsT, header);
    if (all.length > 1) T.roles[w - 1] = "chapter";
    var p = fromTable(T); p.kind = "table"; p.fmt = "Excel (" + all.length + (all.length > 1 ? " hárky = kapitoly" : " hárok") + ")";
    return p;
  }

  /* ── Anki ──────────────────────────────────────────────────────────── */
  function renderAnki(tpl, F, ctx) {
    var s = String(tpl || ""), prev;
    for (var n = 0; n < 6 && s !== prev; n++) {
      prev = s;
      s = s.replace(/\{\{([#^])\s*([^}]+?)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}/g, function (m, kind, key, inner) {
        var name = key.split(":").pop().trim(), v = F[name] != null ? F[name] : "";
        if (name.indexOf("cloze:") === 0) v = F[name.slice(6)] || "";
        var full = plain(v) !== "" || /<img|\[sound:/i.test(v);
        if (/^c\d+$/.test(name)) full = new RegExp("\\{\\{" + name + "::").test(F[ctx.clozeField] || "");
        return (kind === "#") === full ? inner : "";
      });
    }
    return s.replace(/\{\{([^{}]+?)\}\}/g, function (m, key, at) {
      key = key.trim();
      if (key === "FrontSide") return ctx.front || "";
      if (key === "Tags") return esc(ctx.tags || "");
      if (key === "Deck") return esc(ctx.deck || "");
      if (key === "Subdeck") return esc(String(ctx.deck || "").split("::").pop());
      if (key === "Card") return esc(ctx.card || "");
      if (key === "Type") return esc(ctx.type || "");
      var parts = key.split(":"), name = parts.pop().trim(), filters = parts.map(function (x) { return x.trim().split(" ")[0]; });
      var v = F[name] != null ? F[name] : "";
      for (var i = filters.length - 1; i >= 0; i--) {
        var f = filters[i];
        if (f === "cloze") v = cloze(v, ctx.cloze, ctx.side === "a");
        else if (f === "cloze-only") v = cloze(v, ctx.cloze, true);
        else if (f === "text") v = esc(plain(v));
        else if (f === "hint") v = v ? "<details><summary>Nápoveda</summary>" + v + "</details>" : "";
        else if (f === "type") v = "";
        else if (f === "furigana") v = String(v).replace(/ ?([^ >]+?)\[(.+?)\]/g, "<ruby>$1<rt>$2</rt></ruby>");
        else if (f === "kana") v = String(v).replace(/ ?([^ >]+?)\[(.+?)\]/g, "$2");
        else if (f === "kanji") v = String(v).replace(/ ?([^ >]+?)\[(.+?)\]/g, "$1");
      }
      return wrapField(name, v, s, at);
    });
  }
  /* ── rozloženie šablóny Anki ──
     renderAnki obalí každé pole značkou <fl-f data-n="Pole">, takže sa dá odlíšiť obsah poľa od šablóny:
     skryté časti (visibility/display, aj cez CSS balíka) sa vyhodia, tabuľka použitá len ako rám sa rozbalí
     a zadná strana sa rozdelí na to, čo už bolo vpredu, a na samotnú odpoveď. sanitize() značky fl-f odstráni. */
  function wrapField(name, v, s, at) {
    var pre = s.slice(0, at);
    if (!v || pre.lastIndexOf("<") > pre.lastIndexOf(">")) return v;                               // vnútri značky (src="{{Pole}}")
    if (/(<(table|thead|tbody|tfoot|tr|colgroup)\b[^>]*>|<\/(tr|td|th|thead|tbody)>)\s*$/i.test(pre)) return v;   // pole s riadkami tabuľky
    return '<fl-f data-n="' + esc(name) + '">' + v + "</fl-f>";
  }
  /* pravidlá CSS balíka, ktoré rozhodujú o viditeľnosti (len ak niečo skrývajú) */
  function hideRules(css) {
    if (!/display\s*:\s*none|visibility\s*:\s*hidden/i.test(css || "")) return [];
    var out = [];
    try {
      var sh = new CSSStyleSheet(); sh.replaceSync(css);
      Array.prototype.forEach.call(sh.cssRules, function (r) {
        if (!r.selectorText || !(r.style.display || r.style.visibility)) return;
        r.selectorText.split(/,(?![^(]*\))/).forEach(function (sel) {
          var w = (sel.match(/#[\w-]+/g) || []).length * 100 + (sel.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) || []).length * 10 + (sel.match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length;
          out.push({ sel: sel.trim(), w: w, d: r.style.display, v: r.style.visibility });
        });
      });
    } catch (e) { return []; }
    return out.map(function (r, i) { r.i = i; return r; }).sort(function (a, b) { return a.w - b.w || a.i - b.i; });
  }
  function cssHidden(el, rules) {
    var d = "", v = "";
    rules.forEach(function (r) { try { if (el.matches(r.sel)) { if (r.d) d = r.d; if (r.v) v = r.v; } } catch (e) {} });
    return d === "none" || v === "hidden";
  }
  function hasMedia(n) { return !!n.querySelector("img,audio,video"); }
  function tplDom(html, rules, side) {
    parser = parser || new DOMParser();
    var doc = parser.parseFromString('<!doctype html><body class="card">' + html, "text/html"), body = doc.body;
    Array.prototype.slice.call(body.querySelectorAll("script,style")).forEach(function (x) { x.remove(); });
    Array.prototype.slice.call(body.querySelectorAll("*")).forEach(function (el) {
      if (!body.contains(el) || el.closest("fl-f")) return;
      if (/visibility\s*:\s*hidden|display\s*:\s*none/i.test(el.getAttribute("style") || "")) { el.remove(); return; }
      /* vzadu môže časť skrytú v CSS odkrývať tlačidlo (skript sa neprenáša) – pole s obsahom preto ostane */
      if (rules.length && cssHidden(el, rules) && (side === "q" || !el.querySelector("fl-f"))) el.remove();
    });
    /* tabuľka šablóny s jednou bunkou v riadku je len rám */
    Array.prototype.slice.call(body.querySelectorAll("table")).reverse().forEach(function (t) {
      if (t.closest("fl-f") || !t.querySelector("fl-f")) return;
      var rows = Array.prototype.slice.call(t.rows);
      if (!rows.every(function (r) { return r.cells.length <= 1; })) return;
      rows.forEach(function (r) {
        if (!r.cells.length) return;
        var d = doc.createElement("div"), cls = r.cells[0].getAttribute("class");
        if (cls) d.setAttribute("class", cls);
        while (r.cells[0].firstChild) d.appendChild(r.cells[0].firstChild);
        t.parentNode.insertBefore(d, t); t.parentNode.insertBefore(doc.createTextNode("\n"), t);
      });
      t.remove();
    });
    return body;
  }
  /* časti šablóny: polia (najvyššia úroveň) a texty mimo polí */
  function tplParts(body) {
    var out = [];
    (function walk(n) {
      Array.prototype.forEach.call(n.childNodes, function (c) {
        if (c.nodeType === 3) { if (c.data.trim()) out.push({ n: c, key: "t:" + c.data.replace(/\s+/g, " ").trim() }); }
        else if (c.nodeType === 1) {
          if (c.tagName === "FL-F") out.push({ n: c, key: "f:" + c.getAttribute("data-n") });
          else if (/^(IMG|AUDIO|VIDEO)$/.test(c.tagName)) out.push({ n: c, key: "m:" + c.getAttribute("src") });
          else walk(c);
        }
      });
    })(body);
    return out;
  }
  /* kópia s vybranými časťami; prázdne obaly a <br>/<hr> na okrajoch preč */
  function tplPick(body, keep) {
    var b = body.cloneNode(true);
    tplParts(b).forEach(function (p) { if (!keep(p.key)) p.n.remove(); });
    Array.prototype.slice.call(b.querySelectorAll("*")).reverse().forEach(function (el) {
      if (!el.closest("fl-f") && !/^(BR|HR|IMG|AUDIO|VIDEO|SOURCE|TD|TH|COL)$/.test(el.tagName) && !el.textContent.trim() && !hasMedia(el)) {
        if (el.querySelector("br")) el.replaceWith(b.ownerDocument.createElement("br")); else el.remove();
      }
    });
    ["firstChild", "lastChild"].forEach(function (side) {
      for (var n = b[side]; n;) {
        if (n.nodeType === 3 ? !n.data.trim() : n.nodeType === 8 || /^(BR|HR)$/.test(n.tagName)) { var up = n.parentNode; n.remove(); n = up[side] || (up === b ? null : up); if (n === up) { n.remove(); n = b[side]; } }
        else if (n.nodeType === 1 && n.firstChild && !/^(TABLE|UL|OL|DETAILS)$/.test(n.tagName)) n = n[side];
        else break;
      }
    });
    return sanitize(b.innerHTML);
  }
  var FMORE = /^(back extra|extra\w*|tips?|tipy|pozn\w*|notes?|vysvetl\w*|explanation|zdroj\w*|sources?|komentár|komentar|doplnok|remarks?)$/i;
  function answerOnly(full, q) {
    var m = /<hr[^>]*id\s*=\s*["']?answer["']?[^>]*>/i.exec(full);
    if (m) return full.slice(m.index + m[0].length);
    if (q && full.indexOf(q) === 0) return full.slice(q.length);
    return full;
  }
  /* záznam plánovača z karty Anki (typ, front, termín, interval, ľahkosť) – rovnaký tvar ako v knihách */
  function ankiRec(c, crtDay) {
    var SM = root.PF_SM2, susp = c.queue === -1;
    if (!c.type) return susp ? { st: 0, sus: 1 } : null;
    var due = c.odid ? c.odue : c.due, r = { st: c.type, step: 0, e: c.factor ? c.factor / 1000 : 2.5, ivl: Math.max(0, c.ivl || 0), reps: c.reps || 0, lapses: c.lapses || 0 };
    if (c.type === 2 || c.queue === 3 || (c.type !== 1 && due < 1e8)) r.due = SM.dayStart(crtDay + due);
    else r.due = due * 1000;
    r.last = r.st === 2 ? r.due - r.ivl * DAY : Date.now();
    if (c.data) { try { var x = JSON.parse(c.data); if (x.s != null) r.s = +x.s; if (x.d != null) r.d = +x.d; } catch (e) {} }
    if (susp) r.sus = 1;
    return r;
  }
  async function parseApkg(name, files) {
    var colFile = files["collection.anki21b"] || files["collection.anki21"] || files["collection.anki2"];
    if (!colFile) throw new Error("v balíku Anki chýba kolekcia");
    var raw = await colFile.data();
    if (isZstd(raw)) raw = await unzstd(raw);
    var db = sqlite(raw), col = (db.table("col") || [])[0] || {};
    var models = {}, decks = {};
    if (col.models && String(col.models).length > 2) {
      var M = JSON.parse(col.models);
      Object.keys(M).forEach(function (id) {
        var m = M[id];
        models[id] = { name: m.name, type: m.type || 0, hide: hideRules(m.css), flds: m.flds.slice().sort(function (a, b) { return a.ord - b.ord; }).map(function (f) { return f.name; }),
          tmpls: m.tmpls.map(function (t) { return { ord: t.ord, name: t.name, q: t.qfmt, a: t.afmt }; }) };
      });
      var DK = JSON.parse(col.decks || "{}");
      Object.keys(DK).forEach(function (id) { decks[id] = DK[id].name; });
    } else {
      (db.table("notetypes") || []).forEach(function (n) {
        var cfg = pb(n.config || new Uint8Array());
        models[n.id] = { name: n.name, type: (cfg[1] || [0])[0] || 0, hide: hideRules(pbStr(cfg[3])), flds: [], tmpls: [] };
      });
      (db.table("fields") || []).sort(function (a, b) { return a.ord - b.ord; }).forEach(function (f) { if (models[f.ntid]) models[f.ntid].flds[f.ord] = f.name; });
      (db.table("templates") || []).forEach(function (t) {
        var cfg = pb(t.config || new Uint8Array());
        if (models[t.ntid]) models[t.ntid].tmpls.push({ ord: t.ord, name: t.name, q: pbStr(cfg[1]), a: pbStr(cfg[2]) });
      });
      (db.table("decks") || []).forEach(function (d) { decks[d.id] = String(d.name).split("\x1f").join("::"); });
    }
    var notes = {};
    (db.table("notes") || []).forEach(function (n) { notes[n.id] = n; });
    var cards = (db.table("cards") || []).filter(function (c) { return notes[c.nid] && models[notes[c.nid].mid]; });
    if (!cards.length) throw new Error("balík Anki neobsahuje karty (ak je z nového Anki, skús export so začiarknutým „Podpora starších verzií Anki“)");
    /* médiá: starý formát = JSON {"0": "obr.jpg"}, nový = zstd + protobuf (poradie = meno súboru v zipe) */
    var media = [], mf = files.media;
    if (mf) {
      var mu = await mf.data(), map = {};
      if (isZstd(mu)) {
        mu = await unzstd(mu);
        (pb(mu)[1] || []).forEach(function (e, i) { var x = pb(e); var nm = pbStr(x[1]); var lz = x[255] ? x[255][0] : i; if (nm) map[String(lz)] = nm; });
      } else { try { map = JSON.parse(TD.decode(mu)); } catch (e) { map = {}; } }
      for (var k in map) {
        if (!files[k]) continue;
        var b = await files[k].data();
        if (isZstd(b)) b = await unzstd(b);
        media.push({ name: map[k], blob: new Blob([b], { type: MIME[ext(map[k])] || "application/octet-stream" }) });
      }
    }
    /* podbalíky → kapitoly; spoločný koreň = názov balíka */
    var used = {}; cards.forEach(function (c) { used[c.odid || c.did] = 1; });
    var paths = Object.keys(used).map(function (id) { return String(decks[id] || "Default").split("::"); });
    var common = paths[0].slice();
    paths.forEach(function (p) { var i = 0; while (i < common.length && p[i] === common[i]) i++; common = common.slice(0, i); });
    if (common.length === paths[0].length && paths.every(function (p) { return p.length === common.length; })) common = common.slice(0, Math.max(0, common.length));
    var deckName = common.length ? common.join(" – ") : baseName(name);
    if (deckName === "Default" || deckName === "Predvolený") deckName = baseName(name);
    var crtDay = root.PF_SM2.dayIndex((col.crt || 0) * 1000);
    cards.sort(function (a, b) {
      var pa = decks[a.odid || a.did] || "", pbn = decks[b.odid || b.did] || "";
      return pa < pbn ? -1 : pa > pbn ? 1 : a.nid - b.nid || a.ord - b.ord;
    });
    var rows = [], prog = {}, withProg = 0, ids = {};
    cards.forEach(function (c) {
      var n = notes[c.nid], m = models[n.mid], vals = String(n.flds).split("\x1f"), F = {};
      m.flds.forEach(function (f, i) { F[f] = soundTags(vals[i] || ""); });
      var isCloze = m.type === 1, t = isCloze ? m.tmpls[0] : m.tmpls.filter(function (x) { return x.ord === c.ord; })[0] || m.tmpls[0];
      var clozeField = isCloze ? ((/\{\{(?:[^}:]*:)*cloze:([^}]+)\}\}/.exec(t.q) || [])[1] || m.flds[0]) : "";
      var ctx = { cloze: c.ord + 1, side: "q", tags: n.tags, deck: decks[c.odid || c.did], card: t.name, type: m.name, clozeField: clozeField };
      var q = renderAnki(t.q, F, ctx);
      ctx.side = "a"; ctx.front = q;
      var full = renderAnki(t.a, F, ctx);
      var id = "a" + Number(n.id).toString(36) + (c.ord ? "-" + c.ord : "");
      var path = String(decks[c.odid || c.did] || "").split("::").slice(common.length);
      var qd = tplDom(q, m.hide, "q"), front = {};
      tplParts(qd).forEach(function (p) { front[p.key] = 1; });
      var f = tplPick(qd, function () { return true; }), a = sanitize(isCloze ? full.replace(/<hr[^>]*id\s*=\s*["']?answer["']?[^>]*>/i, "") : answerOnly(full, q)), more = "";
      if (!plain(f) && !/<img|<audio/i.test(f)) f = sanitize(q);
      if (isCloze) {   // odkrytý text ide na miesto otázky, ostatok šablóny (Back Extra…) do doplnku
        var main = cloze(F[clozeField] || "", ctx.cloze, true);
        if (main && full.indexOf(main) >= 0) {
          var cd = tplDom(full, m.hide, "a");
          a = tplPick(cd, function (k) { return front[k]; });
          more = tplPick(cd, function (k) { return !front[k]; });
          if (!plain(more) && !/<img|<audio/i.test(more)) more = "";
          if (a.indexOf('class="cloze"') < 0) a = sanitize(main);
        }
      } else {
        var hr = /<hr[^>]*id\s*=\s*["']?answer/i.test(full) || full.indexOf(q) === 0, ad = tplDom(hr ? answerOnly(full, q) : full, m.hide, "a");
        /* bez <hr id=answer> zadná strana opakuje otázku: ostane len to, čo vpredu nebolo; Extra, Tips… do doplnku */
        var fresh = function (k) { return hr || !front[k]; }, isMore = function (k) { return !hr && FMORE.test(k.slice(2)) && k[0] === "f"; };
        var a1 = tplPick(ad, function (k) { return fresh(k) && !isMore(k); }), m1 = tplPick(ad, function (k) { return fresh(k) && isMore(k); });
        if (plain(a1) || /<img|<audio/i.test(a1)) { a = a1; more = m1; }
        else if (plain(m1) || /<img|<audio/i.test(m1)) a = m1;
      }
      if (!plain(f) && !/<img|<audio/i.test(f)) return;
      var card = { i: id, k: isCloze ? "z" : kindOf(f), f: f, a: a, path: path, tg: String(n.tags || "").trim().split(/\s+/).filter(Boolean) };
      if (more) card.m = more;
      if (isCloze) card.cz = 1;
      else {
        var mq = mcqFromFields(m.flds, F) || toMcq(f, more ? a + "<br>" + more : a);
        if (mq) { delete card.m; card.k = "i"; card.it = "abc"; card.f = mq.q; card.a = mq.ks.map(function (k) { return mq.o[k]; }).join("<br>"); card.d = { o: mq.o, k: mq.k, w: mq.w, fx: [] }; if (mq.ks.length > 1) card.d.ks = mq.ks; if (mq.w) card.m = "<p>" + mq.w + "</p>"; }
      }
      rows.push(card);
      ids[id] = 1;
      var r = ankiRec(c, crtDay);
      if (r) { prog[id] = r; if (r.st) withProg++; }
    });
    /* priamo do buildCards nejdeme (už sú vykreslené): len kapitoly */
    var built = buildCards(rows.map(function (r) { return { f: "x", a: "", path: r.path }; }));
    var deck = deckOf(deckName, { ch: built.ch, c: [] }, { src: { type: "anki", file: name } });
    deck.c = rows.map(function (r, i) {
      var c = { i: r.i, k: r.k, c: built.c[i] ? built.c[i].c : -1, f: r.f, a: r.a };
      if (r.cz) c.cz = 1;
      if (r.m) c.m = r.m;
      if (r.it) { c.it = r.it; c.d = r.d; c.d.fx = c.d.o.map(function (x, j) { return /^(všetk|ani jed|žiadn|neplatí ani|platí všetko|all of|none of)/i.test(plain(x)) ? j : -1; }).filter(function (j) { return j >= 0; }); }
      if (r.tg.length) c.tg = r.tg;
      return c;
    });
    var P = {}; P[deck.id] = { cards: prog };
    return { kind: "decks", decks: [deck], prog: withProg ? P : null, progCount: withProg, media: media.map(function (x) { return { deck: deck.id, name: x.name, blob: x.blob }; }),
      fmt: "Anki (" + (files["collection.anki21b"] ? "nový formát" : "starší formát") + ", " + Object.keys(notes).length + " poznámok)" };
  }

  /* ── JSON: Flows kníh, otázky appky, postup knihy, všeobecné pole ─── */
  function cleanCard(c) {
    var o = {};
    for (var k in c) {
      var v = c[k];
      if (typeof v === "string" && /^(f|a|m|e|y|tt)$/.test(k)) v = sanitize(v);
      o[k] = v;
    }
    if (o.d && o.d.w) o.d.w = sanitize(o.d.w);
    if (o.d && o.d.o) o.d.o = o.d.o.map(function (x) { return typeof x === "string" ? sanitize(x) : x; });
    if (o.r) o.r = o.r.map(function (x) { return { k: x.k, t: sanitize(x.t) }; });
    if (o.x && o.x.t) o.x = { t: sanitize(o.x.t), s: o.x.s };
    if (o.p && o.p.s && !/^https?:/i.test(o.p.s)) delete o.p;   // obrázok knihy je relatívny k jej priečinku
    if (o.h && !/^https?:/i.test(o.h)) delete o.h;
    return o;
  }
  function fromBook(D, name) {
    var b = D.book || {};
    var deck = { id: b.slug || newId("d"), name: b.brand || b.title || baseName(name), theme: b.theme || undefined,
      ch: (D.ch || []).map(function (c) { return { n: String(c.n == null ? "" : c.n), t: c.t, s: c.s, u: c.u != null ? c.u : -1 }; }),
      c: (D.c || []).map(cleanCard), src: { type: "kniha", file: name } };
    return { kind: "decks", decks: [deck], fmt: "Flows knihy " + (b.brand || b.slug || "") };
  }
  function fromOtazky(S, name) {
    var path = {}, rows = [];
    (S.temy || []).forEach(function (t) { path[t.n] = [String(t.n) + " " + t.t]; });
    (S.otazky || []).forEach(function (q) {
      rows.push({ id: q.id, f: esc(q.q), path: path[q.tema] || [], mcq: { o: q.o.map(esc), k: q.k, ks: [q.k], w: sanitize(q.w || "") } });
    });
    return { kind: "decks", decks: [deckOf(S.test || baseName(name), buildCards(rows))], fmt: "otázky appky (otazky/*.json)" };
  }
  var GK = {
    f: ["front", "question", "q", "term", "prompt", "otazka", "otázka", "word", "pojem", "Front", "Question"],
    a: ["back", "answer", "a", "definition", "odpoved", "odpoveď", "meaning", "vyznam", "význam", "Back", "Answer"],
    o: ["options", "o", "choices", "moznosti", "možnosti", "answers"],
    k: ["correct", "k", "correctIndex", "answerIndex", "key", "spravna", "správna"],
    w: ["explanation", "w", "why", "vysvetlenie", "zdovodnenie", "zdôvodnenie"],
    c: ["chapter", "tema", "téma", "topic", "deck", "category", "kapitola"],
    t: ["tags", "tg", "stitky", "štítky"]
  };
  function pick(o, keys) { for (var i = 0; i < keys.length; i++) if (o[keys[i]] != null) return o[keys[i]]; return null; }
  function fromObjects(list, name) {
    var rows = [];
    list.forEach(function (o) {
      if (!o || typeof o !== "object") return;
      var f = pick(o, GK.f), a = pick(o, GK.a), opts = pick(o, GK.o), k = pick(o, GK.k), w = pick(o, GK.w), ch = pick(o, GK.c), tg = pick(o, GK.t);
      if (f == null) return;
      var html = function (v) { v = String(v); return /<[a-z][^>]*>/i.test(v) ? sanitize(v) : textHtml(v); };
      var row = { f: html(f), a: a != null && !Array.isArray(a) ? html(a) : "", path: ch != null ? String(ch).split(/\s*(?:::|\/)\s*/) : [], tg: Array.isArray(tg) ? tg : tg ? String(tg).split(/[\s,]+/) : [] };
      if (Array.isArray(opts) && opts.length >= 2) {
        var o2 = opts.map(function (x) { return html(typeof x === "object" ? x.text || x.t || "" : x); }), ks = [];
        opts.forEach(function (x, i) { if (x && typeof x === "object" && (x.correct || x.ok)) ks.push(i); });
        if (!ks.length && k != null) ks = [].concat(k).map(function (x) { return typeof x === "number" ? x : /^[a-h]$/i.test(x) ? x.toLowerCase().charCodeAt(0) - 97 : o2.map(plain).indexOf(plain(x)); });
        if (!ks.length && typeof a === "string") { var ai = o2.map(plain).indexOf(plain(a)); if (ai >= 0) ks = [ai]; }
        ks = ks.filter(function (x) { return x >= 0 && x < o2.length; });
        if (ks.length) row.mcq = { o: o2, k: ks[0], ks: ks, w: w ? html(w) : "" };
      }
      rows.push(row);
    });
    if (!rows.length) throw new Error("JSON neobsahuje karty (čakám polia ako front/back alebo question/answer)");
    return { kind: "decks", decks: [deckOf(baseName(name), buildCards(rows))], fmt: "JSON (zoznam kariet)" };
  }
  function parseJsonObj(obj, name) {
    if (obj && obj.format === "flows") return fromFlows(obj, {}, name);
    if (obj && Array.isArray(obj.c) && (obj.ch || obj.book)) return fromBook(obj, name);
    if (obj && Array.isArray(obj.otazky)) return fromOtazky(obj, name);
    if (obj && obj.cards && !Array.isArray(obj.cards) && (obj.v || obj.set || obj.days)) {
      return { kind: "progress", prog: obj, fmt: "postup z Flows knihy (" + Object.keys(obj.cards).length + " kariet)" };
    }
    var list = Array.isArray(obj) ? obj : obj && (obj.cards || obj.questions || obj.items || obj.flashcards || obj.notes);
    if (Array.isArray(list)) return fromObjects(list, name);
    throw new Error("neznámy tvar JSON");
  }

  /* ── vlastný formát .flows ─────────────────────────────────────────── */
  function fromFlows(obj, mediaFiles, name) {
    var decks = (obj.decks || []).map(function (d) {
      return { id: d.id || newId("d"), name: d.name || "Balík", theme: d.theme, ch: d.ch || [], c: (d.c || []).map(cleanCard), src: d.src || { type: "flows", file: name }, made: d.made };
    });
    var media = [];
    Object.keys(mediaFiles).forEach(function (p) {
      var m = /^media\/([^/]+)\/(.+)$/.exec(p);
      if (m) media.push({ deck: m[1], name: m[2], file: mediaFiles[p] });
    });
    return { kind: "decks", decks: decks, prog: obj.prog || null, progCount: obj.prog ? Object.keys(obj.prog).reduce(function (s, k) { return s + Object.keys(obj.prog[k].cards || {}).length; }, 0) : 0,
      days: obj.days, set: obj.set, media: media, fmt: "Flows (" + decks.length + (decks.length === 1 ? " balík" : decks.length < 5 ? " balíky" : " balíkov") + ")" };
  }
  async function loadMedia(plan) {   // médiá zo zipu sa načítajú až pri uložení
    if (!plan.media) return [];
    var out = [];
    for (var i = 0; i < plan.media.length; i++) {
      var m = plan.media[i];
      if (m.blob) { out.push(m); continue; }
      var b = await m.file.data();
      out.push({ deck: m.deck, name: m.name, blob: new Blob([b], { type: MIME[ext(m.name)] || "application/octet-stream" }) });
    }
    return out;
  }

  /* ── čítanie súboru ────────────────────────────────────────────────── */
  async function read(file) {
    var name = file.name || "subor", e = ext(name), u8 = await bytesOf(file);
    if (isGz(u8)) { u8 = await gunzip(u8); name = name.replace(/\.gz$/i, ""); e = ext(name); }
    if (isZip(u8)) {
      var files = unzip(u8);
      if (files["collection.anki21b"] || files["collection.anki21"] || files["collection.anki2"]) return parseApkg(name, files);
      if (files["flows.json"]) return fromFlows(JSON.parse(TD.decode(await files["flows.json"].data())), files, name);
      if (files["xl/workbook.xml"]) return parseXlsx(name, files);
      /* obyčajný zip: každý podporovaný súbor zvlášť, obrázky k prvému balíku */
      var plans = [], media = [];
      for (var p in files) {
        if (/(^|\/)(__MACOSX|\.)/.test(p)) continue;
        if (isMedia(p)) { media.push({ name: p.split("/").pop(), file: files[p] }); continue; }
        if (!/\.(txt|csv|tsv|md|json|js|xlsx|apkg|colpkg|flows)$/i.test(p)) continue;
        try { plans.push(await read(new File([await files[p].data()], p.split("/").pop()))); } catch (er) {}
      }
      if (!plans.length) throw new Error("v zipe nie je nič, čo sa dá importovať");
      var out = plans[0];
      plans.slice(1).forEach(function (x) { out.decks = out.decks.concat(x.decks || []); out.media = (out.media || []).concat(x.media || []); });
      if (out.kind === "table" && plans.length > 1) out.kind = "decks";
      if (media.length && out.decks && out.decks[0]) out.media = (out.media || []).concat(media.map(function (m) { return { deck: out.decks[0].id, name: m.name, file: m.file }; }));
      out.fmt = (out.fmt || "") + " · zip";
      return out;
    }
    if (u8[0] === 0x53 && TD.decode(u8.subarray(0, 15)) === "SQLite format 3") {   // rozbalený collection.anki2
      return parseApkg(name, { "collection.anki2": { data: function () { return Promise.resolve(u8); } } });
    }
    var text = textOf(u8);
    if (e === "json" || e === "flows" || /^\s*[\[{]/.test(text) && e !== "csv" && e !== "txt" && e !== "tsv") {
      try { return parseJsonObj(JSON.parse(text), name); } catch (er) { if (e === "json" || e === "flows") throw er; }
    }
    var m = /window\.PF_KARTY\s*=\s*/.exec(text);
    if (m) return parseJsonObj(JSON.parse(text.slice(m.index + m[0].length).replace(/;\s*$/, "").trim()), name);
    if (e === "js") throw new Error("JS súbor nie je karty-data.js z Flows knihy");
    return parseText(name, text);
  }

  /* ── export ────────────────────────────────────────────────────────── */
  function strip(d) {
    return { id: d.id, name: d.name, theme: d.theme, ch: d.ch, c: d.c, src: d.src, made: d.made };
  }
  /* opt: { decks, prog: { id: {cards} } | null, media: [{ deck, name, blob }], days, set } → Blob .flows */
  async function exportFlows(opt) {
    var obj = { format: "flows", v: 1, app: "Flows", made: new Date().toISOString(), decks: opt.decks.map(strip) };
    if (opt.prog) obj.prog = opt.prog;
    if (opt.days) obj.days = opt.days;
    if (opt.set) obj.set = opt.set;
    var files = [{ name: "flows.json", data: TE.encode(JSON.stringify(obj)) }];
    for (var i = 0; i < (opt.media || []).length; i++) {
      var m = opt.media[i];
      files.push({ name: "media/" + m.deck + "/" + m.name, data: new Uint8Array(await m.blob.arrayBuffer()) });
    }
    return zip(files);
  }
  /* stránka .html so vloženým súborom .flows (base64): po otvorení ho sama stiahne, funguje aj offline
     opt ako exportFlows + name (názov sťahovaného súboru), color (tlačidlo) → Blob .html */
  async function exportHtml(opt) {
    var ds = opt.decks, name = esc(opt.name), blob = await exportFlows(opt);
    var b64 = await new Promise(function (ok, bad) {
      var r = new FileReader();
      r.onload = function () { ok(r.result.slice(r.result.indexOf(",") + 1)); };
      r.onerror = function () { bad(r.error); };
      r.readAsDataURL(blob);
    });
    var cnt = function (n, a, b, c) { return n.toLocaleString("sk-SK") + " " + (n === 1 ? a : n > 1 && n < 5 ? b : c); };
    var all = 0, top = 0;
    ds.forEach(function (d) { all += d.ch.length; top += d.ch.filter(function (c) { return c.u == null || c.u < 0; }).length; });
    var info = [cnt(ds.reduce(function (s, d) { return s + d.c.length; }, 0), "karta", "karty", "kariet")];
    if (top) info.push(cnt(top, "kapitola", "kapitoly", "kapitol"));
    if (all > top) info.push(cnt(all - top, "podkapitola", "podkapitoly", "podkapitol"));
    var color = /^#[0-9a-f]{6}$/i.test(opt.color || "") ? opt.color : "#7350b8";
    return new Blob(['<!DOCTYPE html>\n<html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n' +
      "<title>Stiahnuť " + name + "</title>\n" +
      "<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;text-align:center;color:#222}\n" +
      "button{font-size:1.1rem;padding:.8rem 1.6rem;border:0;border-radius:.6rem;background:" + color + ";color:#fff;cursor:pointer}\n" +
      "p{color:#555}</style></head><body>\n" +
      "<h1>" + ds.map(function (d) { return esc(d.name); }).join("<br>") + "</h1>\n" +
      "<p>" + info.join(" · ") + "</p>\n" +
      '<p id="s">Sťahujem súbor…</p>\n' +
      '<button id="b" data-n="' + name + '">Stiahnuť ' + name + "</button>\n" +
      "<p>Potom ho otvor vo Flows cez ⤓ (import).</p>\n" +
      '<script type="text/plain" id="d">', b64, "</script>\n<script>\n" +
      "function dl(){var s=atob(document.getElementById('d').textContent),t=new Uint8Array(s.length),b=document.getElementById('b');\n" +
      "for(var i=0;i<s.length;i++)t[i]=s.charCodeAt(i);\n" +
      "var u=URL.createObjectURL(new Blob([t],{type:'application/octet-stream'}));\n" +
      "var a=document.createElement('a');a.href=u;a.download=b.dataset.n;document.body.appendChild(a);a.click();a.remove();\n" +
      "setTimeout(function(){URL.revokeObjectURL(u)},4000);\n" +
      "document.getElementById('s').textContent='Hotovo – ak sa sťahovanie nespustilo, klikni na tlačidlo.';}\n" +
      "document.getElementById('b').onclick=dl;window.addEventListener('load',dl);\n" +
      "</script></body></html>\n"], { type: "text/html;charset=utf-8" });
  }
  function chPath(d, ci) {
    var p = [];
    for (var g = 0; ci >= 0 && ci < d.ch.length && g < 50; g++) { var c = d.ch[ci]; p.unshift((c.n ? c.n + " " : "") + c.t); ci = c.u != null ? c.u : -1; }
    return p;
  }
  function cardText(c) {   // test → otázka s možnosťami, správna a vysvetlenie na zadnej strane
    if (c.it === "abc" && c.d) {
      var ks = keysOf(c);
      return { f: c.f + "<br><br>" + c.d.o.map(function (o, i) { return "<b>" + String.fromCharCode(65 + i) + ")</b> " + o; }).join("<br>"),
        a: (ks.length ? ks.map(function (k) { return "<b>" + String.fromCharCode(65 + k) + ")</b> " + c.d.o[k]; }).join("<br>") : c.d.mc ? "(žiadna z možností nie je správna)" : "(správna odpoveď chýba)") + (c.d.w ? "<br><br>" + c.d.w : "") };
    }
    return { f: c.f, a: (c.a || "") + (c.m ? "<br>" + c.m : "") };
  }
  /* .txt pre Anki: Súbor → Importovať; balík a kapitoly ako Balík::Kapitola::Podkapitola */
  function exportAnkiTxt(decks) {
    var cell = function (s) { s = String(s || "").replace(/\r?\n/g, "<br>"); return /[\t"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var out = ["#separator:tab", "#html:true", "#notetype:Basic", "#deck column:3", "#tags column:4"];
    decks.forEach(function (d) {
      d.c.forEach(function (c) {
        var t = cardText(c), deck = [d.name].concat(chPath(d, c.c)).map(function (x) { return String(x).replace(/::/g, ":"); }).join("::");
        out.push([cell(t.f), cell(t.a), cell(deck), cell((c.tg || []).join(" "))].join("\t"));
      });
    });
    return new Blob([out.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
  }
  function exportCsv(decks) {
    var cell = function (s) { s = plain(String(s || "").replace(/<br\s*\/?>/gi, "\n")); return '"' + s.replace(/"/g, '""') + '"'; };
    var out = ["\ufeff" + ["Balík", "Kapitola", "Otázka", "Odpoveď", "Štítky"].map(cell).join(";")];
    decks.forEach(function (d) {
      d.c.forEach(function (c) { var t = cardText(c); out.push([d.name, chPath(d, c.c).join(" / "), t.f, t.a, (c.tg || []).join(" ")].map(cell).join(";")); });
    });
    return new Blob([out.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
  }
  /* rovnaký tvar ako assets/karty/karty-data.js kníh (window.PF_KARTY) */
  function exportBook(d) {
    var D = { book: { slug: d.id, brand: d.name, theme: d.theme || "" }, ch: d.ch.map(function (c) { return { n: c.n, t: c.t, s: c.s, u: c.u }; }), c: d.c };
    return new Blob([JSON.stringify(D)], { type: "application/json" });
  }

  root.FLOWS_IO = {
    read: read, fromTable: fromTable, loadMedia: loadMedia, ROLE_NAMES: ROLE_NAMES,
    exportFlows: exportFlows, exportHtml: exportHtml, exportAnkiTxt: exportAnkiTxt, exportCsv: exportCsv, exportBook: exportBook,
    sanitize: sanitize, plain: plain, esc: esc, textHtml: textHtml, cloze: cloze, clozeNums: clozeNums, hasCloze: hasCloze,
    kindOf: kindOf, idOf: idOf, newId: newId, chPath: chPath, buildCards: buildCards,
    keyIndex: keyIndex, fillKeys: fillKeys, abcify: abcify, abcAble: abcAble, hasKey: hasKey, keysOf: keysOf,
    _sqlite: sqlite, _unzip: unzip, _zip: zip   // pre skúšky
  };
})(window);
