# FLOWS – všeobecná appka na kartičky s importom z Anki

**Online: https://ephafy.github.io/flows/** (dá sa nainštalovať ako appka, funguje offline) · zmeny tam nahrá dvojklik na `zverejnit.cmd`

Alebo lokálne: otvor `index.html` (stačí dvojklik; cez http/https funguje aj offline a dá sa nainštalovať na plochu). Bez
knižníc, bez buildu: všetko je v prehliadači (IndexedDB).

## Aktualizácia appky

Nainštalovaná appka hľadá novú verziu pri otvorení, pri návrate do nej a každú hodinu. Keď ju stiahne, ukáže hore
„Je nová verzia Flows – Obnoviť“ (postup sa pred obnovením uloží). Po zverejnení treba počkať, kým ju GitHub Pages zostaví.

## Lokálny server a PWA

`spusti-flows.cmd` (dvojklik) spustí skrytý server `serve.js` a otvorí **http://localhost:8484**. V Chrome/Edge potom
ikona „Inštalovať“ v adresnom riadku → Flows ako appka na ploche (offline; server treba len na inštaláciu a novú verziu).

- ručne: `node serve.js` (`--port 8484`, `--lan` = aj pre mobil na tej istej Wi-Fi, tam však bez https nejde inštalácia)
- spúšťať pri prihlásení: skopíruj `flows-server.vbs` do priečinka **Po spustení** (Win+R → `shell:startup`); zrušenie = zmaž ho odtiaľ
- balíky sú viazané na adresu: čo je v appke otvorenej zo súboru (`file:///…`), na localhoste nie je. Preto `index.html`
  otvorený zo súboru sa sám prepne na localhost, ak beží server (`assets/js/flows-prenos.js`). Prvýkrát cestou prenesie
  celú zálohu (balíky, postup, obrázky, nastavenia) cez `serve.js` → `prenos.html`, potom už len presmeruje.
  Ručne to ide aj cez Export/Import `.flows`.

- **Vľavo menu**: balík → kapitoly → podkapitoly (strom). Ťuknutie na názov = učíš sa len to; začiarkávanie kombinuje
  viac balíkov a kapitol naraz; kombináciu ulož ako **Výber** (napr. „Skúška piatok“). Pri každom riadku počty ako v Anki:
  modrá nové · červená učia sa · zelená na opakovanie. Hľadanie nájde balík, kapitolu aj karty (Enter = karty do kanála).
- **V strede Flows** ako v knihách: rolovanie po karte, ťuknutie ukáže odpoveď, vpravo Neviem/Ťažké/Viem/Ľahké
  (hodnotenie kartu neposunie – dá sa zapnúť). **Skúšať** = opakovanie v odstupoch (SM-2 ako v Anki, alebo FSRS v Nastaveniach),
  **Učiť** = výber po poradí, chyby sa zopakujú na konci kapitoly, miesto sa pamätá.
- **Typy kariet**: otázka–odpoveď, test a–h (aj viac správnych, vysvetlenie), doplňovačka `{{c1::…}}`, obrázky a zvuk.
- **Gestá ako v knihách**: dvojklik na kartu ju ohodnotí bez odkrytia odpovede (ľavá polovica = Neviem, pravá = Viem,
  mení sa v Nastaveniach); podržanie otvorí kruhovú ponuku všetkých 4 hodnotení (potiahni na ikonu a pusť, alebo pusť a ťukni).
- **iPhone/iPad**: stránka sa neodpruží za okraj, nepriblíži dvojklikom ani štipnutím a nezväčší pri ťuknutí do poľa
  (`body` je `position:fixed`, `touch-action:pan-x pan-y`, `overscroll-behavior:none`, polia ≥ 16 px).
- Na mobile je menu vľavo od kanála (potiahni doprava alebo ☰), na počítači stále vidno oboje.
- Klávesy: ↑ ↓ (j k) · medzera/Enter odpoveď · 1–4 hodnotenie (pri teste výber možnosti) · E úprava karty · Esc.

## Import (⤓ alebo pretiahni súbor do okna)

