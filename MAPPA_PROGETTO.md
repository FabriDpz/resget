# Mappa del progetto — Radar immobiliare

Mappa ricavata dal codice presente nel repository il 23 novembre 2026. Le categorie dei portali descrivono la configurazione degli script: non attestano la loro accessibilità in tempo reale.

## Scopo e tecnologie

Il progetto raccoglie annunci da più portali per individuare opportunità immobiliari a **Bologna, Pianoro e San Lazzaro di Savena**. Normalizza i dati, applica i profili di ricerca **BIG/SMA/MIC** (MIC = monolocali, D18) e analizza il **flip** (ristruttura e rivendi, con margine di negoziazione), quindi genera una dashboard globale deduplicata.

È un progetto **Node.js con moduli JavaScript ESM** (`.mjs`), con **Playwright** per la raccolta e un'interfaccia in **HTML, CSS e JavaScript**. Gli output di raccolta sono file JSON; lo **stato macchina e i giudizi umani persistono su Cloudflare D1** (D33/D37/D38: marks/CRM/pipeline su prod, registri AI/ledger/settings sul dev). La dashboard generata può essere aperta direttamente da `site/index.html`, senza server (le azioni live richiedono il Worker: `npm run dev` o il sito pubblicato).

## Mappa dei flussi

```mermaid
flowchart TD
    R["run-all.mjs — coordinamento dei portali"] --> P["Portali — scrape.mjs e adapter.mjs"]
    P --> C["core/runner.mjs — raccolta condivisa"]
    C --> N["schema.mjs — normalizzazione"]
    N --> E["enrich.mjs — coordinate e servizi vicini"]
    E --> F["filters.mjs e flip.mjs — selezione e analisi"]
    F --> O["Portale/output — annunci e storico prezzi"]
    R --> I["immobiliare.it/scrape.mjs — flusso autonomo"]
    I --> O
    O --> B["build-site.mjs — aggregazione e ricalcolo"]
    A["Script AI — verifiche e campi interpretati"] --> B
    B --> D["dedup.mjs — immobili unici e fonti"]
    D --> L["ledger.mjs — memoria tra le esecuzioni"]
    L --> S["site/ — dashboard generata"]
    T["site-src/ — sorgenti dell'interfaccia"] --> S
    R --> V["validate-site.mjs — controllo dei dati generati"]
    S --> V
    K["npm run radar:colli — fronte speciale Colli (D15)"] --> P2["colli/ — adapter multi-fonte, profile:'colli'"]
    P2 --> C
    C --> NC["colli: enrich-colli.mjs → clima-colli.mjs → colli-filters.mjs"]
    NC --> O
    O --> BC["build-site.mjs → buildColli() — payload.colli separato"]
    BC --> S
```

Il diagramma sintetizza il flusso principale. Durante la raccolta il runner salva anche risultati intermedi e riapplica filtri e analisi; il build li ricalcola sui dati disponibili. Gli script AI sono passaggi separati, non vengono eseguiti automaticamente da `run-all.mjs`. Il fronte Colli (D15) condivide `core/runner.mjs` ma non `run-all.mjs`, né dedup/ledger/BIG-SMA: i suoi annunci vivono nella chiave separata `payload.colli` e nella sezione `⛰️ COLLI BO/MO` del sito.

## Struttura del repository

```text
resget/
├── run-all.mjs               Coordinamento della raccolta e della generazione
├── build-site.mjs            Aggregazione, deduplica, memoria e sito globale
├── validate-site.mjs         Ispezione dei dati della dashboard generata
├── login-all.mjs             Gestione dei login per i profili Playwright
├── core/                     Motore condiviso e configurazioni
├── <portale>/                Integrazione di una singola fonte
│   ├── adapter.mjs           Navigazione ed estrazione specifiche del portale
│   ├── scrape.mjs            Avvio della raccolta con il runner condiviso
│   ├── strategia.md          Evidenze, filtri, limiti e scelte operative
│   ├── output/               Annunci, storico prezzi, riepiloghi e fallimenti
│   └── profile/              Profilo browser persistente
├── colli/                    Fronte speciale Colli BO/MO (D15): adapter sintetico
│                             multi-fonte con `profile:'colli'`; NON in run-all,
│                             si lancia con `npm run radar:colli`
├── immobiliare.it/           Scraper autonomo e componenti storici dedicati
├── site-src/                 Sorgenti della dashboard globale
├── site/                     Dashboard generata, esclusa da Git
├── probe-archive/            Evidenze delle ricognizioni dei portali
├── logs/                     Log e rapporti delle esecuzioni
├── ai-residui.mjs            Interpretazione AI dei campi ambigui residui
├── ai-lead-privati.mjs       Verifica AI del venditore dei lead da affitto
├── ai-affitto-vision.mjs     Analisi foto degli affitti (Ollama vision) → affitti-vision.json
├── vision-run.mjs            Fase GPU dopo il radar: foto+PDF di tutti gli annunci → vision-registro.json
├── decision-pilot.mjs        Fase decision-model (strutturale): ranking additivo di tutti gli annunci
├── dedup-ai.mjs              Fase 3 imbuto: giudice AI "stesso_immobile" sulle coppie ambigue → dedup-ai-registro.json
├── media/                    Archivio locale foto/PDF per annuncio (escluso da Git), con manifest e pulizia
├── geocode-deep.mjs          Recupero delle coordinate sui dati già raccolti
├── sanitize-dati.mjs         Correzione dei dati e riapplicazione delle regole
├── test-*.mjs                Verifiche di regressione per i diversi moduli
├── DECISIONI.md              Decisioni architetturali e diario operativo
└── .github/                  Istruzioni operative per gli agenti
```

La struttura `<portale>/` è un modello comune, non uniforme: alcune fonti differite hanno soltanto documentazione; `immobiliare.it/` mantiene un'implementazione propria.

## Punti di ingresso

