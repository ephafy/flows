#!/usr/bin/env node
/* ══════════════════════════════════════════════════════════════════════════
   zverejnit.js — nahrá zmeny na GitHub (ephafy/flows) → https://ephafy.github.io/flows/

     node zverejnit.js ["popis zmeny"]      (alebo dvojklik na zverejnit.cmd)

   1. ak sa zmenili súbory appky a VERSION v service-worker.js nie je zvýšená, zvýši ju
      (inak by nainštalovaná appka novú verziu nestiahla)
   2. commit všetkého (okrem .gitignore), stiahne prípadné zmeny z GitHubu, push
   3. počká, kým GitHub Pages stránku zostaví (ak je nainštalované gh)
   ══════════════════════════════════════════════════════════════════════════ */
"use strict";
const { execSync, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

process.chdir(__dirname);
const URL = "https://ephafy.github.io/flows/";
const git = (args, quiet) => {
  const r = spawnSync("git", args, { encoding: "utf8" });
  if (r.status !== 0 && !quiet) throw new Error("git " + args.join(" ") + "\n" + (r.stderr || r.stdout));
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
};
const fail = (m) => { console.log("\n✗ " + m); process.exit(1); };

try { git(["rev-parse", "--git-dir"]); } catch (e) { fail("Tento priečinok nie je git repozitár."); }

/* 1. zmenené súbory */
const changed = spawnSync("git", ["-c", "core.quotepath=off", "status", "--porcelain", "-uall"], { encoding: "utf8" }).stdout.split(/\r?\n/).filter(Boolean).map((l) => l.slice(3).replace(/^"|"$/g, "").split(" -> ").pop());
if (!changed.length) {
  console.log("Žiadne nové zmeny.");
} else {
  console.log("Zmenené súbory:\n  " + changed.join("\n  "));

  /* 2. VERSION v service workeri */
  const appFile = (f) => f === "index.html" || f === "manifest.json" || f.startsWith("assets/");
  const swDiff = git(["diff", "HEAD", "--", "service-worker.js"], true).out;
  if (changed.some(appFile) && !/^\+const VERSION/m.test(swDiff)) {
    const sw = fs.readFileSync("service-worker.js", "utf8");
    const m = /const VERSION = "(\d+)";/.exec(sw);
    if (m) {
      const v = String(+m[1] + 1);
      fs.writeFileSync("service-worker.js", sw.replace(m[0], 'const VERSION = "' + v + '";'));
      console.log("Verzia appky (service worker): " + m[1] + " → " + v);
    }
  }
  /* nové súbory v assets/, ktoré service worker nepozná, by offline chýbali */
  const sw = fs.readFileSync("service-worker.js", "utf8");
  changed.filter((f) => f.startsWith("assets/") && /\.(js|css|woff2|png|svg)$/.test(f) && fs.existsSync(f) && !sw.includes('"' + f + '"'))
    .forEach((f) => console.log("  ⚠ " + f + " nie je v zozname FILES v service-worker.js (offline by chýbal)"));

  /* 3. commit */
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  const msg = process.argv.slice(2).join(" ").trim() ||
    "Aktualizácia " + p(d.getDate()) + "." + p(d.getMonth() + 1) + "." + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  git(["add", "-A"]);
  git(["commit", "-q", "-m", msg]);
  console.log("Uložené: " + msg);
}

/* 4. zmeny z GitHubu (napr. nahraté cez web) + push */
console.log("Sťahujem zmeny z GitHubu…");
const pull = git(["pull", "--rebase", "-q", "origin", "main"], true);
if (!pull.ok) {
  git(["rebase", "--abort"], true);
  fail("Na GitHube sú zmeny, ktoré sa bijú s tvojimi (rovnaké riadky).\n  Nič sa nenahralo, tvoje súbory ostali, ako boli. Treba to zlúčiť ručne.\n\n" + pull.err);
}
const ahead = git(["rev-list", "--count", "origin/main..HEAD"], true).out;
if (ahead === "0") { console.log("\n✓ GitHub je aktuálny: " + URL); process.exit(0); }
console.log("Nahrávam na GitHub…");
const push = git(["push", "-q", "origin", "main"], true);
if (!push.ok) fail("Push zlyhal:\n" + push.err);
const sha = git(["rev-parse", "HEAD"]).out;
console.log("✓ Nahraté (" + sha.slice(0, 7) + ").");

/* 5. počkať na GitHub Pages */
let hasGh = true;
try { execSync("gh --version", { stdio: "ignore" }); } catch (e) { hasGh = false; }
if (!hasGh) { console.log("Stránka sa obnoví asi do minúty: " + URL); process.exit(0); }
process.stdout.write("Čakám, kým GitHub zostaví stránku");
const t0 = Date.now();
(function wait() {
  let s = "";
  const r = spawnSync("gh", ["api", "repos/ephafy/flows/pages/builds/latest", "--jq", '.status + " " + .commit'], { encoding: "utf8" });
  if (r.status === 0) s = (r.stdout || "").trim();
  const [st, c] = s.split(" ");
  if (c === sha && st === "built") { console.log("\n✓ Hotovo, online: " + URL); return; }
  if (c === sha && st === "errored") { console.log("\n✗ GitHub Pages hlási chybu pri zostavení – pozri github.com/ephafy/flows/actions"); process.exitCode = 1; return; }
  if (Date.now() - t0 > 180000) { console.log("\nTrvá to dlhšie, stránka sa obnoví čoskoro: " + URL); return; }
  process.stdout.write(".");
  setTimeout(wait, 5000);
})();
