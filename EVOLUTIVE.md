# Evolutive — punti di miglioramento raccolti durante i run

Registro vivo: ogni voce nasce da un'osservazione concreta durante un run
(con data e log di riferimento), non da ipotesi. Stato: `PROPOSTA` →
`APPROVATA` (dal PO) → `FATTA` (con riferimento al commit/decisione D#).
Le decisioni architetturali restano in DECISIONI.md; qui solo la coda di lavoro.

## Run 2026-12-03 (run-2026-12-03-12-42, headed, 34 portali)

### E1 — Crash non-BlockedError in collectListings perde il run e non salva i parziali · FATTA (03/12)
- **Evidenza**: `logs/run-2026-12-03-12-42/flatsearch.log` — `page.evaluate: TypeError:
  Cannot read properties of null (reading 'innerText')` in `flatsearch/adapter.mjs:130`
  (`document.body.innerText` con body null, pagina non renderizzata). Exit 1 dopo 1.1 min,
  47 annunci raccolti ma persi: in `core/runner.mjs` il catch di `collectListings` gestisce
  solo `BlockedError`, ogni altro errore viene rilanciato senza `save()`.
- **Proposta**: (a) rendere l'evaluate difensivo (`document.body?.innerText || ''`);
  (b) nel runner, su errore non-blocco in raccolta, salvare comunque le card/annunci già
  ottenuti e uscire con codice errore pulito (niente uncaught exception), così `--resume`
  può riprendere. Vale per tutti gli adapter, non solo flatsearch.
- **Impatto**: medio-alto — un body null transitorio costa l'intero run del portale.
- **Fix**: `core/runner.mjs` — catch non-blocco in raccolta: save() dei parziali,
  `process.exitCode=1`, return pulito, campo `error` nel summary (finally invariato).
  `flatsearch/adapter.mjs` — `document.body?.innerText || ''` nell'evaluate. Audit:
  gli altri 6 adapter sospetti erano già null-safe (`norm(document.body && …)`).
  Test: `test-collect-crash.mjs` (9 casi).

### E2 — Race read-modify-write su core/portal-health.json con parallelismo 8 · FATTA (03/12)
- **Evidenza**: `core/health.mjs` (`recordBlock`/`recordSuccess` = load → modify → write,
  nessun lock) chiamato da 8 scraper in parallelo (`run-all.mjs` PARALLEL=8). Blocchi/
  successi simultanei possono sovrascriversi: cooldown o `lastSuccessAt` persi.
- **Proposta**: scrittura atomica (tmp+rename) + retry su merge, oppure lock file
  (es. `proper-lockfile` o mkdir-lock), oppure serializzare gli aggiornamenti via un
  piccolo processo/append-only log per eventi con stato derivato.
- **Impatto**: medio — il cooldown è la protezione anti-ban (D4); perderne uno significa
  ritentare un portale bloccato.
- **Fix**: nuovo `core/json-store.mjs` — `updateJson` (lock mkdir + backoff, takeover
  stale >60s via rename atomico, rilettura dopo il lock, tmp+rename) usato da
  `core/health.mjs` (recordBlock/recordSuccess). Test: `test-json-store.mjs` (19 casi),
  `test-health.mjs` esteso (13 casi).

### E3 — ID health disallineato: 'immobiliare' vs 'immobiliare.it' · FATTA (03/12)
- **Evidenza**: `immobiliare.it/scrape.mjs:69` usa `HEALTH_ID = 'immobiliare'` mentre
  `run-all.mjs` e gli altri adapter usano il nome cartella come id. In
  `core/portal-health.json` la chiave è `immobiliare`: il controllo cooldown di
  `run-all.mjs` (`inCooldown('immobiliare.it')`) non la vede → doppio check incoerente
  (oggi innocuo perché lo scrape ricontrolla, ma il report `skippedCooldown` mente).
- **Proposta**: migrare la chiave a `immobiliare.it` (con alias in lettura per lo storico)
  e usare ovunque `adapter.id` = nome cartella; test in `test-health.mjs`.
- **Impatto**: basso — igiene dati, report accurati.
- **Fix**: `canonId('immobiliare')→'immobiliare.it'` in tutti gli ingressi di
  `core/health.mjs` + migrazione pigra persistita sotto lock; chiave migrata anche nel
  file reale `core/portal-health.json` (storico events intatto, append-only). Il vecchio
  chiamante `immobiliare.it/scrape.mjs` converge senza modifiche.

### E4 — `newAds` nei run-summary misura il delta del resume, non i veri nuovi · FATTA (03/12)
- **Evidenza**: `logs/run-2026-11-24-16-45/report.json` — `newAds == ads` per tutti i 34
  portali (mitula 200/200, idealista 81/81…). In `core/runner.mjs:275`
  `newAds = ads.length - adsAtStart`: senza `--resume` è sempre uguale al totale.
  Il vero "nuovo vs già visto" esiste solo nel ledger, calcolato dopo in `build-site.mjs`.
- **Proposta**: rinominare il campo in `raccoltiNelRun` (o calcolare i nuovi confrontando
  gli id con `ledger.json` a fine run) e far propagare il diff del ledger
  (`+nuovi, ribassati, spariti`) nel `report.json` di `run-all.mjs`, oggi assente.
- **Impatto**: medio — il report del run sovrastima sistematicamente le novità; decisions
  operative (contattare privati) si basano su numeri falsati.
- **Fix**: `run-all.mjs` dopo build-site (prima di validate) arricchisce `report.json`
  con il blocco `ledger: {data, unici, nuovi, ribassati, spariti, guardAttivo}`
  dall'ultima voce di `ledger.runs`. `newAds` per-portale resta (lo usa
  `facebook/scrape.mjs`) ma è documentato come delta-run.