| súbor | čo sa z neho vezme |
|---|---|
| `.apkg` `.colpkg` (Anki) | starý aj nový formát (zstd), šablóny, doplňovačky, obrázky, zvuk; podbalíky = kapitoly; voliteľne **postup** (interval, ľahkosť, FSRS, pozastavené) |
| `.flows` | vlastný formát – balíky, kapitoly, obrázky, voliteľne postup aj celá záloha (nastavenia, výbery, štatistika) |
| `.txt` `.csv` `.tsv` | tabuľka (oddeľovač sa zistí sám, hlavičky exportu Anki `#separator`, `#deck column`…); pred importom sa dajú prestaviť stĺpce (predná, zadná, doplnok, kapitola, štítky, možnosti testu, správna, vysvetlenie) |
| `.txt` `.md` (text) | `otázka::odpoveď`, `a:::b` (obojsmerne), `otázka` / `?` / `odpoveď`, `Q:`/`A:`, `pojem – význam`, bloky oddelené prázdnym riadkom, testy `a)…d)` so správnou `*`/`✓`/`Správne: b` a `Vysvetlenie:`; nadpisy `#`, `##` = kapitoly |
| `.xlsx` | každý hárok = kapitola |
| `.json` `.js` | Flows kníh (`assets/karty/karty-data.js` = `window.PF_KARTY`), otázky appky (`otazky/*.json`), **postup z knihy** (export z Nastavení Flows knihy), pole `{front, back}` / `{question, answer, options, correct}` |
| `.zip` | ktorékoľvek z vyššie (aj viac naraz) + obrázky |

Testové otázky schované v obyčajných kartách (predná „A) … B) …“, zadná „✅ D) …“) sa samy premenia na klikací test a–d
(napr. balík CHIAR z Anki).

### Test ABCD z čohokoľvek (`FLOWS_IO.abcify`)

Názvy súborov v zátvorkách sú skúšobné súbory (nie sú súčasťou repozitára).

- **Správna podľa značiek**: zadná strana „✅ D) …“, „Správne: B“, alebo pri každej možnosti „✓ a) …“ / „✗ b) …“
  s vlastným vysvetlením (zloží sa do „Ostatné možnosti: • … – …“), aj vykreslené `<div class="o ok">` (`anki_import.txt`).
- **Anki s poľami testu** (Otázka / Možnosti alebo A, B, C… / Riešenie / Vysvetlenie) sa berie rovno z polí, bez šablóny
  (`patofyziologia-testy.apkg`).
- **Quizlet** s vlastným oddeľovačom kariet (`###`, `;;`, `;`…) a pojem/význam cez tabulátor alebo čiarku (`quizlet.txt`).
- **Test bez kľúča** (prázdna zadná strana, `PATFYZ 3ZS2.apkg`) ostane testom s `d.k = -1`; správna sa doplní z rovnakej
  otázky v inom balíku (test s kľúčom aj karta otázka → odpoveď), inak ju pri učení vyberieš a uložíš („✓ „B“ je správna“).
- **Otázka → odpoveď na test** (zaškrtávatko pri importe – predvolene vypnuté, alebo ⋯ pri balíku → „Prerobiť na test ABCD“): krátke odpovede
  (≤ 180 znakov, max. 2 riadky). Možnosti: 1. rovnaká otázka už je testom inde → jej možnosti a vysvetlenie (kľúč sa musí
  zhodovať), 2. inak nesprávne z odpovedí iných kariet – rovnaký druh (číslo, %, ión, áno/nie), dĺžka a gramatický tvar,
  príbuzná téma otázky, tá istá kapitola, plus protiklad správnej (zvyšuje ↔ znižuje, hyper ↔ hypo, je ↔ nie je…);
  takéto karty majú `d.gen = 1` a v karte je poznámka. Poznámka za odpoveďou „⚠ sporné“ ide do vysvetlenia.
- Porovnanie otázok a možností ignoruje diakritiku, medzery, interpunkciu, číslovanie a poznámky v zátvorkách;
  „všetky uvedené“ = „oboma … pod a aj b“.
- Pri importe viacerých súborov naraz sa najprv načítajú všetky, takže sa doplnia navzájom; po uložení sa testy bez kľúča
  dopĺňajú v celej knižnici.

## Export (⤒)

