# FLOWS – všeobecná appka na kartičky s importom z Anki

Otvor `index.html` (stačí dvojklik; cez http/https funguje aj offline a dá sa nainštalovať na plochu). Bez servera, bez
knižníc, bez buildu: všetko je v prehliadači (IndexedDB).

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

## Export (⤒)

`.flows` (s postupom alebo bez, s obrázkami, celá záloha) · `.txt` pre Anki (Súbor → Importovať; kapitoly ako podbalíky)
· `.csv` (Excel) · `.json` v tvare Flows kníh (`window.PF_KARTY`).

## Súbory

```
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
  (`d: { o, k, w, fx }`, navyše `ks` pre viac správnych), kapitola má navyše `u` (nadradená kapitola).
- Navyše oproti knihám: `cz` (doplňovačka – odpoveď nahradí otázku), `zt`/`zg` (zdroj a skupina doplňovačky z editora),
  `tg` (štítky), `sus` v zázname postupu (pozastavená).

Interaktívne karty kníh (`zor`, `pri`, `roz`, `dop`, `num`, `obr`, reakcie) sa tu zatiaľ ukazujú ako otázka–odpoveď (`f`/`a`/`m`).

## Licencie a upozornenie

- Systém kartičiek (`karty-*.js`): MIT, `assets/js/karty-LICENSE.txt`.
- fzstd: MIT, `assets/js/vendor/fzstd-LICENSE.txt`.
- Písmo Source Serif 4: SIL OFL 1.1, `assets/fonts/OFL.txt`.

Flows nie je spojený s aplikáciou Anki ani s jej autormi. Anki je ochranná známka svojho vlastníka.

## Skúška

`node ../KNIHY-CORE/dev/browse.js index.html --shot out.png` (počítač) · `… --mobile --w 390 --h 844` (mobil).
V konzole stránky je `window.FLOWS` (importFile, commit, state, mark…) na skúšky.