- **Validazione live** (`logs/run-2026-12-03-14-03/report.json`): blocco
  `ledger: {data, unici: 315, nuovi: 0, ribassati: 0, spariti: 470, guardAttivo: true}`
  presente e coerente.

### E5 — Lettura log: mojibake solo lato reader, file sane · CHIUSA (non è un bug)
- **Evidenza**: `logs/run-2026-12-03-12-42/*.log` letti con `Get-Content` di Windows
  PowerShell 5.1 (default ANSI) mostrano `âœ“`/`â‚¬`; con `-Encoding UTF8` gli stessi file
  sono corretti (`✓ Bologna — 145000 €`). I log scritti dal runner sono UTF-8 validi.
- **Azione**: nessuna sul codice. Promemoria diagnostico: leggere i log con
  `Get-Content -Encoding UTF8` (o `rg`, che gestisce UTF-8 da solo).

### E6 — Nominatim: 8 scraper in parallelo violano la policy 1 req/s globale · FATTA (03/12)
- **Evidenza**: `core/enrich.mjs` (`geocodeAds`) serializza le richieste a 1,1 s **dentro**
  un processo, ma `run-all.mjs` lancia 8 scraper in parallelo: nella fase di arricchimento
  (code lunghe: idealista 97, wikicasa 79, mitula/trovit 200) le richieste aggregate a
  Nominatim possono arrivare a ~7/s, contro la policy pubblica di 1 req/s per utente/IP.
  Il commento in `core/geocode-nominatim.mjs` dichiara la policy ma nessun meccanismo
  cross-processo la impone.
- **Proposta**: mutex/lock cross-processo (lock file con timestamps) o un piccolo servizio
  locale di geocoding con coda condivisa; in alternativa una cache persistente delle query
  Nominatim (indirizzo → coordinate) che abbatta drasticamente le richieste ripetute tra
  run e portali (stesso immobile visto da più fonti).
- **Impatto**: alto (policy/etica D4) — rischio di ban IP da OSM che colpirebbe tutti i
  portali insieme; la cache ridurrebbe anche i tempi dei run.
- **Fix**: nuovo `core/nominatim.mjs` — cache persistente `core/nominatim-cache.json`
  (query normalizzata, TTL 30gg, anche array vuoti; hit = zero richieste) + token di
  rate-limit globale su `core/nominatim-rate.json` (1100ms minimi cross-processo,
  riservato sotto lock). `core/enrich.mjs` delega solo il trasporto; filtri invariati.
  Nota: `core/geocode-nominatim.mjs` (CLI standalone) non usa ancora il trasporto
  condiviso — coda futura minore.

### E7 — Cache POI condivisa: stessa race di E2 + refresh concorrenti · FATTA (03/12)
- **Evidenza**: `core/poi.mjs` (`ensurePois`) legge/scrive `core/poi-cache.json` senza lock;
  con 8 scraper che finiscono insieme, due processi possono scaricare da Overpass in
  parallelo (cache scaduta) e sovrascriversi. Oggi il TTL lungo rende l'evento raro.
- **Proposta**: stessa soluzione di E2 (scrittura atomica + lock); `--refresh-poi`
  andrebbe eseguito una volta sola a monte del run, non per-portale.
- **Impatto**: basso-medio — richieste duplicate a Overpass e scritture perse.
- **Fix**: `core/poi.mjs` `ensurePois` — fast-path senza lock; cache scaduta →
  `withFileLockAsync` (timeout 12 min) con rilettura dopo il lock (il secondo processo
  usa la cache del primo, niente doppio Overpass). Heartbeat mtime del lock ogni 20s
  durante il fetch + staleMs 120s (fix del judge: evita takeover di un download
  legittimo >60s). Scrittura atomica.

### E8 — immobiliaresanlazzaro: 55+ dettagli aperti quasi tutti fuori target · VALIDATO live (03/12)
- **Evidenza**: `logs/run-2026-12-03-12-42/immobiliaresanlazzaro.log` — annunci da 349k,
  390k, 650k, 800k € aperti uno a uno e scartati solo nel dettaglio ("fuori target").
  L'adapter (`immobiliaresanlazzaro/adapter.mjs`, `collectListings`) raccoglie solo gli
  href senza leggere il prezzo dalla card, e il commento dice "senza filtri prezzo: più
  pagine, tutte da visitare". Nel run precedente: 10,4 min per 0 annunci utili.
- **Proposta**: pre-filtro prezzo/mq sulla card in listing (come fa flatsearch) prima di
  accodare il dettaglio; verificare se il sito supporta parametri prezzo nell'URL di
  ricerca. Riduce pagine visitate (coerente con D4) e tempo run.
- **Impatto**: medio — ~10 min/run e decine di pagine risparmiate su un portale avaro.
- **Fix**: `immobiliaresanlazzaro/adapter.mjs` — l'evaluate della listing risale al
  contenitore card con '€' (max 6 livelli) e legge il prezzo con `parsePrice` esistente;
  scarta solo se leggibile e >160k (fail-closed: illeggibile → passa al dettaglio).
  Stop paginazione corretto: `!sawLinks` invece di `added===0` (una pagina tutta fuori
  prezzo non tronca più la raccolta). **Limite**: struttura card non verificata da probe
  (archivio assente) → da confermare al prossimo run live; se il contenitore non contiene
  il prezzo il comportamento resta quello vecchio, nessun danno.