`.flows` (s postupom alebo bez, s obrázkami, celá záloha) · **HTML → FLOWS** (`.html` na poslanie: po otvorení hneď
stiahne vložený `.flows`, aj offline; postup predvolene nepribalí) · `.txt` pre Anki (Súbor → Importovať; kapitoly ako podbalíky)
· `.csv` (Excel) · `.json` v tvare Flows kníh (`window.PF_KARTY`).

## Súbory

```
zverejnit.cmd / zverejnit.js  dvojklik = commit + push na GitHub (sám zvýši VERSION v service workeri), počká na Pages
serve.js                      lokálny server (node, bez knižníc) · spusti-flows.cmd, flows-server.vbs = spúšťače
index.html                    appka (ľavé menu, kanál, dialóg)
assets/js/flows-app.js        rozhranie: výber, fronty Skúšať/Učiť, hodnotenie, editor balíka a karty, import/export dialógy
assets/js/flows-io.js         formáty: ZIP, čítačka SQLite (Anki), protobuf, text/CSV/MD/XLSX/JSON, .flows, export
assets/js/flows-store.js      IndexedDB: decks, prog, media, kv
assets/js/karty-sm2.js        ┐
assets/js/karty-fsrs.js       ├ NEMENIŤ TU – kópia z KNIHY-CORE/core/assets/js (rovnaký plánovač a pozadia ako knihy)
assets/js/karty-art.js        ┘
assets/js/vendor/fzstd.js     zstd (MIT) – načíta sa len pri novom formáte Anki
assets/styles/flows.css       vzhľad (karta = rovnaké triedy kt-* ako karty.css kníh)
service-worker.js             offline; pri zmene súborov zvýš VERSION
```

## Prepojenie s knihami (neskôr)

Zámerne rovnaký dátový model ako Flows v knihách (KNIHY-CORE), aby sa knihy dali napojiť s minimom úprav:

- **Karta** je presne karta z `window.PF_KARTY.c` (`i, k, f, a, m, c, s, it, d, r, e, x…`); balík = `{ book, ch, c }` →
  `karty-data.js` knihy sa dá importovať bez prevodu (id balíka = `slug` knihy, opätovný import = aktualizácia s postupom).
- **Postup** je ten istý záznam plánovača (`st, step, e, ivl, reps, lapses, last, due, s, d`) pod id karty a
  `days` = `{ n, r, ok }` ako `S.days` v knihách; export postupu z knihy sa dá rovno načítať.
- Plánovač a pozadia kariet sú tie isté súbory (`karty-sm2.js`, `karty-fsrs.js`, `karty-art.js`), test a–d je typ `abc`
  (`d: { o, k, w, fx }`, navyše `ks` pre viac správnych a `mc: 1` = správnych 0 až všetky – vždy sa vyhodnocuje tlačidlom, prázdne `ks` = „žiadna nie je správna“; v editore karty prepínač „0 až všetky“), kapitola má navyše `u` (nadradená kapitola).
- Navyše oproti knihám: `cz` (doplňovačka – odpoveď nahradí otázku), `zt`/`zg` (zdroj a skupina doplňovačky z editora),
  `tg` (štítky), `sus` v zázname postupu (pozastavená), v teste `d.k = -1` (kľúč chýba – otázka sa správa ako 0 až všetky: vyhodnotí sa tlačidlom aj bez označenia a voľba, aj „žiadna“, sa dá uložiť ako kľúč) a `d.gen` (nesprávne možnosti
  vybrala appka).

Interaktívne karty kníh (`zor`, `pri`, `roz`, `dop`, `num`, `obr`, reakcie) sa tu zatiaľ ukazujú ako otázka–odpoveď (`f`/`a`/`m`).

## Licencie a upozornenie

- Systém kartičiek (`karty-*.js`): MIT, `assets/js/karty-LICENSE.txt`.
- fzstd: MIT, `assets/js/vendor/fzstd-LICENSE.txt`.
- Písmo Source Serif 4: SIL OFL 1.1, `assets/fonts/OFL.txt`.

Flows nie je spojený s aplikáciou Anki ani s jej autormi. Anki je ochranná známka svojho vlastníka.

## Skúška

`node ../KNIHY-CORE/dev/browse.js index.html --shot out.png` (počítač) · `… --mobile --w 390 --h 844` (mobil).
V konzole stránky je `window.FLOWS` (importFile, commit, state, mark…) na skúšky.