| File | Responsabilità |
| --- | --- |
| [package.json](package.json) | Definisce dipendenze e comandi npm; il nome del pacchetto è `radar-flip`. |
| [run-all.mjs](run-all.mjs) | Avvia gli scraper, con parallelismo predefinito 8; gestisce selezione dei portali, ripresa, cooldown, **quarantena da resa zero** e log; sorveglia ogni worker col **watchdog** (timeout/stall, 1 re-spawn con `--resume`, post-mortem, E17); carica il report su D1 prima della build, campiona la **coda di revisione** degli scarti e persiste il **funnel** (D56/D57), poi snapshot dev+prod, genera e valida il sito. |
| [build-site.mjs](build-site.mjs) | Legge l'ultimo `annunci-*.json` di ogni fonte configurata, applica registri AI e verifiche dei lead, ricalcola i profili, deduplica e aggiorna il ledger. Produce `site/data.js` e copia i sorgenti dell'interfaccia. |
| [login-all.mjs](login-all.mjs) | Coordina il login nei profili persistenti usati dalla raccolta, secondo il registro di autenticazione. |
| [validate-site.mjs](validate-site.mjs) | `npm run validate` legge `site/data.js` come JSON senza eseguirlo. Exit 1 per errori strutturali (schema, identita, duplicati, contatori), exit 0 con soli avvisi per prezzo/comune/URL mancanti. Accetta anche un percorso alternativo: `node validate-site.mjs percorso/data.js`. |
| [chat-server.mjs](chat-server.mjs) | Server locale della chat del sito (`npm run chat`): serve `site/` e delega a `core/chat-core.mjs` (stesso nucleo della produzione cloud). Le chiavi restano lato server; senza server il sito resta statico e la chat si disattiva. |
| [wrangler.toml](wrangler.toml) | Configurazione Cloudflare Pages di **PRODUZIONE** (progetto `radar-flip`, D1 `radar-crm`, output `dist-cf/`, vars non segrete della chat). I segreti (AI_API_KEY, CHAT_PASSWORD) si impostano con `wrangler pages secret put`, mai nel repo (D12). |
| [wrangler.dev.toml](wrangler.dev.toml) | Configurazione di **SVILUPPO** (D37): progetto `radar-flip-dev`, D1 `radar-crm-dev` con `remote = true`. Usata da `scripts/dev.mjs` e `scripts/deploy.mjs --dev` tramite swap temporaneo di `wrangler.toml` (ripristino garantito, backup `wrangler.prod.toml`). Il backup vale solo se contiene a sua volta la produzione: altrimenti lo swap si ferma (evita di pubblicare la produzione su `radar-flip-dev`). |
| [scripts/build-cf.mjs](scripts/build-cf.mjs) | Build sito, validazione strutturale e preparazione del bundle Cloudflare. Valida anche con `--skip-build`, prima di sostituire `dist-cf/` o `data.mjs`; un errore interrompe anche i deploy prod/dev. |
| [scripts/deploy.mjs](scripts/deploy.mjs) | `npm run deploy` → produzione (`radar-flip`); `npm run deploy:dev` → sviluppo (`radar-flip-dev`). Build-cf + `wrangler pages deploy --branch main` sull'account dalpozzo.business@gmail.com (CLOUDFLARE_ACCOUNT_ID forzato). Guardie anti-swap collaudate da [test-deploy-guard.mjs](test-deploy-guard.mjs). |
| [scripts/dev.mjs](scripts/dev.mjs) | `npm run dev`: server locale su http://127.0.0.1:8789 **sempre collegato al D1 remoto di sviluppo** (`radar-crm-dev`, binding `remote = true`): niente D1 locale, niente disallineamenti tra dispositivi (D37). |
| [scripts/d1-migrate.mjs](scripts/d1-migrate.mjs) | Migratore completo condiviso da `npm run crm:migrate` (prod) e `npm run crm:migrate:dev` (dev), con ambiente esplicito. Applica le migrazioni in ordine e registra quelle eseguite; `--dry-run` mostra il piano senza scritture, `--strict-checksum` blocca checksum divergenti. |
| [scripts/import-agent-scarti.mjs](scripts/import-agent-scarti.mjs) | Backfill one-shot (D37): importa gli esiti `scarta` delle valutazioni nel registro marks con `origine='agente'` e la nota come motivo. `--dev` per lo sviluppo, `--dry` per il solo elenco. |
| [scripts/import-agent-accettati.mjs](scripts/import-agent-accettati.mjs) | Backfill one-shot (D38): esiti `accetta` dell'agente → marks `kind='accettato'` con prezzo. `--dev`, `--dry`. |
| [scripts/registri-import.mjs](scripts/registri-import.mjs) | Import one-shot (D38) dei JSON legacy nei registri D1 dev (vision/decision/dedup/cache/ledger/prezzi…) via bulk SQL idempotente. `--dry` per il solo conteggio. |
| [scripts/sync-dev.mjs](scripts/sync-dev.mjs) | Copia le tabelle operative e i soli store umani `settings` e `filters_learned` da prod a dev. Registri AI, cache, report e ledger di sviluppo restano intatti. `--only` rifiuta i registri macchina. Snapshot preliminare e avanzamento su `sync_jobs`. |
| [scripts/dedup-snapshot.mjs](scripts/dedup-snapshot.mjs) | Analisi Codex in sola lettura del dataset pubblicato in produzione: snapshot locale, una coppia per gruppi distinti, veti fisici, priorita alle prove piu forti, cache e ripresa. Tre coppie per processo, budget massimo 25 chiamate; report JSON/Markdown senza scritture D1, build o deploy. |
| [scripts/filtri-affina.mjs](scripts/filtri-affina.mjs) | Auto-affinamento filtri (D41): motivi affinabili → cluster per categoria → regex proposte dal modello → copertura ≥3 + non-regressione ZERO → attivazione automatica o quarantena. `--dry-run`, `--list`, `--max-calls N`. Fase di run-all dopo dedup-AI (`--no-affina` per saltare). |
| [scripts/test-all.mjs](scripts/test-all.mjs) | `npm test`: suite unitarie in serie, timeout predefinito 120000 ms per suite (`--timeout-ms N`). `--only` seleziona per sottostringa e rifiuta selettori senza corrispondenze; nessuna suite trovata produce errore. Esclusi `test-sito-*`, `*-e2e` e `test-font-mobile`. |
| [functions/](functions/) | Pages Functions: `api/chat.js`, `api/marks.js` (D33: `chi` dal cookie, D53), `api/pipeline.js` (D39: `chi` dal cookie, D53), `api/admin/index.js` (D39: cruscotto/dump/snapshot/sync/settings; da D53 gate su 3 livelli fail-closed 401/403 + vista `?view=accesso`), `api/admin-local/bundle.js` (zip del bundle via `env.ASSETS` + manifest `__bundle-manifest.json` scritto dal build), `api/_middleware.js` (gate password, fail-closed), `_middleware.js` (login: scelta operatore + eventuale `admin_password` → cookie `radar_site` a 3 segmenti e cookie `radar_admin`). Sito intero protetto da Cloudflare Access (D12). |
| [test-deploy-guard.mjs](test-deploy-guard.mjs) | Collaudo offline delle guardie di swap del toml in `scripts/deploy.mjs` e `scripts/dev.mjs`: un toml/backup DEV non deve mai far pubblicare la produzione su `radar-flip-dev` (incidente 13/12). Usa una cartella temporanea con stub di build e wrangler. |
| [test-chat-core.mjs](test-chat-core.mjs) | Test del nucleo chat condiviso locale/cloud con LLM mockato: contratto fail-closed (503/400/429/502, azioni sconosciute → clarify), lookup per URL (D45) con `matched`/`card`/nota fuori lista e zero-match, `resultContext`. |

## Motore condiviso: `core/`