- **Validazione live** (`logs/run-2026-12-03-14-03`): log mostra `18 >160k`, `5 >160k`,
  `20 >160k`, `12 >160k` per pagina — 55 card pre-filtrate, 0 dettagli fuori target aperti,
  run **0,6 min** (era 10,6). 0 annunci utili (tutti sopra budget: coerente col mercato
  del portale). Il contenitore card col prezzo funziona.

### E9 — origini-cache.json: terza cache condivisa con race (mitula+trovit+flatsearch) · FATTA (03/12)
- **Evidenza**: `core/verify-source.mjs:48-53` — load all'inizio, save alla fine,
  nessuna atomicità. `verifyOrigins` gira in mitula, trovit e flatsearch, che nel run
  globale sono spesso attivi insieme: l'ultimo che salva cancella le verifiche degli
  altri (cache persa → riverifiche live inutili, più traffico sui portali d'origine).
- **Proposta**: unificare la soluzione con E2/E7 — helper condiviso di "JSON cache
  atomica con merge" (tmp+rename, lock, merge per chiave) usato da health, POI e origini.
- **Impatto**: medio — meno verifiche duplicate, meno richieste ai portali (D4).
- **Fix**: `core/verify-source.mjs` `saveCache` — merge per chiave con il disco dentro
  `updateJson`; a parità di chiave vince `verificatoIl` più recente (un save lento con
  dati vecchi non sovrascrive verifiche fresche).
- **Validazione live** (`logs/run-2026-12-03-14-03`): `[verifica] origini: 0 controlli
  live` — la cache ha servito tutte le verifiche (nel run del mattino: 11 controlli live).

### E10 — GUARD del ledger scattato: 9 giorni senza run, "spariti" congelati · FATTA (03/12)
- **Evidenza**: build del run 03/12: `[ledger] 1154 voci in memoria: +40 nuovi,
  4 ribassati, 0 spariti … GUARD: copertura crollata, sparizioni NON marcate`.
  Ultimo run precedente: 24/11. La guard (`core/ledger.mjs:295`, >50% voci attive
  assenti) fa il suo dovere dopo una pausa lunga, ma da quel momento le vere
  sparizioni restano non marcate finché la copertura non risale: nessun segnale
  in `report.json`/sito che spieghi il perché o suggerisca il rimedio.
- **Proposta**: (a) esporre `guardAttivo` nel report del run e un banner nel sito;
  (b) euristica "pausa lunga": se l'ultimo run è >N giorni fa, invece di congelare
  tutto, marcare sparito solo ciò che è assente per ≥2 run consecutivi; oppure
  richiedere un secondo run di conferma prima di sbloccare le marcature.
- **Impatto**: medio — il dato "sparito" (utile per capire il mercato) è in stallo.
- **Fix**: (a) `guardAttivo` + `sparitiConfermati` in `novita` di data.js, banner GUARD
  nella dashboard (`site-src/app.js`) e blocco ledger nel report (E4); (b) euristica
  pausa lunga in `core/ledger.mjs`: con guard attiva, le voci assenti da ≥2 run
  registrati vengono marcate sparite comunque (`diff.sparitiConfermati`, sottoinsieme
  di spariti); le assenze solo-da-oggi restano congelate. Test: scenario 3 giorni in
  `test-ledger.mjs` (74 OK).
- **Validazione** (`logs/run-2026-12-03-14-03` + rebuild): build log `470 spariti
  (470 confermati)` con GUARD attiva; `report.json` contiene `ledger.guardAttivo: true`;
  banner GUARD presente nel sito ripubblicato.

### E11 — flatsearch: nessun JSON salvato dal run crashato; rilancio da zero · FATTA (run 03/12)
- **Evidenza**: ultimo `flatsearch/output/annunci-*.json` era del 24/11: il crash in
  `collectListings` (E1) è avvenuto **prima** di qualsiasi `save()` — i "47 annunci"
  loggati dal runner erano il vecchio file. Nessun parziale da riprendere.
- **Esito**: rilancio completo riuscito (16,4 min, 77 card → 47 annunci, 6 BIG, 1 SMA,
  30 scarti motivati, 4 origini morte su 11 verificate) →
  `flatsearch/output/annunci-2026-12-03-13-25.json`; sito rigenerato e ripubblicato.
  Rafforza E1: il crash in raccolta perde tutto, non solo la coda.

### E12 — flatsearch: metà dei dettagli sono aste/seminterrati scartati dopo l'apertura · FATTA (03/12, beneficio reale ~0: vedi limite)
- **Evidenza**: rilancio 03/12 (shell flatsearch): dei primi 18 dettagli visitati,
  11 scartati come "asta"/"seminterrato" — informazione spesso già presente nel testo
  della card in listing (il runner di flatsearch legge già `txt` completo della card).
- **Proposta**: pre-filtrare `asta|seminterrato` (e simili) sul `txt` della card in
  `collectListings`, come già fatto per prezzo/mq. ~40% di pagine dettaglio in meno
  (coerente con D4), run più corto.
- **Impatto**: medio — flatsearch passa da ~15 a ~9 min stimati.
- **Fix**: `flatsearch/adapter.mjs` — funzione pura esportata `esclusioneCard(title, txt)`
  (isEscluso + seminterrato/sotterraneo), usata nel pre-filtro con contatore `skipSemi`
  nel log. Il check fail-closed sul dettaglio resta invariato. Aste/nuda proprietà erano
  già pre-filtrate: il delta reale è sui seminterrati. Test: `test-collect-crash.mjs`.
- **Validazione live (parziale)** (`logs/run-2026-12-03-14-03`): contatore `semint.` attivo
  ma **0 hit in listing** — le card flatsearch NON espongono "seminterrato" nel testo card
  (solo nel dettaglio): 4 seminterrati scartati ancora dopo l'apertura. Il prefiltro resta
  utile se il portale cambia il markup, ma il beneficio reale oggi è ~0, non i ~40% stimati.
  Run: 53 card → 31 annunci, 3 BIG, 10,4 min (mix annunci cambiato rispetto al mattino).

### E13 — La build del deploy riconta i "nuovi" del ledger azzerandoli · FATTA (03/12)
- **Evidenza**: run 03/12 — prima build: `+40 nuovi`; dopo il rilancio flatsearch:
  `+2 nuovi`; la terza build (dentro `npm run deploy`): `+0 nuovi`. Ogni build aggiorna
  `ledger.json` e sostituisce la voce di run dello stesso giorno (`core/ledger.mjs:313`):
  i "nuovi di oggi" pubblicati sul sito sono quelli dell'**ultima** build, non del run.
  Chi pubblica dopo una build di prova perde il conteggio reale dei nuovi.
- **Proposta**: rendere la build del deploy read-only sul ledger (`--no-ledger` già
  esiste ma disattiva anche le info per-annuncio), oppure accumulare i diff giornalieri
  invece di sostituirli; in alternativa `deploy.mjs` riusa la build validata senza
  rigenerare (flag `--skip-build` esiste già in `build-cf.mjs`).
- **Impatto**: medio — il numero "nuovi oggi" mostrato in produzione è inaffidabile
  quando si fanno più build nello stesso giorno (capitato in questo stesso prompt).
- **Fix (v2, dopo validazione)**: la prima versione sommava i conteggi dei diff — la
  validazione ha mostrato che **non è idempotente**: ribassati/spariti si ripetono nei
  re-run identici (il confronto ribasso è con la serie del giorno prima) e un rebuild
  raddoppiava i totali. Fix definitivo: fusione per **UNIONE di liste id** (`nuoviIds`,
  `ribassatiIds`, `sparitiIds` nella voce di `ledger.runs`; conteggi = max(storico,
  lunghezza unione)). Le vecchie voci senza liste conservano il massimo storico.
  `ledger.json` corretto con backfill degli id del giorno (41 nuovi, 470 spariti).
  Test: blocco [2b] + 2 casi "re-run identico dopo ribasso non duplica" in
  `test-ledger.mjs` (76 OK).
- **Validazione**: rebuild `--site-only` dopo fix → `+0 nuovi, 0 ribassati, 35 spariti
  (0 confermati)`; la voce del giorno fusa conserva 41 nuovi e unisce le 35 nuove
  sparizioni del re-run (totale 505, senza duplicati). Pubblicato (deployment 6182aa97).

### E14 — test-qualita-dati.mjs dipendeva dall'ultimo run live (fixture evaporata) · FATTA (03/12)
- **Evidenza**: il test leggeva l'ultimo `subito/output/annunci-*.json`; dopo il run
  03/12 l'id 667199615 non c'è più → TypeError in detectAffitto (rosso pre-esistente,
  emerso durante la non-regressione dei fix).
- **Fix**: fixture storica pinnata `annunci-2026-11-23-11-35.json` (contiene tutti e 4
  i casi), stesso pattern già usato per flatsearch/nuda proprietà. 145 OK, 0 FAIL.

## Riepilogo run 2026-12-03

- Run globale headed, 34 portali, parallelismo 8: 13:42→14:25 UTC (~43 min).
  33/34 OK, 0 bloccati, 0 falliti in coda; flatsearch crash (E1) recuperato con
  rilancio dedicato (E11). Totale raccolta: 966 annunci lordi dai 34 portali.
- Sito: 1009 lordi (incl. casait/facebook d'archivio) → 403 unici, 126 multi-portale,
  16 BIG + 4 SMA, 22 candidati flip (4 verdi), 2 lead affitti da privato.
- Ledger: 1155 voci, +42 nuovi reali del giorno (40+2), 4 ribassati; GUARD attiva (E10).
- Pubblicato su https://radar-flip.pages.dev (deployment 993b1a02): produzione 401
  (login, corretto fail-closed); URL preview 503 (secret solo su produzione, da manuale).

## Validazione fix — re-run 2026-12-03 14:03 (immobiliaresanlazzaro + flatsearch)

| Voce | Esito | Evidenza |
|---|---|---|
| E1 | test (9 casi) — crash non più riproducibile live senza body null | `test-collect-crash.mjs` |
| E2/E3/E7 | test (19+13 casi) — race non osservabile in un run da 2 portali | suite verdi |
| E4 | **VALIDATO** — blocco `ledger` nel report | `logs/run-2026-12-03-14-03/report.json` |
| E6 | indiretto — 0 richieste Nominatim duplicate (cache hit) | log flatsearch |
| E8 | **VALIDATO live** — 55 card pre-filtrate, 0,6 min (era 10,6) | log immobiliaresanlazzaro |
| E9 | **VALIDATO live** — 0 controlli origini live (cache hit totale) | log flatsearch |
| E10 | **VALIDATO** — 470 spariti confermati con GUARD attiva, banner sul sito | build log + sito |
| E12 | validato con **limite**: card senza testo "seminterrato" → 0 hit listing | log flatsearch |
| E13 | bug fusione trovato in validazione → fix v2 a unione id (76 test OK) | `core/ledger.mjs`, `test-ledger.mjs` |

Sito ripubblicato dopo i fix (deployment 6182aa97): produzione 401 (login OK).
Tutte le modifiche restano nel working tree, non committate.

## Parcheggiati dal PO (12/12/2026, giro D38/D39)

### P1 — Auto-affinamento dei filtri dagli scarti (punto B) · FATTA (D41, 12/12/2026)
- **Idea**: chiudere l'anello «report motivi (`npm run motivi`) → proposta di
  regola (anche via decision-model) → test di non-regressione sui selezionati
  attuali → approvazione PO».
- **Esito**: implementato in D41 con attivazione AUTOMATICA se la
  non-regressione è ZERO (scelta PO confermata via form): ciclo
  `scripts/filtri-affina.mjs` ad ogni run, regole additive revocabili
  dall'Admin (`filters_learned`), quarantena per ogni dubbio. Il report
  `npm run motivi` resta come lettura umana del corpus.

### P2 — Notifiche proattive e schedulazione (punto C) · PARCHEGGIATO
- **Idea**: notifica daily sui delta di prezzo/riaperture e run schedulati,
  per trasformare il radar da «da consultare» a «ti avvisa lui».
- **Decisione PO**: non ora. Mitigazione già attiva: la vista **«Oggi
  prima»** (D39) mette in coda riaperti per ribasso e novità all'apertura
  del sito, senza infrastruttura di notifica.

### P3 — Punti applicazione 8/9/12 · PARZIALMENTE SUPERATA (D40)
- Il PO aveva escluso i punti 8, 9 e 12 della lista applicativa del 12/12
  (primo giro). Nel secondo giro (D40) i punti 8 (scheda visita con esito
  tipizzato) e 9 (export calendario .ics) sono stati richiesti e implementati.
  Resta parcheggiato solo il 12; etichette originali nella discussione che
  ha preceduto il piano D38/D39.

### Nota operativa D38 — trasporto D1 senza token REST · RISOLTA (D40)
- **Evidenza**: import registri e build con CLI wrangler (~4-5 s/chiamata);
  la build con letture per-portale superava i 35 min, risolta con
  `loadAllPriceHistoriesD1` (una lettura) + bulk SQL (`core/d1-bulk.mjs`).
- **Esito (D40)**: `core/d1-api.mjs` supporta un `.env` nella root
  (gitignored) con `CLOUDFLARE_API_TOKEN` (permesso Account/D1/Edit, creato
  dal PO dal dashboard Cloudflare). Con REST ~100 ms/chiamata invece di
  ~4-5 s. Senza `.env` il fallback CLI resta identico.

## Audit pre-full-scrape 2026-12-13

### E15 — TDZ su COLLI in runPortal: ogni scrape.mjs moriva prima di partire · FATTA (13/12)
- **Evidenza**: audit pre-run — `core/runner.mjs:127` `const NO_MARKS_SKIP =
  hasFlag('--no-marks-skip') || COLLI` referenziava `const COLLI` dichiarata
  alla riga 148 → `ReferenceError: Cannot access 'COLLI' before
  initialization` su OGNI percorso non-`--help` (raccolta e `--reapply-filters`).
  Introdotto in HEAD `628bd33` (D38/D39): senza fix il full scrape avrebbe
  azzerato tutti i 33 portali con exit 1.
- **Perché i test non l'hanno visto**: `node --check` e la verifica statica di
  `test-collect-crash.mjs` non eseguono `runPortal`; nessun test percorreva la
  riga. Il `--help` ritorna prima della riga 127.
- **Fix**: dichiarazione `const COLLI = adapter.profile === 'colli'` (col blocco
  D15) spostata sopra il ponte marks; rimossa la vecchia dichiarazione.
  Test di regressione runtime aggiunto in `test-collect-crash.mjs` (REAPPLY su
  adapter reale, senza browser: attraversa la riga e deve produrre
  «Filtri riapplicati»). Suite runner 5/5 verdi + test-pipeline 14/14 + build OK.
- **Lezione**: ogni riga nuova nel tronco comune di `runPortal` va coperta da
  almeno un'esecuzione reale (anche REAPPLY), non solo statica.

### E16 — kapitalre: processo ucciso sul dettaglio t9147 (exit -1), run perso · PROPOSTA (13/12)
- **Evidenza**: `logs/run-2026-12-11-05-42/kapitalre.log` si interrompe su
  `[07:09:18] [1/1] t9147 https://immobiliarekapitalre.it/immobili/t9147/`;
  `report.json` → `exit: 4294967295` (= -1), nessun campo ads/summary;
  `kapitalre/output/.run.lock` rimasto stale (pid 31276). Stesso comportamento
  nel run 2026-12-10-19-30. Il `finally` del runner non è mai eseguito →
  il processo è stato ucciso dall'esterno (SIGKILL/OS: OOM, o chiusura del
  terminale), non è un'eccezione JS (quelle passano dal catch E1 e salvano).
- **Impatto**: basso-medio — il lock stale è auto-guarito da `run-lock.mjs`
  (takeover se pid morto, verificato); si perde solo il run del portale.
  Il pattern «primo (e unico) dettaglio → morte immediata» è identico in due
  run consecutivi: sospetto sulla pagina t9147 (render pesante) o su un picco
  di memoria con 8 worker paralleli.
- **Proposta**: (a) al prossimo run, isolare kapitalre (non in parallelo) e
  osservare se il crash si ripete sullo stesso annuncio; (b) se sì, pre-escludere
  t9147 via filtri e aprire un caso adapter; (c) valutare `--max-ads 10` di
  prova per il portale. Nessun fix di codice ora: il runner è già crash-safe
  per le eccezioni JS, e un SIGKILL esterno non è intercettabile.
- **Aggiornamento 13/12 → RISOLTA da E17**: il SIGKILL esterno resta non
  intercettabile, ma non serve più intercettarlo: il **battito del worker**
  (`core/heartbeat.mjs`) scrive lo stato ogni 15 s e il watchdog di `run-all.mjs`
  produce un **post-mortem** con ultimo battito (fase, annunci, RSS/heap), tail
  del log, memoria di sistema e i file salvati. Ora un capitale ucciso dall'esterno
  lascia la prova di DOVE e CON QUANTA memoria è morto: l'ipotesi OOM della E16
  diventa verificabile al prossimo run, non più indimostrabile.

### E17 — Supervisione del run: quarantena resa zero, battito, watchdog, lock aging · FATTA (13/12)
Onda 1 dell'audit a 3 vie (gap S6, A1, A2, A4 + gap 8 report). Quattro difetti di
supervisione corretti, tutti con test puri dedicati e senza toccare la policy D4.
- **S6 — registro salute parziale**: `recordSuccess` usciva con `if (!p) return h`
  sui portali mai bloccati → `portal-health.json` copriva 9 portali su 33 e i
  successi dei "sani" non venivano registrati. Fix: la chiave si CREA se manca
  (`h.portals[cid] || { blocks: 0 }`) → copertura 33/33 al primo run.
- **A1 — resa zero invisibile**: un portale che risponde ma produce 0 annunci
  (listing vuota, selettori cambiati, target esaurito) usciva con **exit 0** ed
  era indistinguibile da un successo nel report (al run 11/12: 12 portali su 32).
  Fix: `recordSuccess(id, { ads })` alimenta un `zeroStreak`; a 3 run consecutivi
  a 0 (`resaZeroRunSoglia`) scatta la **quarantena** 24h (`quarantineUntil`),
  distinta dal cooldown anti-bot (D4 invariato). Whitelist: gli adapter con
  `probeChecks.minCards === 0` (listing vuota legittima, es. remax Bologna) NON
  vanno in quarantena ma restano osservati. `run-all.mjs` salta i portali in
  quarantena (exit 3, `--force` ignora), aggiunge `skippedQuarantine` al report,
  una riga `⚠ resa zero` per TUTTI i portali a 0 e un blocco `totals`.
  ⚠ Da segnalare al PO: la whitelist `minCards:0` copre 11 dei 12 portali a resa
  zero del run 11/12 → la quarantena scatterà di rado; il segnale operativo
  principale resta la riga «⚠ resa zero» nel report.
- **A2 — worker appeso senza limite**: `runPortal` aspettava `child.on('close')`
  senza timeout né listener `error`; un worker bloccato (caso kapitalre) teneva
  uno slot del pool occupato per tutto il run, e uno spawn fallito appendeva la
  promise per sempre. Fix: `core/watchdog.mjs` (decisione pura `decideWorkerAction`
  timeout/stall) + nel runner timeout per portale (`workerTimeoutMinuti`, default
  45, 0 = off), rilevamento **stall** dal battito fermo > 20 min, listener `error`,
  **1 solo re-spawn** (`workerRespawnMax`) con `--resume` sul JSON parziale,
  terminazione SIGINT→SIGKILL, **post-mortem** in `logs/run-<stamp>/<portale>.postmortem.json`.
- **A4 — PID reuse sul lock**: `run-lock.mjs` considerava vivo un lock col solo
  check PID; il PID di un processo ucciso brutalmente può essere riusato dal SO e
  il lock restava bloccato per sempre. Fix: `lockTroppoVecchio` + `LOCK_MAX_AGE_MS`
  (6h) → un lock più vecchio è residuo e viene sovrascritto anche a PID vivo.
- **Battito (nuovo `core/heartbeat.mjs`)**: file `.run.heartbeat.json` scritto in
  modo atomico (tmp+rename) ogni 15 s con `{pid, at, rssMB, heapMB, uptimeMin, fase,
  ads, failed, scartati, blocked}`. Il runner traccia la `faseRun` reale
  (`avvio/listing/dettagli N/M/arricchimento/verify/salvataggio/redetail`), il
  watchdog lo legge per stall e post-mortem, il lock lo usa come secondo testimone
  di vita. Timer `unref()`, stop su `process.once('exit')`, `getSnapshot` che
  lancia non ferma il battito.
- **Gap 8 — report perso su build fallita**: l'upload del report su D1 stava DOPO
  `build-site.mjs`, che su errore fa `process.exit(1)` → un run con raccolta buona
  e build fallita non lasciava traccia sul cruscotto. Fix: `uploadReportD1`
  richiamato ANCHE pre-build (idempotente sulla chiave `run-<stamp>`). Snapshot
  automatico esteso da solo-dev a **dev+prod** (fail-open per env).
- **Bug TDZ auto-introdotto e corretto**: la closure del battito referenziava
  `startedAt`/`ads` prima delle loro `const` → ReferenceError ingoiato dal
  try/catch interno, battito mai scritto. Spostata dopo le dichiarazioni; regressione
  bloccata da `test-heartbeat.mjs` (ordine delle righe nel sorgente del runner).
- **Test**: `test-health.mjs` 21/21, `test-heartbeat.mjs` 26/26, `test-watchdog.mjs`
  34/34 (incl. integrazione: kill reale di un worker che ignora SIGINT),
  `test-run-lock.mjs` 16/16 (aging). Settings nuove in `core/settings-defaults.mjs`
  (modulo puro, importabile dal Worker).

## E18 — Identità dell'operatore e gate admin separato · FATTA (13/12)
Onda 1 dell'audit a 3 vie (gap A4 operatore / A3 gate admin). Decisione D53.
- **Scritture anonime**: `marks` e `pipeline` non registravano CHI avesse
  scartato, visitato o cambiato fase. Con più persone sul radar il funnel
  mescolava mani diverse e non era più utilizzabile come segnale per D41.
  Fix: `migrations/0011_operatore.sql` aggiunge la colonna `chi` (nullable: le
  righe storiche restano NULL e sono esposte come `sconosciuto`, nessuna
  riscrittura del passato); il cookie di sito passa a 3 segmenti
  `radar_site=<exp>.<operatore>.<sig>` con l'etichetta DENTRO la firma HMAC
  (non modificabile dal client); `operatorFromRequest` è chiamato dalle API e il
  `chi` inviato dal client viene **sovrascritto**. In `saveFase` il `chi`
  precedente si conserva se il nuovo passaggio arriva senza identità
  riconoscibile (stesso pattern di `offerta`/`visitaEsito`).
- **Admin raggiungibile con la password del sito**: dump SQL dell'intero D1,
  snapshot e impostazioni globali erano accessibili a chiunque conoscesse
  `CHAT_PASSWORD`. Fix: gate proprio su 3 livelli fail-closed in
  `functions/api/admin/index.js` — (1) cookie di sito valido → 401,
  (2) operatore nella whitelist admin (`ADMIN_OPERATORI`, default solo
  `proprietario`) → **403 anche con la password giusta**, (3) se
  `ADMIN_PASSWORD` è configurato serve anche quello, come header `X-Admin-Auth`
  (script/CLI) o cookie dedicato firmato `radar_admin`. Il secondo fattore usa un
  secret DISTINTO da `CHAT_PASSWORD`: la firma del cookie admin non deve poter
  aprire nient'altro. Rifiuto sempre JSON con header `X-Radar-Operatore`.
- **Client che scopre i propri diritti**: vista nuova `?view=accesso` risponde
  senza toccare D1 con `{operatore, ammessi, secondoFattore}`, così la sezione
  Admin può nascondersi invece di mostrare bottoni che danno 403.
- **Compatibilità**: `verifySiteCookie` accetta il vecchio formato a 2 segmenti
  (`legacy: true`) → nessun re-login forzato, i cookie esistenti valgono come
  `proprietario` fino a scadenza.
- ⚠ **Ordine di deploy vincolante**: applicare `0011_operatore.sql` PRIMA di
  pubblicare le Functions (gli INSERT elencano `chi` tra le colonne).
  `ADMIN_PASSWORD` può essere configurato solo DOPO aver pubblicato il client:
  il sito apre l'admin col cookie `radar_admin` emesso al login (non manda
  `X-Admin-Auth`, che resta la via degli script/CLI). Con un client vecchio il
  403 sarebbe senza spiegazione. Il client ora chiede prima `?view=accesso`
  (`admLoadAccess` in `site-src/app.js`): se l'operatore non è ammesso la
  sezione Admin mostra il motivo e NON rende i link di download, così i
  `<a href="/api/admin?view=dump-sql">` non possono finire su un JSON di 403.
