#!/usr/bin/env node
/* ══════════════════════════════════════════════════════════════════════════
   serve.js — lokálny server pre Flows (bez knižníc)

     node serve.js [--port 8484] [--lan]

   http://localhost:8484  → otvor v Chrome/Edge a nainštaluj (ikona v adresnom riadku „Inštalovať“).
   localhost je pre prehliadač bezpečný pôvod, takže beží service worker a appka funguje aj offline –
   nainštalovaná PWA sa spustí aj keď server nebeží (súbory má vo vyrovnávacej pamäti), server treba len
   na inštaláciu a na stiahnutie novej verzie.
   --lan  počúva aj na sieti (mobil na tej istej Wi-Fi: http://<IP počítača>:8484 – bez https sa tam
          appka nenainštaluje ako PWA, ale funguje).
   ══════════════════════════════════════════════════════════════════════════ */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const PORT = parseInt(opt("--port", process.env.PORT || "8484"), 10);
const HOST = argv.includes("--lan") ? "0.0.0.0" : "127.0.0.1";
const ROOT = __dirname;

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
  ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".apkg": "application/octet-stream", ".flows": "application/octet-stream"
};

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (p.endsWith("/")) p += "index.html";
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403); return res.end(); }
  if (/[\\/]\./.test(path.relative(ROOT, file))) { res.writeHead(404); return res.end(); }   // skryté súbory nie
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("nenájdené"); }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Content-Length": st.size,
      /* service worker a manifest vždy čerstvé, aby sa nová verzia appky prejavila hneď */
      "Cache-Control": /service-worker\.js$|manifest\.json$|\.html$/.test(file) ? "no-cache" : "max-age=0, must-revalidate",
      "Service-Worker-Allowed": "/"
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") { console.log("Flows už beží na http://localhost:" + PORT); process.exit(0); }
  throw e;
});
server.listen(PORT, HOST, () => {
  console.log("Flows beží:  http://localhost:" + PORT);
  if (HOST === "0.0.0.0") {
    Object.values(os.networkInterfaces()).flat().filter((x) => x && x.family === "IPv4" && !x.internal)
      .forEach((x) => console.log("  na sieti:  http://" + x.address + ":" + PORT));
  }
  console.log("Zastavenie: Ctrl+C");
});