| Modulo | Descrizione |
| --- | --- |
| [runner.mjs](core/runner.mjs) | Esegue gli adattatori: raccolta delle liste, dettagli, normalizzazione, arricchimento, filtri, analisi, salvataggi incrementali, ripresa e coda dei fallimenti. |
| [schema.mjs](core/schema.mjs) | Definisce lo schema comune degli annunci e normalizza campi, zona, stato, camere e riferimenti alle planimetrie. |
| [dates.mjs](core/dates.mjs) | Normalizza le date annuncio (ISO, epoch, formati italiani) e completa `pubblicatoIl`/`aggiornatoIl` mancanti dai JSON-LD della pagina di dettaglio; usata dal runner dopo ogni `scrapeDetail` (D11). |
| [filters.mjs](core/filters.mjs) | Applica BIG/SMA e le esclusioni per prezzo, uso, contratto, stato, piano e posizione; individua anche i lead da affitto privato. |
| [geo.mjs](core/geo.mjs) | Definisce comuni ammessi, zone escluse e centri abitati; calcola distanze e riconosce incongruenze geografiche. |
| [enrich.mjs](core/enrich.mjs) | Recupera coordinate da indirizzi e località, dichiara la fonte del geocoding e aggiunge i punteggi dei servizi vicini. |
| [frazione-centri.mjs](core/frazione-centri.mjs) | Gestisce i nomi delle frazioni e la cache dei loro centri verificati. |
| [verify-frazioni.mjs](core/verify-frazioni.mjs) | Popola la cache delle frazioni interrogando Nominatim e controllando i risultati. |
| [geocode-nominatim.mjs](core/geocode-nominatim.mjs) | Utility CLI di geocoding su un file di annunci; il runner condiviso usa invece le funzioni di `enrich.mjs`. |
| [poi.mjs](core/poi.mjs) | Recupera i punti di interesse da Overpass/OpenStreetMap, mantiene la cache e calcola vicinanza e punteggio dei servizi. |
| [poi-config.mjs](core/poi-config.mjs) | Contiene categorie dei servizi, distanze, area geografica e soglie del punteggio POI. |
| [flip.mjs](core/flip.mjs) | Calcola comparabili e mediane, analisi del margine **flip** (`analyzeMargine`: ARV, lavori, costi accessori, ROI, offerta massima) e **negoziazione** (`analyzeNegoziazione`: keyword venditore motivato + giorni dall'ultimo aggiornamento, che abbassano l'offerta senza toccare l'ordinamento); esclude aste e affitti dai comparabili standard. |
| [flip-config.mjs](core/flip-config.mjs) | Raccoglie i parametri economici e le soglie dell'analisi **flip** (margine + sezione `negoziazione`: keyword, passo per keyword, soglie giorni, sconto massimo). |
| [dedup.mjs](core/dedup.mjs) | Raggruppa gli annunci dello stesso immobile usando origini e somiglianze; sceglie la fonte preferita conservando i collegamenti alle altre. Oltre a foto/testo copiato applica R1 (indirizzo+civico), R2 (copia di testo su coordinate) e R3 (assorbimento delle card "cieche" degli aggregatori, D25). Accetta `verifiedPairs` dal giudice AI (solo fusioni confermate). |
| [dedup-ai.mjs](core/dedup-ai.mjs) | Selezione delle coppie ambigue (base fisica, nessun veto, prova di legame positiva) e giudice `noul` "stesso_immobile" via decision-model con fallback chat. Fusione solo con probabilità ≥0.8 (D5). |
| [dup-core.js](core/dup-core.js) | Gemello UMD del motore di dedup per il browser (D58): replica norm/similarity/motivi e offre corpus(), sospetti(), candidatiDi(), cercaTitoli(). Il check duplicati del sito lavora su TUTTO il corpus (inclusi i gemelli che il build ha gia fuso) e non sul solo payload global.ads. Parita ESM<->UMD verificata su 98.346 coppie reali da test-dup-core.mjs. |
| [ledger.mjs](core/ledger.mjs) | Mantiene identità dei gruppi tra esecuzioni, prime e ultime osservazioni, prezzi, ribassi, sparizioni, riapparizioni e ripubblicazioni. |
| [d1-api.mjs](core/d1-api.mjs) | Trasporto D1 (D38): REST con `CLOUDFLARE_API_TOKEN` (D40: anche da `.env` nella root, gitignored), altrimenti CLI wrangler con SELECT paginate (`selectPaginata`) e scritture a batch su file SQL. Senza token ogni chiamata costa ~4-5 s: le letture vanno fatte una volta per processo. |
| [d1-bulk.mjs](core/d1-bulk.mjs) | Scritture massive (D38): fino a 500 statement / 4 MB per file SQL, upsert idempotenti; usata dall'import dei registri. |
| [registry-store.mjs](core/registry-store.mjs) | KV su tabella `registry` (store, chiave → JSON): load/set/flush differito a batch; chunk 48 KB. Sostituisce i JSON di stato locali dei registri macchina. |
| [ledger-store.mjs](core/ledger-store.mjs) | Ledger su tabella `blobs` (chunk ~512 KB con seq): `loadLedgerD1`/`saveLedgerD1` per build e run. |
| [marks-snapshot.mjs](core/marks-snapshot.mjs) | Ponte marks → raccolta (D38): snapshot via API fail-open, `decisioneCard` = scarica/skip/riapri; riapertura scarti-per-prezzo con ribasso ≥ soglia (default 10%). |
| [marks-db.mjs](core/marks-db.mjs) | Registro marks su D1: kind scarto/visitato/selezionato/accettato, `origine` manuale/agente, `prezzo` congelato allo scarto. |
| [pipeline-db.mjs](core/pipeline-db.mjs) | D63: campo `ora` (HH:MM) dell'appuntamento + `normalizeFase`/`saveFase`/`toEntry`. Pipeline post-selezione (D39): fasi selezionato→contattato→appuntamento→visitato→offerta→risposta→chiuso, storico append-only con note, campi offerta dedicati. D40: `origine` (manuale/agente) e `visitaEsito` tipizzato (interessato/da_rivedere/scartare). D42: la fase d'ingresso «selezionato» = supporter ha approvato, agenzia non ancora contattata; `FASI_AGENTE` delimita le fasi ancora rimovibili dal cambio esito del supporter. D55: **macchina a stati** `TRANSIZIONI` (+1 avanti, −1 indietro, `chiuso→selezionato`) con `TransizioneNonValida`/409, `saveFase` atomica a due passi, `allowAnyPhase` interno, e singola verità "visitato" via `dettaglioVisitato`/`isVisitato`. |
| [filters-learned.mjs](core/filters-learned.mjs) | Regole imparate dai motivi di scarto (D41, puro): validazione regex, non-regressione ZERO sui selezionati, copertura ≥3 scarti verificata, stati attiva/quarantena/revocata. |
| [site-auth.mjs](core/site-auth.mjs) | Autenticazione del sito (puro, Node+Worker): cookie firmato `radar_site=<exp>.<operatore>.<sig>` (D53; accetta il legacy a 2 segmenti → operatore default), whitelist `OPERATORI` con `normalizeOperatore`/`normalizzaChi`, `operatorFromRequest` usato dalle API per scrivere `chi`. Gate admin separato: `operatoriAdmin(env)` (`ADMIN_OPERATORI`), credenziale `ADMIN_PASSWORD` obbligatoria e distinta da `CHAT_PASSWORD`, cookie dedicato `radar_admin` o header `X-Admin-Auth`, `adminAccess`/`adminDenied`, `loginPageHtml` con select operatore. Confronti password in `timingSafeEqual`. |
| [filters-learned-load.mjs](core/filters-learned-load.mjs) | Caricamento una-tantum delle regole attive per runner/build (D41, fail-open → []). Ambiente risolto da `settingsEnv()` (D54: default prod). |
| [ics.mjs](core/ics.mjs) | Export calendario .ics (D40, puro): VEVENT giorno intero RFC 5545, escaping e folding a 75 ottetti UTF-8; da D63 eventi con orario (`parseIcsTime`/`icsTimedRange`, `DTSTART/DTEND;TZID=Europe/Rome`, durata default 60'). Gemello client inline in app.js (`icsTimedRangeClient`). |
| [admin-db.mjs](core/admin-db.mjs) | Sezione Admin (D39): cruscotto (run, conteggi, marks per kind, pipeline per fase, coda revisione e funnel D56), dump SQL/JSON, snapshot con retention, stato sync. |
| [settings.mjs](core/settings.mjs) | Settings globali su store `settings` (D38): soglia riapertura, budget vision/decision, portali disabilitati, retention snapshot, interruttore skipMarcati. Lettura fail-open coi default nel codice. Esporta `settingsEnv(explicit)`: risoluzione pura dell'ambiente dei DATI UMANI — esplicito > `RADAR_ENV` > **prod** (D54). |
| [scripts/env-migrate.mjs](scripts/env-migrate.mjs) | Migrazione una-tantum `settings`+`filters_learned` da dev a prod (D54): `--dry-run` di default, `--yes`, `--only`, `--force-key`, `--reverse`/`--from`/`--to`; snapshot di sicurezza della destinazione prima di scrivere (fail-closed se fallisce), merge non distruttivo, exit 0/1/2. |
| [scarti-revisione.mjs](core/scarti-revisione.mjs) | Coda di revisione degli scarti automatici + funnel (D56, puro/Worker-safe): tabella `revisione_scarti` (migration 0012), `candidatiRevisione`/`campionaRevisione` (campione ≤20, una chiave entra una volta sola, un solo batch), `listaRevisione`, `applicaEsitoRevisione` che RESTITUISCE il segnale senza eseguirlo (esito chiuso `confermato`/`regola_sbagliata`/`da_rivalutare`/`non_piu_disponibile`), `funnel`/`persistiFunnel`/`funnelPersistito` sullo store registry `funnel` (stessa forma riga di `kvStore`, scritto in SQL diretto). |
| [revisione-run.mjs](core/revisione-run.mjs) | Ponte run → coda di revisione (D57, lato Node): `candidatiRevisioneRun` raccoglie gli scarti dalle DUE fonti reali (annunci esclusi su tutti i profili nei `annunci-*.json` + scarti tecnici del runner in `scarti-*.json`), deduplica per chiave `portale:id` costruita dall'id della directory (`immobiliare.it → immobiliare`) e salta i portali bloccati; `campionamentoRun` campiona a due passate (incerte prima, certe a riempimento, nessuna chiamata a vuoto). |
| [migrations/0012_revisione_scarti.sql](migrations/0012_revisione_scarti.sql) | Tabella `revisione_scarti` (D56): chiave PK, portale/id/url/titolo/prezzo/motivo/regola/categoria, data_scarto, stamp del run che campiona, stato `da_verificare`/`verificata`, esito, nota, chi, timestamp; 2 indici (stato+created_at, regola+stato). Vocabolario chiuso nel codice, non con `CHECK` SQL. |
| [zip.mjs](core/zip.mjs) | ZIP metodo STORE con CRC32 (Node e Worker): bundle di `dist-cf/` per il download dalla sezione Admin in locale. |
| [verify-source.mjs](core/verify-source.mjs) | Verifica sui portali originari gli annunci provenienti da aggregatori e registra l'esito. |
| [scarti.mjs](core/scarti.mjs) | Scarti manuali (D20): chiavi `portale:id` + URL normalizzato, match multi-fonte, `normalizeScarti` fail-closed. Registro nel `localStorage` del browser, fuori dal dataset. Gemello UMD [scarti-core.js](core/scarti-core.js) per il sito (copiato dal build); parità verificata da `test-scarti.mjs`. |
| [human.mjs](core/human.mjs) | Gestisce browser Playwright, profili persistenti, pause, cookie, navigazione e rilevamento dei blocchi. |
| [health.mjs](core/health.mjs) | Registra blocchi e successi; applica un cooldown fisso di 24 ore ai portali bloccati (D4). Da E17 crea la chiave anche per i portali mai bloccati (registro 33/33) e, al 3° run consecutivo a 0 annunci (`resaZeroRunSoglia`), mette il portale in **quarantena** 24h distinta dal cooldown (`inQuarantine`); whitelist per gli adapter con `probeChecks.minCards === 0`. `reasonTypeOf` classifica il motivo in `structural`/`antibot`. |
| [heartbeat.mjs](core/heartbeat.mjs) | Battito del worker di raccolta (E17): scrive atomicamente `<portale>/output/.run.heartbeat.json` ogni 15 s con `{pid, at, rssMB, heapMB, uptimeMin, fase, ads, failed, scartati, blocked}`. Fornisce `heartbeatAgeMs`/`isStalled` al watchdog e `startHeartbeat(outputDir, getSnapshot)` con timer `unref()` e stop garantito su `exit`. È la prova dell'ultimo stato quando un processo muore senza eseguire il `finally` (caso kapitalre, E16). |
| [watchdog.mjs](core/watchdog.mjs) | Supervisione dei worker da `run-all.mjs` (E17): `decideWorkerAction` (pura) decide il kill per **timeout** (`workerTimeoutMinuti`) o **stall** (battito fermo > 20 min); `readLogTail`, `filesDopo`, `buildPostMortem`, `writePostMortem`, `systemMemoryMB`, `terminateChild` (SIGINT→SIGKILL). Il post-mortem finisce in `logs/run-<stamp>/<portale>.postmortem.json`. |
| [run-lock.mjs](core/run-lock.mjs) | Lock per-portale `<portale>/output/.run.lock` con `{pid, startedAt}`: impedisce due scraper sullo stesso portale (exit 4). Da E17 `lockTroppoVecchio`/`LOCK_MAX_AGE_MS` (6h) trattano come residuo un lock col PID riusato dal sistema dopo un kill brutale. |
| [auth-registry.mjs](core/auth-registry.mjs) | Descrive i portali e i flussi di autenticazione utilizzati da `login-all.mjs`. |
| [browser-probe.mjs](core/browser-probe.mjs) | Fornisce funzioni di ispezione della pagina, estrazione dei link e sintesi delle evidenze. |
| [chat-actions.mjs](core/chat-actions.mjs) | Azioni della chat del sito (modulo puro): valida l'azione JSON del modello ed esegue filter/rank/compare/answer/**lookup** (D45) sui dati reali; riepilogo dataset e righe compatte per il prompt. Il lookup risolve un URL → annuncio confrontando `url`/`urlOrigine`/`fonti[].url` con regola D36 su **tutti** gli annunci, con nota «fuori lista operativa»; `compare`/`answer` risolvono anche id fuori pool e id di fonte. |
| [chat-core.mjs](core/chat-core.mjs) | Nucleo della chat condiviso tra server locale e Worker Cloudflare: prompt di sistema (azione 5 `lookup`, D45), contesto follow-up, orchestrazione del turno (LLM → azione validata → commento), budget iniettato dal chiamante. Zero match del lookup → commento deterministico del server, mai del modello. |
| [probe-save.mjs](core/probe-save.mjs) | Valida e archivia le evidenze di ricognizione per portale e fase. |
| [probe-verify.mjs](core/probe-verify.mjs) | Verifica le asserzioni `probeChecks` degli adattatori, da archivio oppure dal vivo. |
| [ai.mjs](core/ai.mjs) | Esegue richieste AI con prompt mirati, risposte JSON, cache, soglie di confidenza e limite di chiamate. `TRANSPORTS` instrada il provider `chatgpt` sul CLI Codex, tutti gli altri sull'endpoint OpenAI-compatibile; `withFallback` scorre la catena `fallbackProviders` (chatgpt → ollama) e attribuisce al provider effettivo ogni risposta (D60). |
| [ai-config.mjs](core/ai-config.mjs) | Risolve provider, modello e configurazione per ChatGPT (CLI Codex, default di esecuzione), Ollama, Token Plan oppure DeepSeek, con la catena `fallback` per provider. |
| [ai-codex.mjs](core/ai-codex.mjs) | Trasporto headless di `codex exec` per il provider `chatgpt` (D60): risoluzione del binario, JSONL con usage, immagini data URL materializzate per `-i`, parsing JSON tollerante. Nessuna API key: usa l'abbonamento in `~/.codex`. |
| [colli-config.mjs](core/colli-config.mjs) | Fronte Colli (D15): 28 comuni BO/MO, soglie prezzo/mq/quota, regex dei criteri testuali, stazioni e bonus soft, parametri dei criteri climatico e altimetrico. Fonte di verità unica del fronte; non tocca `geo.mjs`. |
| [colli-filters.mjs](core/colli-filters.mjs) | `applyColli`: 13 criteri hard + 4 soft, esiti Selezionato/Quasi idoneo/Escluso; indipendente da `filters.mjs`. |
| [enrich-colli.mjs](core/enrich-colli.mjs) | Geocoding Nominatim con fallback capoluogo e rank POI su bbox collinare; cache POI dedicata `core/poi-cache-colli.json`. |
| [clima-colli.mjs](core/clima-colli.mjs) | Criterio climatico hard: media massime di luglio (Open-Meteo ERA5-Land 2020-2024, celle 0,01°) sulle coordinate dell'immobile vs riferimento Savena; cache `core/clima-cache.json`, fail-open. |
| [quota-colli.mjs](core/quota-colli.mjs) | Criterio altimetrico hard (D24): quota ≥600 m s.l.m. sulle coordinate dell'immobile via OpenTopoData `srtm30m` (batch, fallback `open-elevation`); cache `core/quota-cache.json`, fail-open. |
| [verify-colli.mjs](core/verify-colli.mjs) | Verifica via Nominatim (1 req/s) di capoluoghi, stazioni ferroviarie e del riferimento climatico `rif:savena`; popola `core/colli-cache.json`. |

## Portali e adattatori

Il runner elenca **34 portali predefiniti**; il build configura **35 fonti**, includendo Casa.it. Un portale può essere saltato per cooldown o assenza di dati. Gli elenchi da aggiornare per un'integrazione sono `PORTALS` in `run-all.mjs`, `ACTIVE` in `build-site.mjs` e `SOURCE_PRIORITY` in `core/dedup.mjs`.

| Gruppo | Cartelle | Ruolo |
| --- | --- | --- |
| Implementazione autonoma | `immobiliare.it/` | Scraper storico con filtri e moduli propri, alcuni import dal core, build e interfaccia single-portal. L'output confluisce anche nella dashboard globale con ID `immobiliare`. |
| Portali di annunci | `idealista/`, `wikicasa/`, `subito/`, `attico/` | Integrazioni specifiche delle liste e delle schede immobiliari. |
| Aggregatori e ricerca | `flatsearch/`, `trovacasa/`, `mitula/`, `trovit/`, `caasa/` | Raccolta da fonti che possono riproporre annunci di altri portali; tracciamento delle origini e deduplica sono particolarmente rilevanti. |
| Fonti con annunci privati | `bakeca/`, `casadaprivato/` | Raccolta di annunci potenzialmente pubblicati direttamente dal proprietario. Il tipo di venditore va verificato sul singolo annuncio. |
| Reti di agenzie | `tecnocasa/`, `tecnorete/`, `tempocasa/`, `remax/` | Adattatori per le rispettive reti immobiliari. |
| Agenzie locali e affiliate | `gabetti/`, `toscano/`, `professionecasa/`, `grimaldi/`, `livingin/`, `mondore/`, `immobiliaresanlazzaro/`, `grandicase/`, `vivacasa/`, `reportimmobiliare/`, `ars/`, `kapitalre/`, `limmobiliare/`, `giacopini/`, `abitarebologna/`, `millecase/`, `cavallo/`, `alfaeomega/` | Diciotto integrazioni per i siti proprietari delle agenzie, con filtri e selettori specifici documentati nelle rispettive `strategia.md`. |
| Attivazione esplicita | `casait/` | Adattatore presente e fonte inclusa nel build; escluso dalla raccolta predefinita per blocchi persistenti documentati. Selezionabile con `--only casait`. |
| Fonti differite | `casaclick/`, `facebook/`, `nextdoor/`, `dovalue/`, `intesasanpaolo/`, `prelios/`, `agenziademanio/`, `invimit/` | Mostrate dal build come fonti informative con una motivazione: alias, contenuto non pertinente, assenza di residenziale utile o modello di vendita differente. La presenza della cartella non implica raccolta attiva. |
| Fronte speciale (D15) | `colli/` | Adapter sintetico multi-fonte per la ricerca separata colli/appennino BO+MO ≤40k e ≥600 m (D24) con criterio climatico hard (flatsearch attiva su 16 comuni BO; wikicasa/subito differite, parser pronti). `profile:'colli'` commuta il runner sul ramo Colli (enrich/clima/quota/applyColli); escluso da `run-all.mjs`, si lancia con `npm run radar:colli`; nel sito occupa la chiave separata `payload.colli` (fuori da dedup/ledger/BIG-SMA). |

Il contratto tipico di un adattatore comprende `id`, `name`, `collectListings(page, opts)` e `scrapeDetail(page, card, opts)`. Può aggiungere `pace` e `probeChecks`. Un esempio compatto del collegamento al runner è [wikicasa/scrape.mjs](wikicasa/scrape.mjs); i dettagli della fonte sono in [wikicasa/adapter.mjs](wikicasa/adapter.mjs).

## Dashboard e dati persistenti

| Percorso | Contenuto e utilizzo |
| --- | --- |
| [site-src/index.html](site-src/index.html) | Struttura della dashboard globale: `<nav id="portal-nav">` + `.sidebar-footer`, topbar, `.controls` (ricerca `#q`, popover filtri `<details id="f-pop">`, barra `.azioni`, interruttori `.toggle-grp`), `.count-row` (`#count` + `#count-help`), slot `<div id="view-toolbar">` per gli strumenti specifici di vista (D46), `#table-wrap`, `.mapview`. |
| [site-src/app.js](site-src/app.js) | **D63**: campo Ora nella pipeline, modale `#app-modal` «📅 Inserisci appuntamento» (data/ora/note), pulsante «✉️ Invia mail al supporter» (`mailto:` verso `francescobrunopianoro@gmail.com`) e ora nelle viste. Legge `window.RADAR_DATA`: navigazione GLOBAL/per-portale, dashboard, viste BIG/SMA/MIC, novità, lead privati, dettagli ed esportazione CSV. Da D26 selezione riga-per-riga ed export selettivo, preferiti a stella. Da D33/D37 marks su D1 (scarti/visitati, badge del supporter). Da D38/D39: vista **«Oggi prima»**, registro **accettati**, vista **Pipeline** con pannello nel dettaglio, «Riattiva» sugli scarti del supporter, sezione **Admin** (`#/admin`). D40: Oggi con trattative pendenti (visite oggi/scadute, solleciti offerta, ricontatti) + pannello «Attività pendenti»; **outbox offline** (`radar-outbox`, replay al ritorno della rete) + cache pipeline; esito visita tipizzato con proposta di scarto; export **.ics** degli appuntamenti; Admin con card «Regole imparate» (D41: revoca/attiva). D42: terminologia **supporter** (≠ agenzia che gestisce l'annuncio), fase d'ingresso **«Selezionato»** con coda «Da contattare» e badge 🤝, **schede espandibili** nella vista Valutazioni (corpo = `detailBody` dell'annuncio). **D46**: interfaccia semplificata — etichette/hint di vista in un solo punto (`VIEW_LABELS`/`VIEW_HINTS`, `viewLabel()`/`viewHint()`/`setViewTitle()`), cella di servizio unica (`svcCells()` → un `<td class="svc">` con ★/🏠/🗑/✔ e `<th class="svc svc-grp">` per l'ordinamento multiplo), sidebar GLOBAL a sezioni (`navSec()`) e viste per-portale mostrate solo se hanno righe (`keep(id, n)`), toolbar di vista ancorate allo slot `#view-toolbar`, dashboard a 6 tile + card «Copertura dati», filtri in popover `#f-pop` con `updateFilterBadge()`, dettaglio con `.detail-actions`, `.scarto-fold`, `.chip-grid` e `.diag-fold`. Su `file://` le fetch API sono disattivate (sito statico puro). **D49**: la vista «Visitati» è rimossa — «Visitato» è uno stadio della Pipeline (filtro Fase) e ogni cambio di stato (🏠, 🗑, ↩, 💾 fase, rimuovi pipeline) passa da `apriConferma()`/`#conf-modal`. **D50**: la vista **FLIP** è rimossa — la colonna FLIP di «Tutti» e le card della dashboard bastano; il KPI si chiama «FLIP analizzati» perché conta il pool operativo (stati senza margine esclusi), non il pool nudo della vecchia vista. **D51**: la vista **«Esclusi auto»** (`#/global/esclusi`, sezione «Selezione» dopo MIC) mostra la faccia complementare di «Tutti» — gli annunci che nessun profilo prende (`esito`/`esitoSma`/`esitoMic` tutti «Escluso»), con colonna «Perché è escluso» (badge dai `reasonCodes` + motivo originale troncato a `MOTIVO_TRONCA`) e filtro Motivo (`extra` con `multi` e opzioni ricavate dai dati via `motiviAutoOptions()`, etichette in `MOTIVI_AUTO`): 341 = 49 selezionati + 292 esclusi. **D59**: vista **«Selezionati»** (`#/global/selezionati`, sezione «Selezione» prima di BIG) — i selezionati dei tre profili in un unico elenco tabellare, con la stessa regola di priorità della Mappa (`profiloDi()`: BIG vince su SMA, SMA su MIC), colonna Profilo con badge colorato (`profiloBadge()`) e filtro Profilo (`PROFILI`); in dashboard le tre tile BIG/SMA/MIC diventano una sola tile cliccabile che apre la vista. La Mappa resta il riferimento del conteggio per l'invariante di `test-sito-selezione.mjs` §14. |
| [site-src/style.css](site-src/style.css) | Aspetto e adattamento dell'interfaccia alle diverse dimensioni dello schermo. D46: cella di servizio unica `td.svc`/`th.svc` con wrapper `.svc-in`, etichette di sezione `.nav-sec`, barra azioni `.azioni`/`.toggle-grp`, popover filtri `#f-pop`, slot `#view-toolbar`, dettagli compatti `.detail-actions`/`.scarto-fold`/`.chip-grid`/`.diag-fold`, utility `.stack*`/`.full-w`. |
| `site/data.js` | Dati incorporati dal build; permette di aprire la dashboard da file locale. |
| `<portale>/output/annunci-*.json` | Fotografie dei dati raccolti: il build legge il file più recente per nome. |
| `<portale>/output/falliti-*.json`, `run-summary-*.json` | Coda dei dettagli falliti e riepilogo dell'esecuzione. |
| D1 `radar-crm-dev` — tabella `registry` | **Registri macchina (D38)**: store `vision`, `decision`, `dedup_ai`, `ai_cache`, `residui`, `lead_verifiche`, `affitti_vision`, `run_reports`. Sostituiscono i JSON locali omonimi (conservati come `*.bak-d1`, fallback in sola lettura se lo store è vuoto). Lo store `prezzi_storico` è stato rimosso insieme al flip STALE (migrazione 0010, D48). **D54**: gli store `settings` e `filters_learned` (D41: regole imparate dai motivi di scarto) sono DATI UMANI e vivono su **prod** insieme a marks e pipeline — una sola `RADAR_ENV` (default prod) li governa; la copia su dev non è più letta dal run. |
| D1 `radar-crm-dev` — tabella `blobs` | Ledger globale e ledger affitti (chunk ~512 KB). Sostituiscono `ledger.json` / `ledger-affitti.json`. |
| D1 `radar-crm` (prod) — tabelle `marks`, `pipeline`, CRM | Giudizi umani: scarti/visitati/selezionati/**accettati** (con `origine` e `prezzo`), pipeline post-selezione con storico, valutazioni agente. Il dev ha le stesse tabelle, sincronizzabili da Admin. |
| `media/<portale>/<id>/` | Archivio permanente di foto e PDF scaricati, con `manifest.json`; cache per URL e pulizia protetta (vedi `core/media.mjs`). |
| `core/*-cache.json` | Cache locali dei servizi, delle frazioni e delle verifiche delle origini. La cache delle risposte AI è su D1 (store `ai_cache`, D38). |
| `core/portal-health.json` | Stato dei blocchi e dei cooldown. |
| `logs/run-*/` | Log per portale e rapporto aggregato `report.json`. |
| `<portale>/profile/` | Sessioni browser locali, escluse da Git. |

Per modificare la dashboard globale si interviene in `site-src/` e si rigenera `site/`. I sorgenti sotto `immobiliare.it/site-src/` appartengono invece alla vista storica del singolo portale. Le esclusioni dei dati locali e della configurazione reale sono definite in [.gitignore](.gitignore); il modello di configurazione AI condivisibile è [ai-config.example.json](ai-config.example.json).

## Regole e passaggi complementari

I profili correnti sono definiti in `core/filters.mjs`: BIG ha prezzo massimo 170.000 € e almeno due camere; SMA ha prezzo massimo 150.000 € e una camera. Entrambi hanno superficie minima configurata di 45 m² (la regola "il monolocale vale come camera" resta a 55 m²), con regole aggiuntive per i diversi casi. I valori geografici predefiniti sono distanza massima 3 km dai centri di riferimento (o dentro l'area designata a poligono) e punteggio POI minimo 25.

Le esclusioni comprendono, tra le altre, trattativa riservata, aste, affitti nelle selezioni di vendita, nuda proprietà e immobili già ristrutturati o nuovi. Gli affitti privati idonei possono comparire nella vista separata dei lead. Gli esiti dipendono anche dalla verificabilità dei campi: per il dettaglio operativo valgono le funzioni dei filtri e [DECISIONI.md](DECISIONI.md).

| Script | Passaggio complementare |
| --- | --- |
| [ai-residui.mjs](ai-residui.mjs) | Interpreta solo i campi ambigui che possono cambiare l'esito dell'annuncio; registra evidenze e confidenza. |
| [ai-lead-privati.mjs](ai-lead-privati.mjs) | Valuta dalle frasi dell'annuncio se il venditore di un lead è privato o agenzia. |
| [ai-affitto-vision.mjs](ai-affitto-vision.mjs) | Analizza le foto degli affitti candidati (keyword datato o canone basso) con un modello vision Ollama locale; registra `affitti-vision.json` solo con confidence ≥0.6. |
| [core/affitto.mjs](core/affitto.mjs) | Score opportunità acquisto da affitti: keyword, canone vs mediana zona, STALE da ledger affitti, vision foto (anche `statoVision` dal registro esteso); include privati e agenzie (sezione "Affitti → acquisto"). |
| [vision-run.mjs](vision-run.mjs) | Fase vision (`npm run vision`), in coda a `run-all.mjs` (`--no-vision` per saltarla): scarica foto/PDF in `media/`, esegue i 6 task con budget (`--max-minutes`, `--max-ads`), salva dopo ogni chiamata; priorità affitti → datati → economici. DEFAULT cloud Token Plan con **qwen4-max** (il più accurato dal benchmark 08/12, regola utente: accuratezza > velocità/costo; alternative deepseek-v4.1-flash-1017, glm-5.4); `--provider ollama` per il locale gratuito/offline (~60-100 s/foto). |
| [core/media.mjs](core/media.mjs) | Download e archivio permanente foto/PDF per annuncio (manifest, cache per URL, limiti 15/40 MB); `purgeMedia` rimuove solo media non referenziati da 3 run o orfani da 30 giorni. |
| [core/media-normalize.mjs](core/media-normalize.mjs) | Converte AVIF/HEIC/GIF/TIFF in JPEG per la vision (i CDN servono AVIF che Ollama non decodifica); cache `<file>.vision.jpg`. |
| [core/pdf.mjs](core/pdf.mjs) | Converte le brochure PDF in immagini pagina (max 6) per il task `pdf-brochure`. |
| [core/vision-tasks.mjs](core/vision-tasks.mjs) | Task vision dichiarativi: rendering (cancello per gli altri), stato reale, camere da planimetria/foto, dotazioni, qualità corredo, dati da PDF. |
| [core/vision-apply.mjs](core/vision-apply.mjs) | Applica il registro vision ai campi annuncio fail-closed: mai sovrascrive il portale, discrepanze tracciate, soglie di confidenza per campo (0.7–0.8). |
| [decision-pilot.mjs](decision-pilot.mjs) | Fase decision-model STRUTTURALE (`npm run decision`, in coda a `run-all.mjs` con `--no-decision` per saltarla): tutti gli annunci con prezzo, priorità affitti → flip → BIG/SMA, 3 domande tipizzate via `bl decision` sull'endpoint Token Plan (`decision-model` INCLUSO nel piano). Cache per state-hash: rianalizza solo gli annunci nuovi o con dati cambiati. `--dry-run`, `--max-ads`, `--max-minutes`, `--force`. |
| [core/decision.mjs](core/decision.mjs) | State compatto dell'annuncio (no URL/contatti, canoni marcati), `decisionStateKey` (hash per cache strutturale), chiamata bl, normalizzazione risposte con probabilità, bonus additivo fail-closed (soglia 0.6, mai penalità). |
| [dedup-ai.mjs](dedup-ai.mjs) | Fase 3 dell'imbuto (`npm run dedup:ai`, in coda a `run-all.mjs`, `--no-decision` per saltarla, `--dedup-ai-max` per il budget): chiede al decision-model se le coppie ambigue NON fuse dalle regole sono lo stesso immobile (`noul`, fusione solo con p ≥0.8). Registro `dedup-ai-registro.json` con cache per coppia+state-hash (anche i NO); il build applica le fusioni come `verifiedPairs`. `--dry-run`, `--max`, `--force`, `--pair p:id,p:id`. |
| [geocode-deep.mjs](geocode-deep.mjs) | Recupera coordinate mancanti sui dati esistenti usando i livelli di geocoding condivisi. |
| [sanitize-dati.mjs](sanitize-dati.mjs) | Corregge campi verificabili dai testi e riapplica le regole ai JSON già raccolti; offre `--dry-run`. |

La raccolta salva risultati parziali quando incontra blocchi. I flussi di ricognizione, verifica degli adattatori e login sono descritti in [.github/copilot-instructions.md](.github/copilot-instructions.md).

## Comandi per orientarsi

Da eseguire nella radice del repository:

| Comando | Effetto |
| --- | --- |
| `npm run radar` | Raccolta predefinita, build e validazione. |
| `npm run radar:resume` | Ripresa dagli ultimi JSON disponibili, poi build e validazione. |
| `npm run radar -- --only wikicasa,subito` | Raccolta limitata ai portali indicati. |
| `npm run radar -- --site-only` | Build e validazione sui dati presenti, senza nuova raccolta. |
| `npm run radar:colli` | Run del fronte speciale Colli BO/MO (D15): `node colli/scrape.mjs`, headed, profilo `colli/profile/`. Il radar storico (`npm run radar`) non lo include. |
| `npm run build` | Generazione della dashboard; aggiorna anche il ledger. |
| `node build-site.mjs --no-ledger --out site-preview` | Generazione separata senza leggere né scrivere la memoria del ledger. |
| `npm run login:check` | Controllo delle sessioni tramite il flusso di login. |
| `npm run probe:save -- --id wikicasa --file <json>` | Archiviazione di una ricognizione. |
| `npm run probe:verify -- --id wikicasa --from-archive` | Verifica delle asserzioni dell'adattatore usando le evidenze archiviate. |
| `npm run probe` | Verifica da archivio di tutti gli adattatori con `probeChecks` (`probe-all.mjs`, D39). |
| `npm test` | Tutte le suite unit in serie (`scripts/test-all.mjs`); i test con server vivo si lanciano a parte con `npm run dev` attivo. |
| `npm run dev` | Server locale 8789 sul D1 dev remoto (bundle zip di Admin incluso, via ASSETS). |
| `http://127.0.0.1:5500/` | **Live Server come produzione sul DB dev** (D47): il reverse proxy nativo dell'estensione (`liveServer.settings.proxy` in `.vscode/settings.json`, `baseUri "/"` → `http://127.0.0.1:8789`, `root "/site"`) inoltra tutto al worker di `npm run dev`. Richiede `npm run dev` attivo (fail-closed se spento) e **«Live Server: Restart»** dopo ogni modifica dei settings (nessun reload a caldo). |
| `npm run deploy:dev` / `npm run deploy` | Pubblicazione su sviluppo (`radar-flip-dev`) / produzione (`radar-flip`). |
| `npm run registri:import` | Import idempotente dei JSON legacy nei registri D1 dev (già eseguito; `--dry` per verificare). |
| `npm run sync:dev` | Copia lo stato **umano** da prod a dev: le 7 tabelle CRM/marks/pipeline. I registri macchina (`registry`, `blobs`) vivono SOLO su dev (D38) e su prod sono vuoti: non si copiano, altrimenti verrebbero azzerati. Equivalente CLI del pulsante Admin. |
| `node scripts/d1-migrate.mjs [--dev]` | Applica le migrazioni 0000–0014 al D1 indicato (0000: registro `schema_migrations`, D53; 0008: pipeline `origine`/`visita_esito`, D40; 0009: fase `selezionato`, D42; 0010: rimozione dello store `prezzi_storico`, D48; 0011: identità operatore, D53; 0012: coda di revisione `revisione_scarti`, D56; 0014: `ora` appuntamento nella pipeline, D63). |

## Verifiche esistenti e percorsi di modifica

Le verifiche sono script Node separati, lanciati in serie da **`npm test`** (`scripts/test-all.mjs`, D39): filtri e qualità, superfici, deduplica e fonti, giudice AI delle coppie, ledger, health, ricognizioni, AI offline, scarti (parità ESM/UMD), marks, CRM e ponte agente (accettato/prezzo congelato), pipeline e transizioni di fase (D55), coda di revisione e funnel (D56), ponte run→revisione (D57), settings e ambiente (D54), registry-store, zip. `validate-site.mjs` richiede il sito già generato. Esclusi dal `npm test` perché richiedono un server vivo (`npm run dev`, worker su 8789): `test-sito-*` (Playwright sul sito, con snapshot→azzeramento→ripristino dei registri dev; `test-sito-appuntamento.mjs` D63 e `test-sito-backend-progress.mjs` girano da soli con `/api/*` intercettato, senza D1), `test-*-e2e` (API sul worker) e `test-font-mobile` (Playwright su `file://`).

| Modifica desiderata | Da dove iniziare |
| --- | --- |
| Cambiare criteri di selezione | `core/filters.mjs`, `core/geo.mjs`, `core/poi-config.mjs`; controllare anche il flusso autonomo di `immobiliare.it/`. |
| Cambiare costi e soglie delle analisi | `core/flip-config.mjs` e `core/flip.mjs`. |
| Correggere l'estrazione di una fonte | `<portale>/adapter.mjs`, le sue `probeChecks` e `<portale>/strategia.md`. |
| Aggiungere un portale | Contratto dell'adattatore e registri in `run-all.mjs`, `build-site.mjs`, `core/dedup.mjs`; registro autenticazione se necessario. |
| Modificare il fronte Colli (D15) | `core/colli-config.mjs` (comuni/soglie/clima/quota), `core/colli-filters.mjs` (criteri), `core/clima-colli.mjs` + `core/quota-colli.mjs` (dati hard), `colli/adapter.mjs` (fonti: flag `FONTI`); il sito legge `payload.colli` generato da `buildColli()` in `build-site.mjs` e reso da `site-src/app.js`. Nessun registro storico da toccare. |
| Correggere raggruppamenti o continuità storica | `core/dedup.mjs` e `core/ledger.mjs`. |
| Modificare viste, colonne o CSV | `site-src/app.js`, con struttura e stile negli altri file di `site-src/`. Le colonne ★/🏠/🗑/✔ sono **una sola** cella di servizio (`svcCells()` + `<th class="svc svc-grp">`, D46): aggiungere un controllo lì, non una colonna nuova. Gli strumenti specifici di una vista vanno nello slot `#view-toolbar`; le etichette in `VIEW_LABELS` e gli hint in `VIEW_HINTS`. Dopo le modifiche rigenerare con `node build-site.mjs`. |
| Cambiare modello o interpretazione AI | `core/ai-config.mjs`, `core/ai.mjs` e lo script AI relativo al compito. |

I requisiti storici sono in [immobiliare.it/requisiti-immobilare.md](immobiliare.it/requisiti-immobilare.md); le decisioni trasversali e le successive evoluzioni sono in [DECISIONI.md](DECISIONI.md). Dove la documentazione storica riporta percorsi o conteggi precedenti, questa mappa usa la struttura e i registri del codice attuale.


## Correzioni della code review del 14/12/2026

I salvataggi delle valutazioni applicano il confronto della revisione e le
proiezioni su marks/pipeline in un unico batch atomico D1. I campi omessi si
conservano; `esito: null` annulla la scelta e rimuove solo le proiezioni agente.
Gli scarti manuali hanno precedenza sulle valutazioni e sui backfill agente.
Il client conserva le modifiche digitate durante l'autosalvataggio e invia una
sola richiesta per scheda alla volta, con revisioni crescenti.

La coda offline conserva ogni operazione in ordine, inclusi i passaggi intermedi
della pipeline. Una migrazione legacy fallita conserva i dati locali e non imposta il flag di
completamento; il pulsante Riprova ripete anche la migrazione. Un esito visita vuoto
cancella il valore precedente, mentre un campo omesso lo conserva.

Admin richiede sempre una `ADMIN_PASSWORD` distinta dalla password condivisa.
Senza questa configurazione il sito operativo resta accessibile e Admin risponde
503. Per configurare il secret prima del deploy, usare il prompt interattivo:

```powershell
node node_modules/wrangler/bin/wrangler.js pages secret put ADMIN_PASSWORD --project-name radar-flip
node node_modules/wrangler/bin/wrangler.js pages secret put ADMIN_PASSWORD --project-name radar-flip-dev
```

In locale, impostare lo stesso nome di variabile in `.dev.vars`.
La configurazione dei secret e il deploy sono operazioni separate dai fix.
Le regressioni sono coperte da `node test-review-fixes.mjs` e incluse in `npm test`.


## Validazione bloccante del sito

Il contratto condiviso vive in `core/site-validation.mjs`: la build verifica il
payload prima di scrivere il sito e il bundle Cloudflare lo ricontrolla prima
di sostituire gli artefatti precedenti. Il deploy si ferma se la build fallisce.
Anche `run-all.mjs` propaga gli errori della validazione finale dopo le fasi AI.

Sono bloccanti JSON illeggibile, strutture mancanti o di tipo errato, identita
annuncio mancanti o duplicate nello stesso portale, winner assenti dai dati
delle fonti e contatori incoerenti. Lo stesso ID su portali diversi resta valido.
Prezzo, comune o URL mancanti e dataset interamente vuoto producono avvisi.
I controlli non modificano i criteri immobiliari di selezione.

Comandi: `npm run validate`, `node validate-site.mjs percorso/data.js`,
`node test-site-validation.mjs` (test offline, deploy simulati in cartelle temporanee).


## Timeout e sessione delle API operative

Le chiamate `marksFetch` e `pipeFetch` condividono `apiFetch` in `site-src/app.js`.
Il limite di 15 secondi include connessione e lettura del JSON; allo scadere la
richiesta viene annullata e le scritture restano nella outbox persistente.
Errori di rete, timeout e risposte non valide hanno messaggi distinti.

Un HTTP 401 sospende i tentativi automatici e mostra Accedi di nuovo. La pagina
si ricarica soltanto su richiesta dell'utente e dopo che le code marks/pipeline
sono concluse o persistite. Dopo il login, il caricamento iniziale riprende la
sincronizzazione in ordine. Il comportamento riguarda marks e pipeline; i tempi
della chat AI restano indipendenti. Test offline: `node test-api-sync.mjs`.


## Comandi di migrazione allineati

I due comandi principali usano il migratore completo e indicano esplicitamente
l'ambiente, con applicazione ordinata e registro delle migrazioni gia eseguite:

```powershell
npm run crm:migrate                     # D1 remoto di produzione
npm run crm:migrate:dev                 # D1 remoto di sviluppo
npm run crm:migrate -- --dry-run         # solo piano prod, nessuna scrittura
npm run crm:migrate:dev -- --dry-run     # solo piano dev, nessuna scrittura
```

Il piano dry-run richiede accesso in lettura al D1 scelto. I comandi puntuali
`crm:migrate:tags`, `crm:migrate:marks`, `crm:migrate:local` e
`crm:migrate:marks:local` restano utility storiche per singole migrazioni:
per installare o aggiornare lo schema completo usare i due comandi principali.


## Runner dei test: selezione e timeout

`npm test` concede fino a 2 minuti a ogni suite. `--timeout-ms N` imposta un
limite diverso in millisecondi (intero positivo). Una suite in timeout viene
terminata con SIGKILL, segnalata nel riepilogo e le successive vengono eseguite.
Timeout, avvio fallito o exit non zero fanno terminare il runner con exit 1.

Ogni selettore di `--only` deve corrispondere ad almeno una suite unitaria:
una selezione vuota, inesistente o parzialmente errata viene rifiutata prima
di avviare test. Anche opzioni sconosciute e valori mancanti producono errore.
Le esclusioni dei test che richiedono un server o browser restano attive.

```powershell
npm test -- --only marks,ledger
npm test -- --timeout-ms 180000
node scripts/test-all.mjs --help
```

Le regressioni sono verificate offline con `node test-test-runner.mjs`,
usando suite sintetiche in cartelle temporanee, inclusa una suite appesa.

## Eta dei dati, Pipeline e scelta degli output

La sidebar di ogni portale (incluso Colli) mostra l'ultima osservazione degli
annunci e segnala quando supera 72 ore. `observedAt` e il massimo `scrapedAt`
valido presente nel file pubblicato; valori mancanti, invalidi o futuri non
producono una data inventata. La misura indica l'ultimo annuncio osservato,
non garantisce che l'intero portale sia stato raccolto: il tooltip lo esplicita.
La data nel footer e ora etichettata Sito generato. Le date usano Europe/Rome.
I payload precedenti restano leggibili, con osservazione non disponibile.

Il badge Pipeline usa le stesse righe della vista: comprende i visitati senza
trattativa e raggruppa le repliche con URL confrontabile, anche dopo averle
rilette dal JSON. URL assenti e redirect generici non provano che due immobili
siano uguali. Modifiche e rimozioni della trattativa coinvolgono tutte le chiavi
riconosciute, comprese quelle delle righe fuori radar.

`core/output-files.mjs` centralizza la selezione per mtime in build, run-all,
vision, decision, dedup AI e revisione scarti. A parita di mtime vince il nome
lessicograficamente maggiore; directory con nome JSON non sono file candidati.
La funzione restituisce null se manca la cartella o un output valido. Il mtime
serve a scegliere il file, non viene presentato come data di raccolta.
Test: `test-output-files.mjs` e `test-dashboard-meta.mjs`.

## Controllo locale della configurazione

Il progetto richiede Node >= 22.12.0 (anche in package.json e package-lock.json).
Dopo `npm ci`, eseguire `npm run doctor`. Il comando controlla runtime e SQLite,
dipendenze, file Wrangler, separazione D1 prod/dev, variabili di ambiente,
password locali e presenza delle migrazioni. Exit 1 indica errori bloccanti;
WARN segnala funzionalita non configurate o verifiche remote ancora necessarie.
Non esegue richieste di rete, migrazioni o scritture e non stampa i segreti.
Non verifica le credenziali remote, lo schema D1 installato o i browser Playwright.

Per predisporre un nuovo ambiente copiare `.env.example` in `.env` e
`.dev.vars.example` in `.dev.vars`, quindi compilare i valori necessari.
CHAT_PASSWORD protegge il sito locale; ADMIN_PASSWORD deve essere distinta e
la sua assenza disabilita Admin. AI_API_KEY serve alla chat AI. Il token
Cloudflare puo essere omesso se Wrangler dispone di una sessione OAuth valida.
I segreti Pages vanno configurati separatamente tramite Wrangler: i file locali
non vengono pubblicati. Test offline: `node test-doctor.mjs`.

## Fixture dei test di regressione

`test-qualita-dati.mjs` e `test-replay.mjs` leggono campioni versionati in
`test-fixtures/`, tramite URL relativi al modulo. Non richiedono gli output
locali degli scraper. Il replay usa 128 annunci di otto portali e mantiene i
controlli di determinismo, idempotenza, parita raccolta/build e lettura legacy.
I 152 controlli di qualita conservano i casi storici che avevano causato bug.
Il test del form Pipeline usa il sorgente e non richiede piu `site/app.js`.
Le fixture non cambiano quando viene eseguita una nuova raccolta; aggiungere
nuovi casi in modo esplicito, conservando quelli che riproducono le regressioni.

## Verifica duplicati dalla scheda

Il pulsante Verifica duplicati si trova nella barra azioni del dettaglio e nel
riepilogo duplicati. Apre una finestra con annuncio di riferimento, dati di
confronto, descrizioni espandibili, indizi e contraddizioni. I gruppi distinguono
Gia raggruppati, Identita comprovata, Sospetti da verificare e Corrispondenze di
indirizzo. I gruppi vuoti non occupano spazio. L'apertura non scrive registri.

La scheda esplicita quanti annunci sono gia raggruppati; il messaggio Nessun
ulteriore duplicato sospetto riguarda soltanto nuove corrispondenze. Anche le
schede per-portale riconoscono le altre fonti del gruppo. La ricerca per titolo
richiede tutte le parole significative e i numeri indicati: Fonti 22 non trova
Fonti 222 o altre vie soltanto perche contengono delle/via.

Il controllo di identita per proporre uno scarto e piu restrittivo del punteggio
di somiglianza: usa identificativi di origine, due foto identiche con dati
compatibili, oppure una copia sostanziale della descrizione con riscontri
fisici. Via, civico, piano, comune, camere o superficie discordanti impediscono
la proposta anche quando il punteggio di somiglianza e alto. Stesso stabile e
titolo simile, da soli, non autorizzano lo scarto.

Se trova una fonte gia scartata o visitata, propone le copie comprovate nella
sezione Scarti proposti. L'utente seleziona le copie e preme Conferma scarto.
Il confronto di ogni copia avviene direttamente con la fonte marcata, senza
propagazioni transitive. Gli stati vengono riletti all'apertura e prima della
conferma; cambiamenti nel riscontro richiedono una nuova selezione. Stati non
verificabili o operazioni offline pendenti disabilitano la conferma.

Gli scarti salvano categoria duplicato, riferimento alla fonte, prove e motivo
originale, conservando le categorie dello scarto originale. Un ribasso di
almeno il 10% rispetto a uno scarto per prezzo richiede rivalutazione e non
produce una proposta. L'annuncio originale gia visitato/scartato e la sua
pipeline restano invariati. Le scritture seguono la normale outbox persistente;
gruppi con oltre 50 chiavi sono suddivisi entro il limite dell'API.

Il confronto riguarda gli annunci del corpus caricato nel sito; non effettua
nuove raccolte o chiamate AI. Test puri: node test-dup-review.mjs. Test browser
offline su desktop/mobile e API simulate: node test-dup-review-e2e.mjs.
La fixture test-fixtures/dup-fonti.json conserva il caso Via delle Fonti 22.

## Giudizi AI aggiuntivi sui duplicati (ChatGPT/Codex e Alibaba standard)

Nella finestra Verifica duplicati, Approfondimento AI avvia una richiesta
esplicita. Il server cerca anche candidati sotto la soglia del pannello,
confronta al massimo tre coppie rappresentative di gruppi diversi e conserva
i giudizi deterministico, Alibaba e OpenAI separati. Gli annunci gia riuniti
nello stesso gruppo non consumano altre chiamate AI.

Il sito accoda il lavoro in D1 (store registry dup_ai_jobs); un processo Node
locale legge la coda ed esegue le chiamate, senza aprire porte in ingresso.
I risultati sono riutilizzati per 24 ore a parita di dati, versione del confronto
e configurazione dei modelli. Una richiesta identica in due tab non crea due
analisi. Limiti: tre job aperti, sei nuovi job per ora, un solo invio Codex per
le tre coppie. Lease e confronto della versione impediscono a un esecutore
scaduto di sovrascrivere quello corrente. I risultati gia ottenuti ma non
consegnati restano nella cache locale .wrangler/dup-ai-results per il retry,
senza rieseguire il modello a ogni errore di rete.

OpenAI usa codex exec con l'account ChatGPT gia autenticato (anche Plus).
Il processo forza il login ChatGPT e rimuove OPENAI_API_KEY/CODEX_API_KEY dal
figlio: questo flusso usa il plafond del piano, con i suoi limiti, e non passa
silenziosamente alla fatturazione API. Il modello e quello configurato in
Codex; non esiste un modello OpenAI chiamato decision-model. Le risposte sono
JSON con esito, fiducia dichiarata, prove e contraddizioni; non fanno rete o
ricerche aggiuntive per trovare annunci fuori dal corpus.

Alibaba e un giudizio aggiuntivo indipendente, non un fallback. Richiede una
chiave Model Studio standard in RADAR_ALIBABA_API_KEY oppure DASHSCOPE_API_KEY.
Le chiavi sk-sp- del Token Plan vengono escluse. ALIBABA_DECISION_URL consente
di impostare l'endpoint HTTPS /systemone della propria regione/workspace.
Senza chiave standard il pannello mostra Non disponibile e Codex prosegue.
Questa configurazione riguarda la verifica duplicati; chat del sito e ranking
decision-pilot hanno configurazioni distinte.

Avvio locale: npm run dev prepara DUP_WORKER_TOKEN in .dev.vars e avvia anche
il processo AI. Per avviarlo separatamente: npm run ai:worker. Il token del
processo non viene esposto al browser; distingue chi puo creare una richiesta
da chi puo assegnarla o completarla. Per un sito remoto configurare lo stesso
DUP_WORKER_TOKEN come secret Pages e nel processo locale, insieme alla password
del sito, poi usare npm run ai:worker -- --url https://<proprio-sito>.
Il PC deve restare acceso per eseguire Codex; le richieste sono persistite su D1.
Dopo aver cambiato credenziali locali riavviare il processo AI.

La risposta positiva di un modello non produce scarti automatici. In assenza
di prova deterministica l'operatore deve confrontare i dati e spuntare Confermo
che si tratta dello stesso immobile; solo dopo compaiono le eventuali copie
nella sezione Scarti proposti, con una seconda selezione e conferma di scarto.
Contraddizioni fisiche o giudizi contrari/discordanti impediscono la
propagazione. Motivi, fonte, riferimento alla verifica AI e categorie vengono
salvati insieme allo scarto. Gli annunci originali gia gestiti restano tali.

Anche dedup-ai.mjs usa ora i due giudici disponibili: una sola risposta AI non
basta per una fusione automatica senza una prova deterministica aggiuntiva.
La cache batch usa uno spazio di chiavi distinto dai giudizi storici.

Test: test-dup-ai.mjs (coda, modelli simulati e protezione abbonamento),
test-dup-ai-api.mjs (autorizzazioni API) e test-dup-review-e2e.mjs (browser).

Analisi batch degli annunci gia pubblicati (scripts/dedup-snapshot.mjs):

- npm run dedup:snapshot -- --from-prod --out logs/dedup-prod: scarica il dataset
  autenticato di produzione e prepara solo il piano. I dati non vengono eseguiti
  come JavaScript: parseSiteData accetta soltanto l'assegnazione JSON generata.
- npm run dedup:snapshot -- --snapshot logs/dedup-prod/data.json --run --max-calls 5:
  analizza fino a 15 coppie in cinque processi Codex. Richiede login ChatGPT,
  senza fallback API o Alibaba. Budget esplicito tra 1 e 25 chiamate.
- Ripetere lo stesso comando riprende dalle coppie non concluse. Anche i no
  sono in cache; variazioni di dati, modello o versione invalidano la cache.
  Un batch completamente fallito interrompe i consumi e puo essere riprovato.
- plan.json conserva snapshotHash e candidati; codex-cache.json viene salvato
  atomicamente dopo ogni batch; report.json/report.md mostrano giudizi separati,
  prove e contrasti. analysis.lock impedisce due processi sulla stessa cartella;
  dopo un arresto forzato rimuoverlo soltanto se il processo non e piu attivo.

Si confrontano coppie tra gruppi distinti del sito: per ciascuna viene scelto
il confronto con piu prove disponibili, dando precedenza alle prove
deterministiche. Non e un confronto esaustivo di ogni coppia possibile: si
usano i criteri di candidatePairs (testo significativo, comune, mq e prezzo).
I casi senza dati sufficienti possono non entrare nel piano. La sezione
Colli e separata dalla deduplicazione ordinaria e non viene inclusa.

Questo comando NON importa risultati su D1, NON rigenera il sito e NON scarta
annunci. Un positivo resta da confermare; contrasti hanno precedenza sulla
fiducia dichiarata. Dopo la revisione le sole identita approvate possono essere
registrate in dedup_ai su dev e applicate dal build; prod cambia solo al deploy.
La sincronizzazione prod->dev di marks/pipeline e indipendente: non serve per
analizzare lo snapshot e sovrascrive i corrispondenti dati umani di dev.
Test offline: node test-dedup-snapshot.mjs (selezione, budget, cache, ripresa,
autenticazione e precedenza dei contrasti).

Memoria persistente degli scarti (migrazione 0013_marks_identita.sql):

- Lo scarto conserva un riferimento immutabile ai dati dell'immobile
  (descrizione limitata a 4000 caratteri, indirizzo, piano, mq, origini e hash
  foto). Si salva sul mark, quindi segue snapshot, restore e sync prod->dev.
  Nuovi scarti manuali e del supporter ricevono il riferimento dal sito
  pubblicato; le modifiche successive al motivo non lo cancellano.
- core/scarti-identita.js usa verificaIdentita del motore duplicati: copie
  comprovate restano scartate anche con nuovi ID, URL o portali e anche se
  l'annuncio originale non compare piu nel dataset. Il prezzo non modifica
  l'identita fisica. Via/titolo/mq simili senza prova non nascondono nulla;
  piani, civici o altri fatti incompatibili bloccano il riaggancio. Descrizioni
  condivise da piu unita dello stesso intervento non bastano.
- Il runner verifica i marks prima del dettaglio e nuovamente dopo la lettura:
  uno scarto con categoria prezzo riapre dopo un ribasso di almeno il 10%
  (soglia settings), rimuovendo anche gli alias. Gli altri scarti persistono.
  Il ripristino dalla UI della nuova copia rimuove il vecchio mark e gli alias.
- npm run scarti:memoria -- --snapshot <data.json|data.js> --env prod --archives
  prepara il piano storico in logs/scarti-memoria-prod-plan.json senza
  scritture D1. Usa solo ID/URL noti; --archives recupera gli output locali
  annunci-*.json. Nessuna inferenza dal solo titolo. --apply aggiunge soltanto
  i riferimenti mancanti, con backup preliminare e guardia updated_at contro
  modifiche concorrenti. Non cambia motivi, categorie, prezzi o decisioni.
- Applicare la migrazione 0013 sull'ambiente destinatario prima di attivare
  la nuova API. Gli scarti storici privi di riferimento conservano il matching
  per ID/URL; per proteggerli anche su ripubblicazioni serve il backfill.

Test: test-scarti-memoria.mjs (persistenza, nuovo scrape senza vecchia fonte,
ripristino, prezzo -10%, unita multiple, backfill concorrente) e il caso browser
nuovo scrape in test-dup-review-e2e.mjs.

## Prestazioni e catalogo compatto (D64)

La build conserva `site/data.js` per validazione e script locali e pubblica
`catalog-<hash>.js` (caricato dalla UI, compatibile con file://), il relativo
JSON e `catalog-manifest.json`. Codec e asset sono in
`core/catalog-codec.mjs` e `core/catalog-assets.mjs`. Le Functions usano
`core/published-data.mjs` con il binding ASSETS: il dataset non viene piu
incorporato nel codice del Worker. La tabella mostra 100 righe per pagina;
esportazioni, selezione completa e invii CRM mantengono l'intero risultato.

`test-performance.mjs` verifica equivalenza dei dati, cache degli asset,
checkpoint del runner, letture raggruppate e scritture D1.
`test-performance-e2e.mjs` verifica paginazione, CSV completo, collegamenti
diretti, ricerca e apertura file:// su Chromium con API simulate.