- **Aperti (fuori perimetro)**: `core/crm-db.mjs` (`syncAgentScarto`/
  `syncAgentAccettato`/`syncAgentPipeline`) non passa `chi` → le scritture
  dell'agente finiscono a `sconosciuto` (corretto: l'agente non ha il cookie, ma
  il supporter umano che lo guida non è distinguibile).
  `functions/api/admin-local/bundle.js` non è sotto `functions/api/admin/`,
  quindi il download del bundle zip resta dietro il solo gate del sito.
- **Test**: `test-site-auth.mjs` 11 → 27, `test-marks.mjs` 14 → 18,
  `test-pipeline.mjs` 14 → 18 (incluse le API con cookie finto e
  `?view=accesso`).


### E19 — Un'unica `RADAR_ENV` per i dati umani (default prod) · FATTA (13/12)

**Problema.** Split-brain degli ambienti certificato dall'audit: il sito legge
e scrive `settings`/`filters_learned` su prod, il run le caricava da dev. Le
soglie cambiate dall'Admin non arrivavano al run e le regole imparate revocate
dal sito restavano attive per il radar. I marks avevano già il default prod ma
con una variabile separata (`RADAR_MARKS_ENV`) che poteva divergere.

**Soluzione (D54).** `settingsEnv(explicit)` in `core/settings.mjs`: funzione
pura, esplicito > `RADAR_ENV` > **prod**. Applicata a `loadSettings`,
`saveSettings`, `loadLearnedRules`, `MARKS_ENV` del runner, `decision-pilot`,
`vision-run` e `scripts/filtri-affina.mjs`. I registri macchina restano su dev
(D38). Migrazione una-tantum `scripts/env-migrate.mjs` (dry-run di default,
snapshot di sicurezza fail-closed, merge non distruttivo).

**Effetto.** Una sola variabile governa i dati umani; `RADAR_ENV=dev` prova
l'intera catena contro il D1 di sviluppo. Da eseguire `env-migrate.mjs --yes`
prima del primo run post-onda-2 (1 regola imparata su dev da portare su prod).

**Test.** `test-settings.mjs` nuovo (37); suite completa 52/52 verde.

### E20 — Macchina a stati delle fasi e 409 esplicito · FATTA (13/12)

**Problema.** La fase della trattativa era un campo libero: qualsiasi salto era
accettato e un clic sbagliato era indistinguibile da un avanzamento reale. Lo
stato "visitato" aveva due fonti (fase e mark 🏠) che potevano divergere.

**Soluzione (D55).** `TRANSIZIONI` in `core/pipeline-db.mjs` (+1 avanti, −1
indietro, `chiuso → selezionato` per riaprire; stessa fase ammessa, riga nuova
o fase `da` sconosciuta ammesse per non bloccare dati legacy). Errore tipizzato
`TransizioneNonValida` con `code`/`da`/`a`/`ammesse`/`chiave`, tradotto in
**409** da `functions/api/pipeline.js`; il client non lo mette nell'outbox di
replay, mostra le fasi raggiungibili e ripristina lo stato ottimistico.
`saveFase` riscritta a due passi (valida tutto PRIMA di scrivere, un solo
batch): su chiavi multiple o passano tutte o non si scrive nulla.
`allowAnyPhase` è interno (solo `syncAgentPipeline`) e strippato dal body del
client. Singola verità "visitato": `dettaglioVisitato`/`isVisitato` (fase
primaria, mark fallback).

**Effetto visibile.** 🏠 da una fase precedente ad `appuntamento` salva il mark
senza avanzare la fase; «Rimetti in gioco → chiuso» accettato solo da `risposta`.

**Aperti.** `dettaglioVisitato`/`isVisitato` non ancora agganciate a
`core/marks-snapshot.mjs` e al runner (onda 3); il `<select>` della fase offre
ancora tutte e 7 le fasi: il 409 viene spiegato, non prevenuto (si può popolare
con `fasiAmmesse()`).

**Test.** `test-pipeline-transizioni.mjs` nuovo (15: 13 ammesse, 29 vietate per
esaurimento, atomicità, 409, rollback client); suite 53/53 verde.

### E21 — Coda di revisione degli scarti automatici + funnel · FATTA (13/12)

**Problema.** Lo scarto automatico (filtri D28 + regole imparate D41) era
definitivo e invisibile: una regola sbagliata non la scopriva nessuno e
l'annuncio era perso. Al run 11/12: 1.060 esclusioni su 1.289 annunci, 231
incerte.

**Soluzione (D56).** `core/scarti-revisione.mjs` + migration
`0012_revisione_scarti.sql`: coda «da_verificare» su D1, campione casuale per
run (default 8, max 20 — policy D4), un annuncio entra UNA volta sola, esito
tipizzato chiuso (`confermato | regola_sbagliata | da_rivalutare |
non_piu_disponibile`). `applicaEsitoRevisione` NON esegue effetti collaterali:
restituisce un segnale (`cancella_scarto`, `apri_pipeline`,
`quarantena_regola`, `conferma_regola`) che il consumatore decide.
`funnel(db)` aggrega solo fonti esistenti (marks ∪ pipeline ∪
revisione_scarti) e `persistiFunnel` lo salva nello store registry `funnel`
con la stessa forma riga di `kvStore` (SQL diretto: `registry-store.mjs`
importa `node:fs`, non importabile dal Worker). API admin: GET
`?view=revisione` (serve anche i vocabolari chiusi), POST `op:'revisione'`
(404 se la chiave non c'è, `chi` dall'operatore e mai dal body — D53).

**Ordine di deploy VINCOLANTE.** `revisione_scarti` è in `TABELLE_DATI`:
applicare la 0012 su ENTRAMBI i D1 prima del primo run post-onda-2 e prima di
pubblicare le Functions, altrimenti snapshot e `sync-dev` si fermano
(fail-closed deliberato). Il cruscotto è fail-open.

**Aperti.** Nessuna UI nel sito per la coda (l'API serve già `stati`/`esiti`);
nessun contatore di conferme umane per D41; l'esito di
`applicaEsitoRevisione` non ha ancora consumatore.

**Test.** `test-scarti-revisione.mjs` nuovo (45), `test-admin-db.mjs` +5;
suite 54/54 verde.

### E22 — Ponte run → coda di revisione (due fonti, campione prioritario) · FATTA (13/12)

**Problema.** D56 sa campionare ma non sa dove stanno gli scarti di un run. La
ricognizione sui dati reali ha ribaltato l'assunzione iniziale:
`scarti-<stamp>.json` è quasi sempre vuoto (60 voci su 6 portali al run 11/12),
la fonte vera è il JSON degli annunci esclusi; e negli annunci di
`immobiliare.it` il campo `portale` è `null`, quindi la chiave va costruita
dall'id della directory come fa `scripts/filtri-affina.mjs`.

**Soluzione (D57).** `core/revisione-run.mjs` raccoglie i candidati da ENTRAMBE
le fonti, deduplica per chiave `portale:id` e campiona a DUE passate: prima le
esclusioni INCERTE (`!uscitaCertaVendita(a).certa`, i casi in cui una regola
può avere sbagliato), poi le certe solo a riempimento. `esitoMic` mancante
conta come escluso (altrimenti 29 annunci resterebbero fuori per un campo non
prodotto dall'adapter). Agganciato alla coda di `run-all.mjs` PRIMA dello
snapshot D40 (la coda è un dato umano e deve finire nel backup), in try/catch
fail-open: `report.json` e lo store `run_reports` ricevono i blocchi
`revisione` (esiti + conteggi delle fonti) e `funnel`.

**Effetto.** Dal prossimo run il cruscotto mostra il funnel e una coda di
revisione popolata automaticamente; gli scarti automatici diventano per la
prima volta visibili a un umano.

**Aperti.** D41 (`scripts/filtri-affina.mjs`) impara ancora solo dagli scarti
umani/dell'agente: allargarlo alle evidenze della coda è onda 3/4.

**Test.** `test-revisione-run.mjs` nuovo (11); suite 55/55 verde.
