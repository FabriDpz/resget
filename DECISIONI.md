# DECISIONI AUTOMATICHE — Radar multi-portale

## Indice operativo delle regole vigenti (2026-12-13)

Lettura: questa tabella è l'indice NORMATIVO corrente; il corpo del documento
resta la cronologia completa (decisioni, prove, resoconti di run, proposte
scartate). I valori numerici NON sono ricopiati qui: la fonte autorevole è il
modulo indicato (o il catalogo macchina-verificabile `core/criteri.mjs`,
controllato da `test-catalogo.mjs`). Una voce datata senza ID prevale su una
decisione numerata solo per la clausola che modifica esplicitamente. Il
valutatore unico è `core/valutatore.mjs` (`valuta()`, delega ad
`applyFilters`/`applyProfiles` in `core/filters.mjs`): raccolta
(`core/runner.mjs`), replay (`--reapply-filters`) e build (`build-site.mjs`)
usano la stessa funzione; `POLICY_VERSION` in `core/criteri.mjs` distingue un
cambio di policy da un nuovo annuncio.

### Criteri immobiliari comuni e per profilo

| Regola | Ambito | Stato | Fonte autorevole | Test |
|---|---|---|---|---|
| D2 criteri comuni (whitelist comuni, ≤3 km, residenziale, no aste/nuda proprietà/seminterrati, fail-open sui dati mancanti) | tutti i profili | vigente, integrata da D16/D17/D18/D27 | `core/filters.mjs` `applyFilters`; `core/geo.mjs` | `test-qualita-dati.mjs` |
| D2 eccezione prezzo: trattativa riservata/prezzo assente MAI (utente 22/11) | tutti | vigente | `detectTrattativaRiservata` | `test-text-rules.mjs` |
| D2 eccezione stato: ottimo/ristrutturato/nuovo MAI (utente 22/11) | tutti | vigente | `detectStatoFlipInutile` | `test-qualita-dati.mjs` |
| D2 scheda vuota <25 char non valutabile (22/11) | tutti | vigente; errore di rete ≠ scheda vuota (coda falliti) | `applyFilters` | `test-qualita-dati.mjs` |
| D16 area designata a poligono in UNIONE col raggio (oltre 3 km **e** fuori poligono → escluso) | tutti | vigente, integra il solo raggio di D2 | `core/area-designata.mjs`, `core/geo.mjs` | `test-area-designata.mjs`, `test-microzone.mjs` |
| D17 soglie BIG/SMA (superficie 45, SMA 150k, POI 25; BIG 160k e ≥2 camere confermati) | BIG/SMA | vigente salvo il tetto BIG, aggiornato il 2026-12-17; supera 55 m²/130k/POI 35 di D2 | `PROFILES` in `core/filters.mjs`; `MIN_POI_RANK` in `core/poi-config.mjs` | `test-catalogo.mjs`, `test-superficie.mjs` |
| Aggiornamento utente 2026-12-17: tetto BIG 160k → 170k | BIG | vigente; gli altri parametri BIG restano invariati | `PROFILES.big` in `core/filters.mjs` | `test-catalogo.mjs` |
| D18 profilo MIC (0 camere, 130k, 20 m²) + priorità BIG>SMA>MIC | MIC | vigente; **rimuove** la promozione monolocale≥55→camera di D17 (`MONOLOCALE_MIN_MQ` eliminata) | `PROFILES.mic`, `applyProfiles` | `test-superficie.mjs`, `test-catalogo.mjs` |
| Precedenza camere: planimetria verificata > dato portale > AI (provvisoria); discordanti → DA VERIFICARE; mancante ≠ zero | tutti | vigente (D2/D18/D19/D22) | `applyFilters`; `core/schema.mjs` | `test-qualita-dati.mjs`, `test-text-rules.mjs` |
| D22 conteggio camere max-per-frase + elenco vani vs tipologia | tutti | vigente | `camereDocumentateNelTesto`, `camereTestoDiscordanti` | `test-text-rules.mjs` |
| D19 vision: conf ≥0.8 → `camerePlanimetria`; sotto → solo `camereVision` (provvisorio); da sole foto mai definitivo | tutti | vigente | `vision-apply.mjs`, registro `vision-registro.json` | `test-vision-tasks.mjs` |
| D21 prezzo dal testo: vince verso l'ALTO o card <10k; ribasso forte con card plausibile → scheda tenuta + `prezzoDiscordante`; accessori/spese esclusi; rollback correzioni storiche | tutti | vigente, **supera** la clausola "il testo vince" del 2026-12-08 (sera,5) | `core/text-rules.mjs` `correggiPrezzoDaTesto`, `prezziNelTesto` | `test-text-rules.mjs` (fixture Ducati 160k/garage 15k) |
| Bilocale convertibile: prova testuale/AI conta per BIG | BIG | vigente (D2 bilocaliRule, D18) | `applyFilters` (convRe) | `test-catalogo.mjs` |
| 3 camere: BIG idoneo, SMA/MIC esclusi | per profilo | vigente | `applyFilters` | `test-catalogo.mjs` |
| Regole sul testo 2026-12-08 (sera,5): quota parziale, comune fuori da testo/alias, abitabilità negata (silenzio ≠ negata), C/2-C/3 non residenziali, seminterrato soggetto-prima (09/12), locato ≠ affitto (09/12) | tutti | vigenti, integrano D2 | `core/text-rules.mjs`, `core/filters.mjs`, `core/geo.mjs` | `test-text-rules.mjs`, `test-flip-pool.mjs` |
| Lead privati da affitto (utente 23/11): idoneità fisica BIG/SMA con tetto ∞, contatto manuale | ramo lead | vigente | `leadAffittoPrivato` | `test-qualita-dati.mjs` |
| Affitti → acquisto (utente 08/12): privati E agenzie, nessun vincolo BIG/SMA, ledger separato | ramo affitti | vigente | `core/affitto.mjs`, `core/affitto-config.mjs` | `test-affitto.mjs`, `test-ledger.mjs` |

### Raccolta e policy operativa

| Regola | Ambito | Stato | Fonte autorevole | Test |
|---|---|---|---|---|
| D4 volumi/pause/STOP fail-closed; deroga esplicita `--max-ads` ≤600 (09/12) | tutti i portali | vigente | `TETTO_D4`/`MAX_ADS_DEROGA` in `core/runner.mjs`; `core/human.mjs` | `test-collect-crash.mjs` |
| D27 soglia di raccolta 20 m² (minimo MIC) su tutti i portali standard | raccolta | vigente, **supera** i 40 del 21/11 e i 45 di D17; Colli resta 40 (D15/D24); token idealista/attico/bakeca da verificare live (PENDENTE) | costanti/URL per adapter; `fuoriTargetMq` in `core/runner.mjs` | `test-d27.mjs` |
| D14 aggregatori sempre in run + lock per-portale (exit 4 ≠ blocco exit 3); latestJson per mtime | runner | vigente | `core/run-lock.mjs`, `run-all.mjs` | `test-run-lock.mjs` |
| Cooldown 24h fisso su BlockedError (19/11, scelta utente: mai crescente); `--force` solo dopo verifica manuale | runner | vigente | `core/health.mjs`, registro `core/portal-health.json` | `test-health.mjs` |
| Selezione progressiva: uscita certa da ogni ramo vendita → geocode/POI saltati (contatore `enrichSaltati` nel summary); gli annunci restano nel JSON | runner | vigente (refactoring 11/12, §5.5 del prompt) | `core/selezione.mjs` `splitPerEnrich` | `test-selezione.mjs` |
| D9 browser reale per ricognizione/probe, Playwright unico motore di produzione | processo | vigente | `core/browser-probe.mjs`, `probe-archive/` | `test-browser-probe.mjs` |
| Replay: `--reapply-filters` non tocca lo storico prezzi (nessun falso evento); `--redetail` preserva i campi calcolati | runner | vigente (refactoring 11/12; catena notturna 09/12) | `core/runner.mjs` (REAPPLY/REDETAIL) | `test-replay.mjs` |

### Identità, memoria, economia, viste

| Regola | Ambito | Stato | Fonte autorevole | Test |
|---|---|---|---|---|
| D5 dedup (prezzo/mq/indirizzo, foto sha/dHash, testo copiato, copia+STALE) + estensioni D25 R1/R2/R3 | GLOBAL | vigente; R3 è pre-merge ASIMMETRICO (nessun ponte transitivo tra informati) | `core/dedup.mjs`, `core/photo-hash.mjs` | `test-dedup-origine.mjs`, `test-dedup-ponte.mjs` |
| Dedup AI (10/12): solo UNIRE, prova positiva + verdetto true + p ≥0.8 | GLOBAL | vigente | `core/dedup-ai.mjs`, registro `dedup-ai-registro.json` | `test-dedup-ai.mjs` |
| Ledger temporale (19/11): chiave cluster, ribasso solo sulla STESSA fonte, guard anti-crollo, idempotente per giorno | memoria | vigente | `core/ledger.mjs`, `ledger.json` | `test-ledger.mjs` |
| D7 aste/NPL: sezione separata, fuori da BIG/SMA/dedup/mediane/ledger standard | aste | vigente | `detectAuction`; `build-site.mjs` | `test-qualita-dati.mjs` |
| D6 mediane GLOBAL sui deduplicati; pool flip con "no" duri condivisi coi profili (ogni nuova esclusione in ENTRAMBI) | flip | vigente (regola permanente, sezione "Qualità dati"); dal 13/12 la negoziazione (D48) abbassa solo l'offerta, mai l'ordinamento | `core/flip.mjs` `analyzeFlip`/`analyzeMargine` | `test-flip-pool.mjs` |
| ~~D18 V3-Zone AFFIANCA RENO~~ | flip | **RIMOSSA** (D43, 12/12/2026): modello a zone eliminato dal radar e dal sito; resta valida la parte D18 sui profili MIC e sulla precedenza camere | `core/flip-zone.mjs`, `core/flip-zone-config.mjs` (eliminati) | — |
| D15/D24 Colli: 40 m², ≤40k (target 25k), quota ≥600 m E clima luglio ≥5 °C sotto Savena; ignoti → mai Selezionato, mai esclusione | colli | vigente; separato dal radar storico, NON in run-all | `core/colli-config.mjs`, `core/colli-filters.mjs`, `core/quota-colli.mjs` | `test-colli-filters.mjs` |
| D23 run Colli bloccato e vuoto → ultimo run utile con data e avviso | colli/build | vigente | `buildColli` in `build-site.mjs` | verifica manuale documentata in D23 |
| D20 scarti manuali / D26 preferiti: localStorage per chiavi `portale:id`+fonti+URL, sopravvivono al rebuild e al cambio fonte vincente; selezione CSV effimera | sito | vigenti | `core/scarti.mjs` + gemello UMD `core/scarti-core.js` (parità obbligatoria) | `test-scarti.mjs`, `test-sito-selezione.mjs` |
| D29 motivi di scarto con categoria + testo libero (sito e agente); affina il filtro solo il motivo con ≥12 caratteri E almeno una categoria utile; la convenienza (prezzo) resta memoria | sito+agente | vigente, affianca D20 | `core/motivi-scarto.mjs` + gemello UMD `core/motivi-scarto-core.js`, `core/motivi-report.mjs`, `scripts/motivi-scarto.mjs`, `answers.note_tags` | `test-motivi-scarto.mjs`, `test-motivi-report.mjs` |
| Link origine inattivo (utente 09/12): 'morto' NON esclude, badge ⚠ + telefono; backfill testo dall'origine | aggregatori | vigente | `core/verify-source.mjs`, `core/origini-cache.json` | `test-mitula-fonte.mjs` |
| Contatto telefonico sempre evidente (utente 09/12): mai inventato, precedenza adapter>JSON-LD>tel:>testo | tutti | vigente | `core/phone.mjs` | `test-qualita-dati.mjs` |
| D10 chat: LLM interprete, codice esecutore, stessi predicati della vista; D11 date best-effort, firstSeen distinto | sito | vigenti | `core/chat-actions.mjs`, `core/dates.mjs` | `test-chat-core.mjs`, `test-dates.mjs` |
| D45 lookup per URL nella chat: perimetro **tutti** gli annunci (non solo lista operativa), confronto su `url`/`urlOrigine`/`fonti[].url` con regola D36, nota «fuori lista», zero match → spiegazione deterministica | sito | vigente (estende D10) | `core/chat-actions.mjs` (`lookupByUrl`), `core/chat-core.mjs` | `test-chat.mjs`, `test-chat-core.mjs` |
| D46 semplificazione dell'interfaccia: nessuna informazione duplicata, cella di servizio unica (★/🏠/🗑/✔), sidebar a sezioni con viste per-portale solo se hanno dati, slot unico `#view-toolbar`, filtri in popover e chip/diagnostica collassati nel dettaglio | sito | vigente | `site-src/index.html`, `site-src/app.js`, `site-src/style.css` | `test-sito-selezione.mjs`, `test-sito-visitati.mjs`, `test-sito-scarti-agente.mjs`, `test-font-mobile.mjs` |
| D49 «Visitato» è uno stadio della Pipeline, non una vista: la voce «Visitati» sparisce dal sito, si arriva agli immobili visti con la vista Pipeline e il filtro Fase «Visitato» | sito | vigente (sostituisce la vista di D30) | `site-src/app.js` (vista `pipeline`), `core/pipeline-db.mjs` | `test-sito-visitati.mjs`, `test-pipeline.mjs` |
| D49 il 🏠 non regredisce una trattativa già avanti: la scrittura in pipeline dichiara `nonRegredire` e il server salta la fase più avanzata | pipeline/D1 | vigente | `core/pipeline-db.mjs` (`normalizeFase`, `saveFase`) | `test-pipeline.mjs` |
| D49 conferma «sei sicuro?» su OGNI cambio di stato che toglie/aggiunge una riga dalle liste operative (🏠, 🗑, ↩, 💾 fase, rimuovi pipeline); ★ e ☑ restano immediati, l'autosave del motivo non chiede conferma | sito | vigente | `site-src/app.js` (`apriConferma`/`confermaStato`), `site-src/style.css` (`#conf-modal`) | `test-sito-visitati.mjs`, `test-sito-selezione.mjs`, `test-sito-scarti-agente.mjs` |
| D50 la vista FLIP sparisce (colonna FLIP in «Tutti» + card dashboard bastano); il KPI prende il nome «FLIP analizzati» perché conta il pool operativo (stati senza margine esclusi), non il pool nudo della vecchia vista | sito | vigente (sostituisce la vista FLIP) | `site-src/app.js` (vista `tutti`, `renderDashboard`) | verifica manuale della sidebar + link legacy (suite `test-sito-*` esclusa da `test-all`) |
| D51 vista «Esclusi auto» nella sezione Selezione (dopo MIC): gli annunci che NESSUN profilo prende (BIG+SMA+MIC tutti «Escluso»), per rendere esplicito 341 = 49 selezionati + 292 esclusi automatici; colonna motivo dai `reasonCodes` + filtro Motivo con opzioni ricavate dai dati | sito | vigente | `site-src/app.js` (vista `esclusi`, `MOTIVI_AUTO`) | `test-sito-selezione.mjs` (§14) |
| D59 vista «Selezionati» nella sezione Selezione (prima di BIG): i selezionati dei tre profili in un unico elenco tabellare, colonna Profilo con badge (BIG > SMA > MIC, insiemi disgiunti) e filtro Profilo; i tre KPI di profilo in dashboard diventano una tile sola che apre la vista. Stesso insieme della Mappa, che resta il riferimento dell'invariante `Tutti = Selezionati (mappa) + Esclusi auto` | sito | vigente | `site-src/app.js` (vista `selezionati`, `PROFILI`, `profiloDi`, `profiloBadge`, `renderDashboard`, `renderNav`) | `test-sito-selezione.mjs` (§14) |
| D61 filtro «Selezione incompleta» dentro gli Esclusi auto: gli annunci in cui almeno un profilo (BIG/SMA/MIC) è escluso SOLO perché manca un dato (regex sui motivi in `site-src/app.js`, nessun cambio a `POLICY_VERSION`) sono isolati da una voce dedicata del filtro Motivo (sentinella `__incompleta__`); 60 su 318 sul payload 15/12/2026. |
| D12 radar solo locale + Pages; **D13 supera la clausola "sito pubblico" di D12**: gate password sull'INTERO sito | deploy | vigente | `core/site-auth.mjs`, `functions/_middleware.js` | `test-site-auth.mjs` |
| D60 provider AI di **esecuzione** = `chatgpt` via `codex exec` headless (abbonamento, nessuna API key), catena di fallback `chatgpt → ollama`, tetto dedicato `chatgptMaxCallsPerRun`; il Token Plan resta per lo sviluppo interattivo e non riceve traffico batch; prod Cloudflare invariata (`AI_PROVIDER = "token-plan"`) | AI | vigente (supera il default `token-plan` di D12/D38 per gli script) | `core/ai-codex.mjs`, `core/ai.mjs` (`TRANSPORTS`, `providerChain`, `withFallback`), `core/ai-config.mjs`, `ai-config.example.json` | `test-ai.mjs` |
| AI budget/cache: vision cloud qwen4-max default (utente 08/12 "il più accurato"); decision-model SOLO ranking additivo, mai veto; cache per state-hash/URL+task+modello | AI | vigenti (voci 08/12 sera 2-4, catena notturna 09/12) | `core/ai.mjs`, `core/decision.mjs`, registri vision/decision | `test-ai.mjs`, `test-ai-vision.mjs`, `test-decision.mjs` |

### Clausole superate (la cronologia resta nel corpo)

| Clausola superata | Fonte originaria | Superata da | Punto esatto |
|---|---|---|---|
| Superset server-side ≥45 m² (e ≥40 di raccolta) | D2 / campagna 21/11 / D17 | **D27** (11/12) | solo la soglia di RACCOLTA delle ricerche standard che alimentano MIC; i 45 m² di profilo BIG/SMA restano |
| SMA ≤130k, minSuperficie 55, POI ≥35 | D2 (testo originario) | **D17** (10/12) | solo i tre valori; BIG 160k e ≥2 camere confermati |
| Promozione "monolocale ≥55 m² vale come camera" (`MONOLOCALE_MIN_MQ`, `monolocaleIsCamera`) | D17 | **D18** (10/12) | un open space resta MIC a qualunque metratura; SMA richiede 1 camera separata documentata. Residuo locale in immobiliare.it rimosso dal refactoring 11/12 |
| "Il prezzo dichiarato nel testo vince sul campo API" (generico) | 2026-12-08 (sera,5) | **D21** (10/12) | il testo vince solo verso l'alto o su card implausibile; ribasso forte con card plausibile → scheda + `prezzoDiscordante` |
| Sito PUBBLICO su Pages | D12 (25/11 pomeriggio) | **D13** (25/11 sera) | gate password sull'INTERO sito, non solo chat |
| Default `--min-poi '35'` hardcoded nel runner | pre-D17 | refactoring 11/12 | allineato a `MIN_POI_RANK` (25): raccolta e build non divergono più |
| catRe che eccepiava C/2-C/11 come residenziali | pre-08/12 | 2026-12-08 (sera,5) | C/2 magazzino e C/3 laboratorio SONO non residenziali |
| Regex `semi[-\s]?interrato` (non matchava "seminterrato") | pre-08/12 | 2026-12-08 (sera,5) + 09/12 soggetto-prima | `sem(?:i[-\s]?)?interrat[oa]` + "seminterrato in vendita" |
| Proposta "gemelli con zona diversa" (merge per adiacenza) | 09/12 (notte, 2) | **scartata esplicitamente** | resta nel corpo come proposta non adottata: nessun merge su zone adiacenti |
| FLIP STALE come funzionalità autonoma (punteggio di permanenza sul mercato) e storico prezzi su D1 | 19/11 (ledger) / 10/12 (D38) | **D48** (13/12) | eliminati del tutto; restano solo i due segnali utili al flip (keyword venditore motivato, giorni dall'ultimo aggiornamento) come sconto sull'offerta |
| Etichetta "RENO" per l'analisi flip e sottostruttura `flip.reno` | D6 (24/11) | **D48** (13/12) | l'analisi si chiama **flip** e `ad.flip` è piatto: `a.flip.candidato`, non `a.flip.reno.candidato` |

### Decisioni aperte (proposte non approvate)

- Verifica LIVE dei token D27 idealista `dimensione_20`, attico `dimensione-20`,
  bakeca `20-0` (semantica verificata, valore no): al primo run un 404/risultati
  inattesi si trattano fail-closed (D4), poi eventuale probe browser reale (D9).
- "frazionabile" isolato nella convRe dei bilocali: la regex storica lo ammette
  come prova di convertibilità; il comportamento osservato è preservato
  (test-catalogo). Un eventuale irrigidimento (prova letterale di seconda
  camera) è una proposta di policy: richiede decisione esplicita del PO.

## D1 — Architettura: monorepo con core condiviso

- Root `C:\AI\radar-new` con `core/` (filtri, flip, POI, geocoding, dedup, helper browser) e una cartella per portale.
- `immobiliare.it/` resta funzionante com'è (codice già validato); i nuovi portali usano il core condiviso.
- Un unico sito finale in root `site/` generato da `build-site.mjs` root: nav con GLOBAL + tutti i portali.
- Il sito dentro `immobiliare.it/site/` resta come vista single-portal legacy (rigenerabile), non è più il punto d'ingresso principale.
- Motivazione: non riscrivere ciò che funziona; i moduli flip/POI erano già portale-indipendenti.

## D2 — Criteri identici su tutti i portali

- BIG ≤170k, ≥2 camere reali; SMA ≤150k, 1 camera reale; superficie minima 45 m²; priorità BIG; whitelist comuni; ≤3km dai centri abitati (o dentro l'area designata a poligono, D16); POI rank ≥25; solo residenziale; no aste nella ricerca standard; no nuda proprietà; no seminterrati. (Il tetto BIG è stato portato a 170k il 17/12; le altre soglie aggiornate da D17, 10/12: prima SMA ≤130k, 55 m², POI ≥35.) Dal 10/12 (D18) esiste anche MIC: 0 camere separate, ≤130k, ≥20 m², priorità BIG > SMA > MIC; la promozione "monolocale ≥55 vale come camera" è rimossa. Indice normativo corrente in testa al documento; catalogo macchina-verificabile in `core/criteri.mjs`.
- Dove il portale non espone un dato (es. planimetria, date, coordinate), l'annuncio resta **in valutazione**: il filtro corrispondente non inventa dati, viene marcato "non verificabile" e l'esito è deciso dai dati disponibili (fail-open sui dati mancanti, mai fail-closed silenzioso). Le camere non verificate su planimetria sono "dichiarate".
- **ECCEZIONE prezzo (regola utente 22/11/2026): trattative riservate MAI accettate** (di solito nascondono budget fuori scala). Prezzo assente, "trattativa riservata", "prezzo su richiesta/in agenzia" → escluso BIG e SMA con motivazione esplicita (`detectTrattativaRiservata` in core/filters.mjs). Il prezzo è il criterio cardine: qui fail-closed, non "in valutazione".
- **Stato senza margine flip (regola utente 22/11/2026): ottimo/ristrutturato/nuovo MAI nei target.** Un immobile già a posto non offre margine di rivalutazione → escluso BIG e SMA (`detectStatoFlipInutile` in core/filters.mjs) e **nascosto dalle liste del sito** (BIG/SMA/Tutti/Multi/Novità/Flip in site/app.js). Restano visibili: da ristrutturare, buono/abitabile, da demolire (escluso a parte), stato vuoto = in valutazione (D2).
- Le ricerche server-side usano il superset (≤170k, **≥20 m²** se supportato — D27, 11/12: il vecchio ≥45/≥40 escludeva alla fonte il segmento MIC —, ≥1 locale) e i profili si applicano lato script, come su immobiliare.it. Il minimo di PROFILO (45 BIG/SMA, 20 MIC), la soglia di RACCOLTA (20 standard, 40 Colli) e il parametro che ciascun portale accetta sono tre grandezze distinte: vedi `test-d27.mjs` e le `strategia.md` per i token nativi.
- **Geocoding profondo (22/11/2026)**: gli annunci "Coordinate non disponibili" si recuperano a 3 livelli (`geocodeAds` in core/enrich.mjs, rilanciabile offline con `node geocode-deep.mjs`): ① tabella frazioni/quartieri **verificata via Nominatim** (`node core/verify-frazioni.mjs` → core/frazione-cache.json; solo place tipizzati suburb/village/hamlet…, comune nel display_name, ≤12 km dai centri; MAI coordinate scritte a mano); ② Nominatim su indirizzo strutturato, indirizzo estratto dal titolo/descrizione (`indirizzoDaTitolo`); ③ zona come place (~±1 km, dichiarato in `geocodeFonte`). Il filtro ≤3 km resta il giudice. Run 22/11: 272/353 recuperati (trovit 174/180), 12 BIG + 3 SMA emersi; i residui sono località di ALTRI comuni (Suviana, Tivoli, Bisano…) listate sotto "Bologna" dall'aggregatore → esclusione corretta.
- **Scheda vuota non valutabile (22/11/2026)**: descrizione assente o <25 caratteri (trovit "RIF") → escluso BIG e SMA, fail-closed come il prezzo. Emersi e corretti anche: seminterrato COME unità in vendita ("vendita ampio seminterrato"), cessione attività commerciale ("Forno in vendita – attività avviata"), comune fuori whitelist nel titolo ("A CASTEL BOLOGNESE").

## D3 — Categorizzazione dei 24 portali (verificata con probe Playwright)

Esiti reali dei probe in `probe-archive/probe-report.json` e nelle `strategia.md` per cartella. Categorie:

| Categoria                    | Portali                                                | Trattamento                                                                                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portali generalisti          | idealista, casa.it, wikicasa, subito, attico           | scraping completo BIG/SMA + flip                                                                                                                                                                               |
| Aggregatori                  | trovacasa, trovit, mitula, casaclick(?), flatsearch(?) | scraping se accessibili; in dedup la fonte primaria vince sempre                                                                                                                                               |
| Reti di agenzie              | tecnocasa, tecnorete, tempocasa, remax                 | scraping se accessibili; alto tasso di duplicati atteso                                                                                                                                                        |
| Privati/P2P                  | casadaprivato, bakeca                                  | scraping se accessibili; interessanti per STALE (no provvigione)                                                                                                                                               |
| Login obbligatorio           | facebook marketplace, nextdoor                         | Facebook: login fatto → Marketplace **0 BIG/SMA** (fonte primaria differita); **26/11: adapter GRUPPI costruito** (`facebook/adapter.mjs`, OPT-IN, canale listing embedded + post di testo, tetto per gruppo, fail-open sui campi mancanti) → fonte P2P complementare. Nextdoor: login **non richiesto**, la fonte è una bacheca di oggetti usati (0 immobili).         |
| Aste/NPL/enti                | prelios, dovalue, agenziademanio, invimit              | fuori dai criteri standard (noAste): sezione dedicata "ASTE & NPL", non entrano in BIG/SMA/RENO/STALE standard                                                                                                 |
| Patrimonio bancario dismesso | proprieta.intesasanpaolo                               | **NON aste giudiziarie** (vendita diretta, "manifestazione di interesse"): entrerebbe nei criteri standard, ma a Bologna il patrimonio è **solo non residenziale** → DEFERRED con adapter pronto |
| Rent-to-buy                  | caasa                                                  | verifica: se non ha listing di vendita, sezione informativa                                                                                                                                                    |
| Fronte speciale (D15)        | colli (adapter sintetico multi-fonte)              | ricerca separata colli/appennino BO+MO ≤40k (D24) con criteri climatico e altimetrico hard; NON in run-all (`npm run radar:colli`); flatsearch attiva, wikicasa/subito differite (403 al probe HTTP 09/12) |

*(la tabella viene aggiornata con gli esiti reali dei probe)*

## D4 — Policy anti-bot (identica per tutti, fail-closed)

- Browser reale Playwright con profilo persistente per portale (`<portale>/profile/`), pause umane 2–6s, ~1 annuncio ogni 5–10s, scroll graduale.
- Cookie banner: "rifiuta/continua senza accettare" quando possibile, altrimenti accetta il minimo.
- CAPTCHA / 403 / 429 / challenge → STOP graceful, salvataggio parziale, nessuna tecnica di aggiramento (no proxy rotation, no fingerprint spoofing aggressivo, no solving di CAPTCHA).
- Login solo dove l'utente lo fornisce manualmente (profilo persistente); mai credenziali nel codice.
- Volumi personali: max ~200 annunci per portale per run, max 40 pagine listing.

## D5 — Deduplicazione cross-portale (GLOBAL)

- Chiave primaria: stesso immobile = (comune, prezzo ±1%, superficie ±2m²) oppure (indirizzo normalizzato uguale + prezzo ±2%).
- **Foto = prova definitiva (08/12/2026)**: sha1 dei byte uguale o dHash 8×8 con Hamming ≤6 (anche hash specchiato: i portali ribaltano le foto) → stesso immobile, a prescindere da mq/indirizzo ritoccati (caso reale 75↔82 mq stesso appartamento). Richiede stesso comune. Blocco aggiuntivo per hash foto (`photoIndex`), cache `photo-hash.json`. Hash calcolati dalle foto scaricate in media/.
- **Testo copiato (08/12/2026)**: shingles 3-char della descrizione con overlap ≥0.85 + prezzo identico → match anche senza foto e senza comune strutturato.
- **Copia sostanziale + prezzo STALE (10/12/2026)**: gli aggregatori non propagano i ribassi (caso reale: subito 661078728 ribassato 140k→130k, la copia bilocale.it/caasa restava a 140k e i bucket prezzo ±2k non la confrontavano mai). Regola: contenimento ≥0.75 su ≥200 shingles + Jaccard ≥0.45 (≥0.50 se il testo corto supera 350 shingles: due testi lunghi DIVERSI della stessa zona arrivano a 0.48) + mq ±3 + coordinate <500 m + prezzo ±15%, con veto su zona/piano/civico in conflitto (il civico si legge anche dal testo, "n. 20"). Confronto geografico MIRATO sulle sole coppie entro 500 m fuori dai bucket prezzo: niente bucket geo allargati (creavano ponti falsi, megacluster da 43 verificato e scartato in calibrazione).
- **R1 indirizzo+civico (10/12/2026)**: stesso indirizzo normalizzato con civico dichiarato da entrambi + mq ±3 + prezzo ±15% + coordinate ≤150 m, senza conflitto di piano → match anche se la descrizione è stata riscritta (D25).
- **R2 copia di testo su coordinate (10/12/2026)**: Jaccard ≥0.55 su ≥150 shingles + coordinate ≤200 m + mq ±3 + prezzo ±15% → match anche con indirizzi scritti in modo diverso (D25).
- **R3 assorbimento card "cieche" (10/12/2026)**: pre-merge 1:N fuori da `similarity()` — ogni card cieca di aggregatore (boilerplate <220 char, senza indirizzo/mediaHashes/agenzia vera né origini) con stesso prezzo esatto + mq ±2 + nessun veto fisico viene assorbita da UN SOLO annuncio informato (il più ricco). Percorso A: zone dichiarate da entrambi → compatibilità di zona. Percorso B: l'informato non pubblica la zona (trovacasa/subito) → coordinate ≤300 m, con veto se il punto dell'INFORMATO è un centroide di zona (stesso punto esatto su ≥3 annunci: mitula/caasa geocodificano il quartiere, la cieca può starci sopra per natura). Le cieche con `origini` o con verdetto AI restano al clustering (D25).
- **Fase 3 imbuto AI — giudice "stesso_immobile" (10/12/2026, `dedup-ai.mjs` + `core/dedup-ai.mjs`)**: le coppie che le regole non osano fondere (stessa zona, mq ±3, prezzo ±15%, coordinate <800 m, NESSUN veto fisico) e con una prova di legame positiva (Jaccard ≥0.35, titolo significativo o via citata nel testo dell'altro; mai card-boilerplate) vanno al decision-model con domanda `noul`. Fusione SOLO con true e probabilità ≥0.8 (più severo del ranking 0.6: una fusione sbagliata nasconde un annuncio); i NO e le risposte sotto soglia sono registrate e non hanno effetto. L'AI può solo UNIRE, mai separare. Cache per coppia+state-hash (`dedup-ai-registro.json`), budget 20 coppie/run in run-all (`--dedup-ai-max`, saltata con `--no-decision`); fallback su chat aiJson se bl non è disponibile (il decision-model-preview scade il 14/12). Primo run live 10/12: 12 coppie, 2 fusioni vere (stesso Rif. d'agenzia), 10 "diversi" corretti.
- Conferme che alzano il punteggio: stessa agenzia, titolo/descrizione simili (token overlap), camere/locali uguali, stessa foto (URL hash dove disponibile).
- Soglia: match automatico se punteggio ≥ 0.75 (da calibrare); sotto soglia restano distinti.
- Vincitore del cluster: fonte primaria > aggregatore; a parità, portale con più dati (planimetria, coordinate, date). Ordine preferenza: immobiliare > idealista > casa.it > wikicasa > subito > agenzie > aggregatori > P2P minori.
- Il cluster conserva TUTTI i link (campo `fonti[]`): nessun annuncio viene perso, in GLOBAL si mostra una riga per immobile.
- **Estensioni D25 (10-11/12/2026)**: R1 indirizzo+civico, R2 copia-testo su coordinate, R3 assorbimento asimmetrico delle card cieche (pre-merge 1:N, nessun ponte transitivo tra informati — `test-dedup-ponte.mjs`). Dettagli e veti nella sezione D25.
- Gli annunci ASTE/NPL non entrano nel dedup standard (modello di vendita diverso).

## D6 — GLOBAL: statistiche flip

- Dashboard globale: annunci unici vs totali, duplicati rimossi, copertura per portale, distribuzione prezzi €/m² per comune/zona, candidati RENO (verde/giallo/rosso), STALE alto/medio, annunci multi-portale (indice di "stanchezza" cross-portale), migliori occasioni per ROI.
- Le mediane ARV per RENO in GLOBAL si calcolano sul dataset deduplicato (più comparabili, meno duplicati drogati).

## D7 — Aste/NPL: sezione separata, non flip standard

- Le aste hanno prezzo base ≠ prezzo di vendita, rischi legali (occupazione, diritti), tempi certi: i criteri ROI RENO non sono applicabili senza perizia.
- Decisione: raccoglierle (se accessibili) con schema ridotto (indirizzo, prezzo base, data asta, lotto, link) in sezione "ASTE & NPL" del sito, escluse da BIG/SMA e dal dedup standard.

## D8 — Ordine di lavoro

1. Core condiviso + package.json root.
2. Probe Playwright di tutti i 24 portali (rapporto accessibilità/anti-bot/struttura).
3. Adattatori di scraping per i portali accessibili, in ordine di valore: idealista, casa.it, wikicasa, subito, poi agenzie e aggregatori.
4. Dedup + build GLOBAL + sito unificato.
5. Validazione end-to-end nel browser.

## D9 — Architettura ibrida: browser reale per capire, Playwright per raccogliere

- **Copilot Browser** (plugin Chrome, `chat.agentHost.browserUse.enabled`, tool `browser-use-*`) controlla il browser reale dell'utente **solo in chat, agent-driven**: ricognizione portali nuovi/DIFFERITI, diagnosi DOM cambiato, handoff login/2FA/CAPTCHA all'utente (sensitive step).
- **Playwright resta l'unico motore di produzione** (`npm run radar`): deterministico, schedulabile, profili persistenti per portale, ritmo D4. Il browser reale non è un bypass anti-bot: challenge → STOP come sempre.
- Ponte tra i due mondi: `core/browser-probe.mjs` — funzioni probe scritte per girare sia nel guest code di `run_javascript` sia in `page.evaluate` Playwright, output compatibile con `probe-archive/probe-report.json`.
- CLI: `npm run probe:save -- --id <p> --file <json>` (valida + archivia in `probe-archive/probe-agent-<id>.json`, merge per step); `npm run probe:verify -- --id <p> --from-archive|--live` (verifica le `probeChecks` dichiarate dall'adapter; exit 2 = selettori rotti, exit 3 = blocco D4).
- Gli adapter dichiarano asserzioni verificabili in `probeChecks` (primo: wikicasa). Runbook completo in `.github/copilot-instructions.md`.
- Il login nel browser reale **non** travasa nei profili Playwright: `npm run login` resta il flusso per la raccolta.

## D10 — Chat del sito ("stile Rufus"): LLM interprete, codice esecutore, server locale

- **Richiesta utente (24/11/2026)**: ricerca conversazionale dei candidati immobili nella dashboard, con lo **stesso LLM indicato in configurazione** (`ai-config.json` → `core/ai-config.mjs`: token-plan / deepseek / ollama). Nessuna configurazione AI nuova.
- **Pattern**: il modello NON riceve l'intero dataset e non inventa dati. Traduce la richiesta in UNA azione JSON (`filter | rank | compare | answer | clarify`); il server la valida (`normalizeAction`, fail-closed: azione ignota → clarify) e la esegue sui dati reali di `site/data.js` (`core/chat-actions.mjs`, modulo puro testato). Il commento del modello vede solo le righe risultato (max 10-12) o le schede degli annunci citati (max 4, descrizione troncata a 900 caratteri).
- **Server locale** `chat-server.mjs` (`npm run chat`, default http://localhost:8787, bind 127.0.0.1): solo moduli Node built-in, nessuna dipendenza nuova. Serve `site/` e fa da proxy AI: **le API key restano lato server, mai nel browser**. Budget fail-closed: max chiamate/ora = `maxCallsPerRun` (default 60). `data.js` ricaricato a ogni richiesta se cambiato (rigeneri il sito senza riavviare).
- **Progressive enhancement**: il sito resta statico e apribile con doppio clic. Senza server (o senza config AI) il pannello chat spiega come attivarla; il resto della dashboard non dipende dalla chat.
- **UI**: pannello laterale a scomparsa (bottone 💬 in topbar), card annuncio cliccabili → dettaglio in tabella; le azioni `filter`/`rank` si applicano anche alla tabella (predicato `chatMatch` in `site-src/app.js` allineato a `matchFilter` in `core/chat-actions.mjs`). Storia in sessionStorage (max 12 turni); follow-up via contesto risultati dell'ultima azione. Pannello **ridimensionabile trascinando il bordo sinistro** (min 300px, max 94vw; doppio clic = reset 380px; frecce ←/→ col separatore a fuoco; larghezza persistita in localStorage; su mobile full-width, resizer nascosto). **Stop della richiesta in corso**: durante l'attesa il bottone invio diventa ■ rosso (AbortController sul fetch; anche Esc ferma la richiesta senza chiudere il pannello); la domanda interrotta è rimossa dalla history per non confondere il turno successivo.
- **Perimetro**: la chat cerca nella lista operativa flip (comuni ammessi, no affitti, no stati senza margine) — stessi predicati della UI. Prezzi/ID mostrati sono sempre quelli reali del dataset.
- Test: `node test-chat.mjs` (azioni, normalizzazione fail-closed, `aiChat` con fetch mockato).
- **Tema dark** (24/11, richiesta utente): l'intera dashboard usa una palette scura definita nelle variabili `:root` di `site-src/style.css` (`color-scheme: dark`); nessun colore hardcoded fuori dalle variabili, badge verde/giallo/rosso con fondi scuri dedicati. Le foto annuncio restano su fondo chiaro (`--img-bg`) per leggibilità delle planimetrie.

## D11 — Data di pubblicazione: raccolta best-effort su tutti i portali

- **Richiesta utente (24/11/2026)**: scaricare anche la data di pubblicazione in tutto il processo di scraping. Il campo `pubblicatoIl` esiste già nello schema (`core/schema.mjs`) ma solo ~9 portali su 19 attivi lo valorizzavano (subito, immobiliare, trovit, caasa, bakeca, mitula parziale, millecase…).
- **Meccanismo centrale**: `core/dates.mjs` + hook nel runner condiviso (`core/runner.mjs`, dopo `scrapeDetail`): `fillDates(ad, page)` normalizza le date dell'adapter e, **solo se mancanti**, legge i JSON-LD (`datePublished`/`datePosted`/`dateCreated`/`uploadDate`, update: `dateModified`) dalla pagina di dettaglio GIÀ aperta — zero navigazioni extra, zero costo anti-bot. La fonte esplicita dell'adapter vince sempre sul JSON-LD. Mai throw: pagina senza ld+json → campo vuoto.
- **Mai inventare date**: se il portale non espone la data, il campo resta '' (D2). Per la negoziazione flip (D48) conta `aggiornatoIl` (giorni dall'ultimo aggiornamento dell'annuncio); il ledger resta la fonte robusta per l'anzianità osservata dal radar, esposta nell'annuncio come memoria del radar.
- **Vale per tutte le prossime esecuzioni** di `npm run radar` (runner condiviso). Lo scraper autonomo di immobiliare.it già raccoglie `createdAt`/`updatedAt` e non è toccato. Gli adapter con date testuali proprie possono usare `normDate` (ISO, epoch s/ms, dd/mm/yyyy, "12 marzo 2026", oggi/ieri).
- Test: `node test-dates.mjs` (8 casi). Verifica live differita alla prossima esecuzione regolare (richiesta utente: nessun probe dedicato adesso).

### 2026-11-24 (5) — Falsi positivi nella classifica RENO (segnalazione utente)

Utente: "tra i top ho 2 locali non abitabili e una casa completamente da demolire". Cause e fix:

- **Gap RENO vs BIG/SMA**: `analyzeReno` applicava solo un sottoinsieme dei "no" duri. La casa da demolire (attico 52223207, ROI fittizio 103,6%) era esclusa da BIG (`detectDemolizione`) ma non da RENO, perché il campo stato diceva "Da ristrutturare". Ora il pool RENO applica anche `detectDemolizione`, `detectNoResidenza`, `detectIpoteticoResidenziale` (core/flip.mjs).
- **Locale commerciale non riconosciuto**: wikicasa 27261043 ("LOCALE COMMERCIALE … proponiamo in vendita locale commerciale di 46 mq") aveva tipologia "Appartamento" e nessuna categoria catastale nel testo → sfuggiva a `detectNonResidential`. Aggiunta regola: dichiarazione esplicita "locale/spazio commerciale" come soggetto nelle prime 2 frasi della descrizione (mai come riferimento di zona, mai dopo i contatti d'agenzia).
- Risultato dopo il rebuild: i 2 falsi positivi fuori dal pool; nuovo top RENO = bilocale Santa Viola 75k (ROI 27,8%, capitale ~92k), attico Mazzini 130k (22,4%).
- Test: `node test-flip-pool.mjs` (7 casi, inclusi i contro-casi: demolizione già eseguita, "vicino al locale commerciale").
- **Nota budget**: il capitale RENO include lavori stimati (600 €/m² ristr.) — un ROI alto su mq grandi può comunque richiedere un capitale oltre la disponibilità dell'utente. Parametri in flip-config.mjs; eventuale tetto di capitale in chat: chiedere.

### 2026-11-25 — D12: Produzione su Cloudflare Pages (free tier), radar solo locale

Decisione utente: il radar (Playwright) gira **manualmente in locale**; su Cloudflare si pubblica solo il risultato. Il radar NON può girare sui Worker free (niente Chromium, limite CPU 30s, run full ~200 min misurati).

Architettura:
- **Sito**: Cloudflare Pages, progetto `radar-flip` → https://radar-flip.pages.dev, account **dalpozzo.business@gmail.com** (`fe112f8917fa917595f44152d2fb6059`, impostato via `CLOUDFLARE_ACCOUNT_ID` in scripts/deploy.mjs — wrangler.toml Pages non accetta account_id). ATTENZIONE: il token OAuth può vedere più account; il primo deploy finì per errore su M.diaco@alimentiamolasalute.org, progetto cancellato e rifatto.
- **Deploy**: `npm run deploy` = build-site → scripts/build-cf.mjs (statici in dist-cf/ + `wrangler pages functions build --outdir` → _worker.js, con data.mjs generato nella root come modulo ES dei dati) → `wrangler pages deploy --branch main`.
- **Chat online**: Pages Functions in functions/api/ (chat.js, chat/status.js, _middleware.js). Logica condivisa con locale in **core/chat-core.mjs** (handleChatCore); chat-server.mjs locale delega allo stesso nucleo. LLM via fetch diretta (token-plan base URL `https://token-plan.ap-southeast-1.maas.aliyuncs.com`, NON dashscope: la key sk-sp- vale solo lì).
- **Segreti produzione** (wrangler pages secret put, mai nel repo): AI_API_KEY (token-plan), CHAT_PASSWORD. Vars non segrete in wrangler.toml: AI_PROVIDER, AI_MODEL, CHAT_MAX_CALLS_PER_HOUR=60. Budget orario best-effort per isolate.
- **Protezione**: ~~sito PUBBLICO~~ → **INTERO SITO PROTETTO DA PASSWORD** (decisione utente 25/11 sera, supera quella del pomeriggio: "mi chiede la password ma se non la inserisco non mi blocca" — la password sulla sola chat non bastava). Cloudflare Access resta rimosso; il gate è nel Worker, senza servizi esterni. Dettagli in D13.
- **Ambienti**: develop locale = `npm run radar` + `npm run chat` (immutato); anteprima worker locale = `npm run cf:dev` (workerd, secrets da .dev.vars gitignored); produzione = Pages branch main.
- Test: test-chat-core.mjs (8, LLM mockato, contratto fail-closed condiviso). Verificato end-to-end in produzione (rank roi → 3 risultati reali).

### 2026-11-25 — D13: Gate password sull'INTERO sito (supera il sito pubblico di D12)

Decisione utente (sera): senza password giusta **non si vede nulla**, non solo la chat. Riusa il secret **CHAT_PASSWORD** già configurato (nessun secret nuovo; il nome resta per compatibilità).

Architettura:
- **core/site-auth.mjs**: pagina login HTML (form POST `/__login`), cookie `radar_site` = `scadenza.firmaHMAC-SHA256(scadenza)` firmato con CHAT_PASSWORD (WebCrypto, gira nel Worker), HttpOnly+SameSite=Lax, **30 giorni**, `Secure` **solo quando la richiesta è https** (11/12: su `http://` locale il browser scartava il cookie e il login non attecchiva mai — stesso pattern già usato per il cookie agente `radar_agent`; senza `request` il default resta prudente `Secure`). Confronti a tempo costante su password e firma.
- **functions/_middleware.js (radice)**: gate su ogni richiesta. Cookie valido → next(); POST /__login con password giusta → 303 + Set-Cookie; `/api/*` non autenticato → 401 JSON; tutto il resto → 401 pagina login. Fail-closed (D2): secret mancante = 503, sito chiuso. X-Chat-Auth ancora accettato sulle sole API (client legacy).
- **functions/api/_middleware.js**: difesa in profondità, stesso contratto (cookie o header).
- **scripts/build-cf.mjs**: `_routes.json` ora **custom con include ["/*"]** (non più generato da wrangler, che coprirebbe solo /api/*): ogni richiesta, asset inclusi, passa dal Worker; gli asset arrivano via next() → env.ASSETS dopo il gate.
- **TRAPPOLA Pages scoperta sul campo**: il gate DEVE stare in `_middleware.js` radice, NON in `functions/index.js`: i moduli index matchano solo il path esatto `/`, i middleware matchano ogni path (`/data.js`, `/app.js`, …). Con index.js gli asset con estensione passavano dritti (200) — bucando il gate. Niente `_routes.json` exclude.
- **Client (site-src/app.js)**: prompt password rimosso; al 401 messaggio "ricarica la pagina" (il gate serve la pagina di login al reload). Chat e sito condividono lo stesso accesso.
- Test: **test-site-auth.mjs** (12 unit, WebCrypto/Request globali di Node, inclusa la regola `Secure` solo su https) + smoke end-to-end su `wrangler pages dev` (9: /, /data.js, /api/* bloccati senza cookie; login errata resta fuori; login giusta apre tutto; cookie manomesso → login).
- **Temi grafici** (utente 25/11 sera): 6 palette dal chiaro allo scuro — **chiaro ☀️ / nebbia 🌤️ / seppia 📜 / crepuscolo 🌇 / ardesia 🌆 / notte 🌙** (default notte = storico; **crepuscolo** aggiunto 12/12 è la via di mezzo tra temi scuri e chiari: fondo grigio-blu medio, testo quasi bianco). Selettore in topbar (`#f-tema`); `site-src/theme.js` applica `data-theme` su `<html>` prima del CSS (niente flash), scelta in localStorage `radar-theme`. Tutti i colori del CSS passano da variabili (sidebar/badge/chat inclusi). La **pagina di login** (core/site-auth.mjs) ha le stesse 6 palette inline + selettore: legge/scrive lo stesso localStorage (stessa origine), quindi la scelta vale ovunque.
- **Routing per vista** (utente 25/11 sera): ogni vista ha un URL salvabile come preferito — **hash routing** `#/<portale>/<vista>?params` (niente regole server: funziona su Pages dietro il gate, in locale e via file://). Params: `q` (ricerca), `zona`, `stato`, `extra` (esito/semaforo/fascia), `sort=colonna:dir`, `open=<id>` (dettaglio aperto), `cf=<JSON filtro chat>`, `cr=<ids classifica chat>`. Cambio vista → pushState (back/forward tra viste); filtri/ordinamenti → replaceState con debounce 250ms sulla digitazione (history pulita). Hash sconosciuto → dashboard. Implementato in site-src/app.js (stateToHash/applyHash/syncHash/onHashNav); i select dell'URL si applicano dopo il ripopolamento di render(). Verificato nel browser: reload ripristina filtri+ordine+dettaglio, deep-link portale/vista/aste, filtro e classifica chat via URL, KPI dashboard, drawer mobile.

## Log decisioni operative

*(append durante l'esecuzione, con timestamp)*

### 2026-11-23 (4) — Fase 3: audit filtri nativi delle 10 agenzie senza filtri server-side

Audit read-only (≤2 fetch/sito, nessun JS, nessuna POST) delle form di ricerca. Esiti nelle `strategia.md` per portale. Sintesi:

- **Adapter aggiornati** (effetto leva: meno candidati = meno dettagli visitati = meno token AI):
  - **ars**: query prezzo + `in_cat=41` (Appartamento) + `custom_field[custom-number]=40-1000` (mq server-side). Verifica: HTTP 200, 0 link come la vecchia query solo-prezzo (portfolio ≤160k vuoto oggi, comportamento invariato); probe live exit 0. Espone anche filtro stato "Da ristrutturare" (riserva).
  - **alfaeomega**: + `cod_tipologia=3` (Appartamento). Espone anche vani/camere min/max e zone (riserva se il portfolio cresce).
- **Scoperte documentate, non ancora adottate**: grandicase ha una ricerca GET `task=search` con catid/prezzo (HTTP 200; contenuto risultati da confermare col browser); mondore `min-area` è testo libero con meta_query numerica (il "bug preset" del 22/11 potrebbe essere un artefatto — da ritestare live prima di alzare 30→40); reportimmobiliare cerca via AJAX `tt_ajax_search` (reverse dei campi necessario).
- **Nessun filtro utile**: toscano (Blazor, filtri solo JS), vivacasa (ricerca avanzata rotta anche con preset validi), cavallo (POST già ottimale, niente mq/locali), giacopini (già ottimale).
- **millecase**: già massimo filtraggio REST possibile. Il 401 segnalato dall'audit è un **falso allarme**: riverifica diretta HTTP 200 con la anon key dell'adapter.

### 2026-11-23 (3) — Provider AI a tre alternative + Fase 2 residui (regola utente)

**Richiesta utente**: nel cambio modello dare anche la possibilità di selezionare i modelli dall'Ollama locale; Ollama deve restare UNA delle alternative ad Alibaba o Deepseek; per Deepseek l'utente ha una API key specifica (dedicata, distinta dal Token Plan).

**Provider parametrici** (`core/ai-config.mjs`, flag `--provider` / env `RADAR_AI_PROVIDER` / `ai-config.json`):
- `token-plan` (default): Alibaba Token Plan, `~/.bailian/config.json`, path `/compatible-mode/v1/`. Modelli: qwen3.8-flash (ECO default) → qwen4-max-preview.
- `deepseek`: API diretta `https://api.deepseek.com`, key dedicata da env `DEEPSEEK_API_KEY`/`RADAR_DEEPSEEK_API_KEY` o `~/.radar-ai.json` `{"deepseekApiKey": "..."}` (fuori dal repo, MAI nel codice/chat). Modelli: deepseek-chat (default), deepseek-reasoner.
- `ollama`: locale `http://localhost:11434/v1`, nessuna key, **costo token ZERO**. Modelli = tag locali (`--list-models` li elenca via `/api/tags`); default qwen3.5:4b. Modelli "thinking": `reasoning_effort: 'none'` obbligatorio, altrimenti i 220 token finiscono nel reasoning e il content è vuoto.
- Cache per provider+modello+hash(SYSTEM)+hash(testo): una risposta locale non si mescola con una cloud; SYSTEM diverso = domanda diversa.

**Fase 2 — coda residui** (`ai-residui.mjs`, registro `ai-residui.json`): entra SOLO chi è escluso da BIG/SMA esclusivamente per ragioni AI-risolvibili (camere/convertibilità, stato, indirizzo). Task `indirizzo`: l'AI estrae solo l'indirizzo testuale, le coordinate restano Nominatim (mai geocoding AI). Confidence <0.8 o campo nullo → rifiutato, registrato (non si ripaga), annuncio resta escluso (D2).

**Integrazione filtri** (`applyFilters`): priorità planimetria verificata > dato strutturato portale > `camereAI` (riempie i buchi, non smentisce); `convertibileAI === true` con evidenza conta come prova di convertibilità bilocale; fonte tracciata (`fonteCamere`, badge "AI" nel sito con confidence nel tooltip).

**Primo run reale (ollama/qwen3.5:4b, costo zero)**: 27 chiamate, ~12.5k token locali, 14 accettati / 12 rifiutati fail-closed. 1 recupero SMA reale (caasa-1703372597, bilocale 59 m² Corticella: camere mancanti → AI 1 camera conf 0.95 → SMA Selezionato). Lezione: il modello locale aveva allucinato convertibilità da "da personalizzare" → SYSTEM irrigidito (solo frasi esplicite di ricavabilità seconda camera), voce rimossa e rianalizzata. I rifiuti mitula/trovit (conf 0.1) sono schede tronche: correttamente non recuperabili.

**Fix regole emersi dai residui**: cantine/solai/box listati da attico nelle ricerche residenziali → `detectNonResidential` legge la tipologia dal titolo ("Cantina/Solaio in vendita"); "magazzino seminterrato" come unità in vendita → `detectSeminterratoDaTesto` (protezione parola prima dello strip vani accessori; `semi[-\s]?interrato` NON matcha "seminterrato", serve alternativa esplicita). Test: 145 qualità dati + 26 AI, tutti OK.

### 2026-11-23 (2) — AI sugli annunci: pipeline a imbuto, modello parametrico (regola utente)

**Richiesta utente**: dare a Qwen il potere di interpretare gli annunci minimizzando i token; sfruttare al massimo i filtri nativi sito per sito (effetto leva: meno candidati = meno consumo); modello switchabile in modo parametrico (fino a qwen4-max-preview).

- **Architettura approvata — pipeline a imbuto**: filtri nativi server-side (già auditati 22/11) → regole core (regex/schema/geocode/POI, costo zero) → **AI solo sui residui ambigui** il cui esito dipende dal campo mancante. Mai AI su annunci già decisi. Misura iniziale: 421 unici, 370 con ≥1 ambiguità, ma la maggioranza si risolve senza AI.
- **5 leve di risparmio**: ① filtri nativi al massimo; ② solo residui; ③ prompt minimale (frasi pertinenti al campo, ≤700 chars, non la descrizione intera); ④ cache persistente `ai-cache.json` con chiave `portale:id|task|modello|hash(system)|hash(testo)` — annuncio invariato mai ripagato, SYSTEM diverso = domanda diversa; ⑤ modello ECO di default.
- **Core**: `core/ai-config.mjs` (modello parametrico: `--model` > env `RADAR_AI_MODEL` > `ai-config.json` > default `qwen3.8-flash`; credenziali da env o `~/.bailian/config.json`, MAI nel repo; `maxCallsPerRun` 60, `minConfidence` 0.8) + `core/ai.mjs` (`aiBatch` con cache/budget/pausa gentile, stop su 401/403, errori per-item mai fatali; `frasiPertinenti`; `aiFieldOk` fail-closed).
- **Fase 1 realizzata — `ai-lead-privati.mjs`**: verifica "privato caso per caso" dei lead affitto. Seleziona solo i lead in scope non ancora verificati, chiede chi pubblica con output JSON `{privato, confidence, evidenza}`, scrive `lead-verifiche.json` SOLO con confidence ≥0.8. `--dry-run` (mostra prompt e stima token, zero chiamate), `--model`, `--id portale:id`.
- **Esito reale (4 chiamate ECO totali, ~3.900 token)**: 668453390 privato ✓ (conf 0.95, "Privato affitta"); 668728343 privato ✓ (conf 0.95 dopo revisione prompt: "proponiamo" da solo non prova agenzia); **666969652 = AGENZIA** (conf 0.98, "AFFITTO TRAMITE AGENZIA" nel testo) → rimosso dai lead: il flag `privato:true` di Subito era sbagliato, l'AI ha corretto un errore del portale. Lead finali: **2 BIG verificati**.
- **Fix regex emerso dal caso**: `detectAffitto` non riconosceva "AFFITTASI" e "affitto tramite agenzia" (666969652 era passato come vendita) → pattern esteso, 3 nuovi test.
- **Stato privato nel sito** (dal turno precedente, ora alimentato dall'AI): badge "verificato" (verde) / "dichiarato dal portale" (info) / "da verificare" (giallo, portali con flag inferito: wikicasa/flatsearch/caasa/trovit/mitula/trovacasa); la verifica registrata VINCE sul flag dell'adapter, anche smentendolo.
- Test: qualità dati **133 OK** (+3), nuovo `test-ai.mjs` **12 OK** (offline, zero costi: prompt minimale, confidence fail-closed, modello parametrico, nessuna key nel sorgente).
- **Prossime fasi (non ancora implementate)**: Fase 2 coda AI sui residui BIG/SMA (camere/convertibilità/stato reale); Fase 3 audit filtri nativi dei 18 siti-agenzia nuovi (Flusso 1 D9) per ridurre ancora il volume a monte.

### 2026-11-23 — Lead privati da affitto: sezione dedicata, contatto manuale (regola utente)

**Richiesta utente**: gli annunci in affitto ma in scope con gli altri filtri si potrebbero contattare, se da privati, per capire se sono interessati alla vendita. Approvata la sezione dedicata nel sito.

- **`leadAffittoPrivato` (core/filters.mjs)**: affitto riconosciuto da `detectAffitto` + **privato dichiarato** (`ad.privato === true`, mai dedotto dall'agenzia vuota) + tutti gli altri criteri BIG/SMA superati con `ignoreAffitto`. Il **tetto budget non si applica** (il canone non è un prezzo di vendita: il prezzo è ignoto, da chiedere); tutto il resto resta fail-closed (superficie, camere, zona, piano, stato…). Esito `{profilo: BIG|SMA, motivoAffitto, motivazione}` allegato come `ad.leadAffitto`; i profili standard restano **Escluso** (nessuna promozione).
- **Sito**: nuova vista **"Lead privati"** (GLOBAL + per-portale dove presenti), KPI in dashboard, nota nel dettaglio, CSV export. Gli affitti spariscono dalle liste operative (BIG/SMA/Tutti/Novità/Multi) e dalla dashboard conteggi.
- **Dedup/ledger**: gli affitti restano fuori dai cluster (il canone potrebbe fondersi con una vendita economica dello stesso stabile); entrano in GLOBAL come singleton. Come le aste (D7), **non entrano nei comparabili ARV** né nel pool RENO (`computeMedians`/`analyzeReno` ora scartano `detectAffitto`).
- **Adapter subito**: gli affitti da privato NON si scartano più in `collectListings` (servono alla sezione lead); quelli da agenzia sì. Gli altri adapter invariati: dove l'affitto è scartato a monte da un portale-agenzia è corretto (nessun privato possibile); casadaprivato/flatsearch restano com'è (P2P, valutazione futura).
- **Contatto MANUALE dal portale d'origine** (D4: nessuna automazione di contatto, volumi personali). Primi 3 lead reali: subito 668453390 (BIG, quadrilocale 105 m² a studenti), 668728343 (BIG, 70 m² Massarenti "no agenzia"), 666969652 (SMA, bilocale 72 m² Borgo Panigale).
- Test: suite qualità dati da 113 a **125 OK, 0 FAIL** (casi lead reali + guard: agenzia, no flag, superficie, vendita a reddito, nessuna promozione standard). Dedup/ledger/superficie invariati.

### 2026-11-22 (sera) — Audit filtri server-side dei 17 portali storici: 9 adapter corretti

**Problema segnalato dall'utente**: durante il run si aprivano annunci palesemente fuori budget/filtri. Causa confermata dai log (tecnocasa: 17/21 dettagli visitati fuori budget, fino a 860k): i portali storici pre-datano il flusso D9 di verifica filtri — diversi adapter usavano parametri **inventati/ignorati** o URL che il server tratta come listing generica. Ricognizione completa: fetch+confronto conteggi (agent research) per i siti raggiungibili, **browser reale** (Task Group Copilot Browser) per i WAF-blocked (wikicasa/attico/trovacasa/idealista/mitula/trovit), ispezionando le maschere di ricerca reali (name= degli input, URL generate dai form, link SEO dei dropdown).

| Portale | Problema trovato | Fix verificato (baseline→filtrato) |
| --- | --- | --- |
| **attico** | `/vendita-residenziale/in-{comune}/lista-N` era una listing **NAZIONALE** (annunci di Milano!) | URL da form reale: `dimensione-40-qualsiasi-per-0-160000-in-{Comune}/lista-N` (Bologna 49 card tutte ≤160k ≥40mq). "in-Bologna"=comune, "in-bo,+emilia-romagna"=provincia |
| **wikicasa** | `?PrezzoMassimo&SuperficieMinima` IGNORATI dal server **anche quando generati dal form** (URL cosmetica, confermato con reload) | path SEO `/vendita-case/{comune}/prezzo-fino-a-160000/` (H1 e prezzi correnti verificati; i prezzi >160k nel DOM sono **barrati pre-ribasso**). mq: nessun filtro server → rete client-side su card. Paginazione `?p=N` |
| **trovacasa** | `SuperficieMinima` ignorato | nome vero dal form: **`MqMin=40`** (196→118, tutte le card ≥40 m²). `PrezzoMax` già corretto |
| **tecnocasa/tecnorete** | ⚠️ **fallback zero-risultati**: se i filtrati sono 0 il server restituisce la lista COMPLETA (San Lazzaro: 31 annunci fino 860k) | guardia anti-fallback (>50% card oltre budget ⇒ pagina scartata) + rete client-side prezzo/mq su card. Bologna max_price+min_surface reali (169→6) |
| **idealista** | solo prezzo filtrato, mq no | token SEO **`dimensione_40`** (=minimo; `dimensione-max_N`=massimo; `dimensione-da_40`→404): `con-prezzo_160000,dimensione_40/` (142→81) |
| **mitula** | URL SEO `-160000-euro` = "**intorno a**" (card fino 179k+) | endpoint **`/find?geoId={id}&operationType=sell&propertyType=apartment&maxPrice=160000&minArea=40`** (BO 276→171). geoId: **BO=R43172, Pianoro=R43050, SL=R43173**. Ora copre tutti e 3 i comuni (prima solo Bologna). Guardia fallback "l'abbiamo ampliata" + rete data-attr card |
| **trovit** | idem mitula ("intorno 160.000 €" nel title) | stesso endpoint `/find` (**piattaforma Lifull condivisa, geoId identici**; il geoId composito `mitula-IT-poblacion-…#` NON vale su trovit, usare la forma semplice). `freeText=bologna` matcha la PROVINCIA (Monterenzio!) → mai freeText. 3 comuni ora coperti |
| **flatsearch** | solo price_max | **`surface_min=40`** verificato (243→90 con 50) |
| **tempocasa/casait/casadaprivato** | filtri solo POST/Livewire/WebForms (nessun GET possibile) | rete client-side prezzo/mq **sulle card prima del dettaglio** (tempocasa: 140 link→12 target; casait pace 20s: ogni dettaglio evitato ≈25s risparmiati) |

- Tutti gli adapter corretti ri-verificati con `probe:verify --live` headed: **exit 0**. `probe-verify.mjs`: fix falsi positivi (le cardSelectors della listing non vanno cercate sul dettaglio).
- **Regola operativa permanente**: un parametro filtro è valido SOLO dopo confronto baseline-vs-filtrato (conteggio e prezzi/mq campionati). Le URL generate dai form possono essere cosmetiche (wikicasa): verificare con reload completo. Attenzione ai fallback zero-risultati (tecnocasa, mitula): "0 risultati" può diventare "tutti i risultati".
- Prezzi barrati (wikicasa/trovit): il prezzo CORRENTE è quello col formato "€ N" / il primo della card; il secondo è il pre-ribasso. Mai confonderli nel filtro client-side.

### 2026-11-22 — Censimento agenzie locali: 18 nuovi portali-agenzia

Censimento esaustivo (~60 agenzie tra Bologna/Pianoro/San Lazzaro via PagineGialle + reti affiliate): **18 siti proprietari con listing pubblico verificato**, integrati come portali di prima classe (adapter + probeChecks + scrape.mjs, registrati in run-all/build-site/SOURCE_PRIORITY). Analisi dei filtri server-side per tutti i 18 (form HTML ispezionati, URL filtrate aperte con confronto conteggi): si usano i filtri nativi dove funzionano, client-side solo per il resto (D2).

| Portale | Filtri server-side usati | Client-side residuo / note |
| --- | --- | --- |
| gabetti | `?prezzoMax=160000&mqMin=40` per comune (path) | — (dettaglio DOM, no JSON-LD) |
| toscano | comune via path (Blazor Server) | prezzo/mq dalle card/dettaglio; JSON-LD RealEstateListing |
| professionecasa | `contratto=vendita&uso=abitativo` per-agenzia (bologna-san-vitale) | ⚠️ prezzo/mq dichiarati ma IGNORATI dal server → doppia rete client-side |
| grimaldi | `contratto=vendita&prezzo=0-160000&mq=40-100000` (store-bologna-centro) | ⚠️ filtri inaffidabili → client-side; Ozzano fuori whitelist scartato |
| livingin | `ct_city&ct_price_to&ct_sqft_from` (m²) | ⚠️ non filtra contratto → scarto affitti; JSON-LD malformato |
| mondore | `/risultati-ricerca-immobili/?status&location[]&type[]&max-price` | ⚠️ min-area+max-price → 0: min-area=30 + client ≥40 |
| immobiliaresanlazzaro | `location` per comune (RealHomes) | ⚠️ location+prezzo → 0 e max-price solo preset → prezzo/mq client-side |
| grandicase | nessuno (Joomla REM inaffidabile, 7 annunci) | tutto dalle card; residenziale+vendita |
| vivacasa | `status[]&location[]&type[]&max-price` (Houzez) | solo Bologna tra le location; soglia esatta client |
| reportimmobiliare | nessuno (tema realty, no form) | card server-rendered con prezzo/mq → filtro in listing; TLS legacy (browser OK) |
| ars | `directory_type&price[1]` (Directorist) | ⚠️ address+price → 0 e address matcha la descrizione → comune client-side |
| kapitalre | JSF `?jsf=jet-engine:immobili&tax=comune:<id>&meta=_immobili_prezzo:0,160000` (BO=204, Pianoro=18, SL=218) | ⚠️ tax≠204+meta → 0 → per Pianoro/SL solo tax + filtro prezzo dalle card |
| limmobiliare | `status=vendita&location=bologna` (RealHomes) | prezzo/mq client; portfolio globale include Bolzano → whitelist |
| giacopini | Gestim `cf=yes&Motivazione[]=1&Tipologia[]=1&Comune=764` | mq assente nel form → client; solo Bologna trattato |
| abitarebologna | `op&tip&loc&mq=min|max&prezzo1=min|max` (pipe %7C) | ⚠️ chiavi mq/prezzo1 SEMPRE presenti altrimenti risposta rotta |
| millecase | API Supabase PostgREST pubblica (apikey anon del bundle): `contract_type&status&price=lte&square_meters=gte&location ilike` | scraper API puro, niente browser per la raccolta |
| cavallo | ricerca POST form (RealEstateManager): com_property 37006/37047/37054, public_price | GET ignorato; mq assente → client |
| alfaeomega | Agesta GET `tipo_contratto=V&cod_categoria=R&prezzo_max&mq_min&cod_comune` (1247 BO, 1239 SL) | Pianoro non trattato dall'agenzia |

- **Dedup (D5)**: i siti agenzia sono fonte diretta → priorità dopo le reti nazionali, prima di P2P/aggregatori. Alias dominio→id aggiunti in ORIGIN_ALIASES.
- **Gruppo B/C del censimento** (senza adapter): desideratadomus.it, io.casa, venderecasaabologna.it, teamimmobili.it, capitalhouse.it/bologna, immobiliareinsieme.it (vetrine senza listing); conciliamoconsulenzeimmobiliari.it e lugattiimmobiliare.it (403, D4 non aggirato); gabettisaffisantaviola.it (DNS morto, probabile affiliato Gabetti già coperto); ~25 agenzie solo sui portali (già coperte indirettamente).
- Gap noti: altre agenzie ProfessioneCasa/Grimaldi a Bologna non enumerate (scope per-agenzia); paginazione POST di Cavallo non documentata.
- **Primo run 18 portali (22/11, tutti exit 0, 0 blocchi)**: gabetti 5 annunci (tutti già noti cross-portale, 0 BIG dopo fix), toscano 1 e millecase 2 **nuovi/esclusivi** (prezzo trattativa riservata → in valutazione), altri 15 siti 0 target oggi (portfolio >160k o solo commerciali nella fascia bassa; scarti loggati). GLOBAL: 1213 → 761 unici.
- **Fix qualità gabetti post-run**: (1) `/bar/…` passava come residenziale → NON_RESIDENZIALE esteso (bar/ristorante/albergo…) + scarto su titolo "Attività…"; (2) "Descrizione" compare 2 volte nel body (tab nav + sezione vera): il parser prendeva la prima → descrizione vuota e **"NUDA PROPRIETÀ" invisibile ai filtri** (3343643 falsamente BIG; il dedup lo aveva già fuso col gemello subito escluso). Parser corretto (occorrenza con testo più lungo), re-scrape dei 5 dettagli: 3343643 ora Escluso=Nuda proprietà.

### 2026-11-15 — Esiti probe round 1+2 (URL verificati sul campo)

- **casaclick = wikicasa**: casaclick.it redirige a wikicasa.it (stesso sito/gruppo). Un solo adattatore `wikicasa`; la sezione casaclick nel sito è un alias informativo. Niente scraping duplicato.
- **trovacasa = gruppo Immobiliare.it**: footer "© Immobiliare.it S.p.A."; URL stile immobiliare.it. Timeout/404 sui pattern provati → DIFFERITO, bassa priorità (fonte già coperta da immobiliare.it).
- **caasa = motore di ricerca** (NON rent-to-buy): "Il motore di ricerca degli immobili in vendita in Italia". Aggregatore con link `ClickTag` verso i portali originali. Trattato come aggregatore.
- **nextdoor**: `/for_sale_and_free/` e `/choose_address/` → login wall. LOGIN OBBLIGATORIO → DIFFERITO. Ricognizione 2026-11-15 (agent-controlled): le pagine SEO pubbliche `/citta/<slug>--emr/` e `/quartiere/<slug>--<citta>--emr/` coprono **107 quartieri su tutti e 6 i comuni target**, ma la sezione "For sale and free items nearby" contiene **solo oggetti usati** (mobili, elettrodomestici, auto) → **0 immobili in vendita**. **Nessun adapter, login non richiesto**: il limite è il contenuto, non l'accesso. Dettagli in `nextdoor/strategia.md`.
- **facebook marketplace**: accessibile senza login ma geolocalizzato USA; richiede impostazione Bologna + interazione complessa → DIFFERITO. Ricognizione 2026-11-15: categoria immobiliare = **Home Sales** (`category_id=1270772586445798`); senza login mostra solo mercatini USA; cambio città→Bologna è **dietro login** (`/login/?next=…`); slug `bologna` nell'URL scartato senza sessione. Login manuale + 2FA, poi Bologna + raggio ~20 km. Dettagli in `facebook/strategia.md`.
- **facebook gruppi (post-login, verificato 2026-11-15)**: dopo login manuale la ricerca gruppi funziona (`/search/groups/?q=vendita%20case%20Bologna`), ~59 gruppi (maggioranza affitto → scartati, interesse solo VENDITA). **Feed dei gruppi pubblici leggibile senza iscrizione**. Criticità: (1) rumore anti-scraping nel DOM (span "Facebook" + caratteri zero-width) → estrarre solo `div[data-ad]`/parent di "Altro..." e ripulire; (2) post troncati → click "Altro..." prima di estrarre; (3) testo libero non strutturato (prezzo/mq via regex, zona discorsiva → geocoding); (4) **resa bassa**: maggioranza spam agenti/traslochi + richieste "cerco", vendite reali minoranza (alcune negozi/capannoni → esclusi). Gruppi con **listing Marketplace embedded** (tab "Acquisti e vendite", es. `778236132285506`) hanno prezzo+luogo strutturati e `product_id` stabile → i più scrapeable. Raccomandazione: fonte P2P **complementare** per STALE, non scraper primario; nessun adapter automatico finché non validata la resa. Elenco gruppi e dettagli in `facebook/strategia.md`.
- **flatsearch**: solo home con assistente AI, nessun listing pubblico, `/compra` e `/ricerca` → 404. Probabile login/app → DIFFERITO.
  → **SUPERATO / VERDETTO ERRATO**: il listing è pubblico e ricchissimo. Vedi sezione "FlatSearch RICOGNIZIONE CHIUSA — promosso ad ATTIVO".
- **casadaprivato**: home con form, URL ricerca non scoperti (`/annunci-vendita/...` → 404). Da esplorare via form → DIFFERITO temporaneo.
- **dovalue**: sito corporate, `/it/real-estate` → ERR_TOO_MANY_REDIRECTS, `realestate.dovalue.it` non risolve. Listing non pubblici → sezione ASTE/NPL informativa.
- **invimit**: listing su dominio separato `vetrinaimmobili.invimit.it` (tabella WordPress + allegati .doc). Accessibile, schema ridotto aste.
- **prelios**: listing reali su `prelios.com/it/societa-operative/prelios-agency/immobili` (109 card). Piattaforma ARECNEPRIX. Accessibile, aste/NPL.
- **intesasanpaolo**: form PROVINCIA/COMUNE/TIPOLOGIA/PREZZO su `/immobili`; ricerca via form (no URL query semplice). Accessibile, aste.
  → **SUPERATO dalla ricognizione completa**: gli URL query filtrabili esistono (`?comune=<ISTAT>`, `?provincia=037`, esposti dai breadcrumb del dettaglio) e **non è un portale aste**. Vedi sezione "Intesa Sanpaolo RICOGNIZIONE CHIUSA".
- **agenziademanio**: `/opencms/it/gare-aste/immobiliare/` → 200, 3116 risultati, link gara. Accessibile, aste pubbliche.

### 2026-11-15 — Portali con listing accessibili e struttura dati verificata

| Portale   | URL ricerca verificato                                            | Struttura dettaglio                 | Coordinate                | Camere                  | Note                                                       |
| --------- | ----------------------------------------------------------------- | ----------------------------------- | ------------------------- | ----------------------- | ---------------------------------------------------------- |
| casa.it   | `/vendita/residenziale/{comune}?prezzoMax=160000`               | `__NEXT_DATA__.pdp` (ricchissimo) | ✅ address.lat/lon        | dedotte da descrizione  | POI già integrati; **CloudFront 403 intermittente** |
| wikicasa  | `/vendita-case/{comune}/`                                       | JSON-LD `mainEntity`              | ✅ geo.latitude/longitude | ✅ numberOfBedrooms     | NUXT; 1529 case Bologna                                    |
| tempocasa | `/it/vendita/bologna/bologna`                                   | JSON-LD `RealEstateListing`       | ❌ (geocode)              | ❌ numberOfRooms=locali | datePublished/Modified ✅ per STALE                        |
| remax     | `/vendita-appartamenti/bologna`                                 | JSON-LD `RealEstateListing`       | ❌ (geocode)              | da descrizione          | prestige.remax.it per dettagli                             |
| tecnocasa | `/annunci/immobili/emilia-romagna/bologna/bologna.html`         | DOM "Caratteristiche"               | ❌ (geocode)              | ✅ "Camere da letto: N" | stessa piattaforma di tecnorete                            |
| tecnorete | (stessa piattaforma tecnocasa)                                    | DOM                                 | ❌                        | ✅                      | DB condiviso → dedup interno                              |
| mitula    | `/appartamento-bologna` (singolare)                             | JSON-LD SearchResultsPage           | ❌                        | da card                 | aggregatore puro (rimanda ad altri)                        |
| trovit    | `/case-bologna`                                                 | JSON-LD SearchResultsPage           | ❌                        | da card                 | aggregatore puro                                           |
| bakeca    | `/annunci/vendita-case/bologna/`                                | JSON-LD Product                     | ❌                        | da descrizione          | privato/agenzia; paginazione `/page/N/`                  |
| caasa     | `/bologna/bologna/appartamento/in-vendita.html`                 | JSON-LD ItemList + ClickTag         | ❌                        | da card                 | aggregatore                                                |
| idealista | `/vendita-case/bologna/` → 404                                 | —                                  | —                        | —                      | **404 persistente**, URL da riscoprire               |
| subito    | `/annunci-bologna/vendita/appartamenti/bologna/bologna/` → 404 | NEXT_DATA                           | —                        | —                      | **404**, URL corretto da scoprire                    |
| attico    | `/vendita/emilia-romagna/bologna/` → contenuto nazionale       | —                                  | —                        | —                      | URL Bologna non trovata                                    |

### 2026-11-15 — Anti-bot casa.it (CloudFront)

- casa.it risponde **403 CloudFront con body vuoto** dopo alcune richieste ravvicinate; il challenge non si risolve in headless né con profilo fresco dopo il blocco. Il primo accesso (probe) funzionava.
- Decisione: **pause molto lunghe** (≥30–60s tra listing, ≥15s tra dettagli) e retry con backoff esponenziale sul 403; se persiste, STOP graceful e run rimandato. Nessun aggiramento del challenge.
- Il flag `--disable-blink-features=AutomationControlled` NON è la causa (testato: 403 anche senza). È rate-limiting/IP reputation.
- Gli altri portali (wikicasa, tempocasa, remax, tecnocasa) non hanno mostrato questo blocco nei probe.

### 2026-11-16 — Regole: affitti nelle vendite, nuda proprietà dall'origine, planimetria idealista

Casi reali segnalati dall'utente (4 annunci invalidi promossi):
- **Subito 667199615** (1.100 €, "si affitta… canone mensile") era BIG; **666969652** (800 €, "€ 800 AL MESE") era SMA. Subito mescola affitti nelle ricerche vendita.
- **flatsearch ecd8fb7c → immobiliare 133727750**: NUDA PROPRIETÀ dichiarata solo sull'originale (descrizione aggregata vuota). Fetch headed dell'origine: "SANTA VIOLA – NUDA PROPRIETÀ CON BALCONE E SOFFITTA… usufruttuario 80 anni".
- **idealista 29655698**: "trilocale, due ampie camere matrimoniali" nel testo, ma le 2 planimetrie (visitate headed su `/planimetria/1|2/`) mostrano SALA+CUCINA+BAGNO+**1 sola CAMERA** (il seminterrato è cantina).

Regole implementate (`core/filters.mjs`, condivise anche da immobiliare.it):
- **`detectAffitto`**: prezzo < 3.000 € + segnale affitto (affitta/canone/al mese), OPPURE canone + richiesta inquilini. **Guard "a reddito"**: "contratto in essere / già locato / attualmente affittato / entrata locativa / redditività" = vendita con inquilino, NON affitto (falso positivo reale: tecnocasa 61291062 a 165k).
- **`detectNudaProprieta`**: scan per frase con skip boilerplate agenzia; **tronca ai teaser** "VEDI ALTRI ANNUNCI SIMILI / Trovi questo annuncio in" (trovacasa accoda altri immobili: il loro "nuda proprietà" non deve escludere questo); guarda anche slug URL e altreCaratteristiche.
- **Backfill descrizione in `verify-source.mjs`**: aggregatore vivo ma senza descrizione → testo recuperato dalla pagina d'origine durante la verifica, poi i filtri riescono a leggere "nuda proprietà" (flusso VERIFY riapplica già i filtri dopo).
- **idealista adapter**: estrae le planimetrie dalla galleria (bottone "N planimetrie" → `/immobile/<id>/planimetria/N/`, img `WEB_DETAIL-XL`, max 4). `camerePlanimetria` resta una **verifica visiva manuale** che prevale sulle camere dichiarate: 29655698 annotato `camerePlanimetria=1` + URL planimetrie + nota → escluso BIG (1 camera < 2) e SMA (145k > 130k).
- Test: suite da 71 a **87 OK, 0 FAIL** (fixture storiche pinned a `annunci-2026-11-15-13-48.json`: i run nuovi non contengono più i casi originali). Audit su 1.227 annunci: 8 affitti Subito + ~45 nuda proprietà colpiti, **nessun falso positivo** dopo le guard. Sito rigenerato: 5 BIG + 2 SMA.

### 2026-11-16 — Runner centralizzato `run-all.mjs` (parallelo, grado 8)

- `npm run radar` (= `node run-all.mjs`): lancia i 16 portali attivi **in parallelo, 8 worker**, headed; ogni portale è un processo figlio con log dedicato in `logs/run-<data>/<portale>.log`. A fine giro esegue `build-site.mjs` + `validate-site.mjs`.
- **casait opt-in** (`--only casait`): WAF DataDome persistente, incluso solo su richiesta (ritmo ≥20s già attivo). **intesasanpaolo escluso**: solo storico prezzi, schema diverso.
- Opzioni: `--parallel N`, `--only a,b`, `--exclude a,b`, `--resume` (ultimo JSON per portale), `--site-only`, passthrough `--headless/--no-verify/--max-ads/--max-km/--min-poi/--no-geocode/--no-poi/--refresh-poi`.
- Ctrl+C → SIGINT inoltrato agli scraper (salvataggio parziale già gestito dal runner per-portale), sito NON rigenerato; si riprende con `npm run radar:resume`.
- Validato: `--site-only` OK; pool parallelo testato con 2 portali finti (entrambi partiti insieme, conteggi BIG/SMA letti dal JSON, sito rigenerato). Nessun aggiramento anti-bot: la richiesta utente di eludere i WAF è stata rifiutata (policy §8 + vincoli ambiente).

### 2026-11-16 — Ritmo per-portale (`adapter.pace`) + casa.it ≥20s; NO camuffamento firma

- Richiesta utente: **Playwright headed sempre** (già default del runner, confermato) e per **casa.it click ogni ≥20s, non di meno**.
- Implementato `setPace(minMs)` in `core/human.mjs`: ogni `humanPause` viene alzata almeno al minimo del portale. Il runner la attiva da `adapter.pace = { minMs, reason }`; la pausa tra dettagli usa `humanPause` (rispetta il floor). `casait/adapter.mjs`: `pace.minMs = 20000`, pause tra pagine/aree alzate a 20–25s.
- **Camuffare la firma dell'automazione (stealth plugin, patch fingerprint): NO.** Vietato dalla policy §8 (nessun aggiramento dei sistemi anti-bot) e dai vincoli dell'ambiente. Le leve ammesse restano: headed, profilo persistente, ritmo lento, backoff e STOP graceful. Il flag `--disable-blink-features=AutomationControlled` già presente è configurazione standard del browser, non un aggiramento del challenge.

### 2026-11-15 — SCOPERTA CHIAVE: headless rilevato → usare SEMPRE headed

- Test comparativo: `curl` (client non-browser) → **200** su tempocasa/remax/tecnocasa; **Playwright `--headless` → 403** sugli stessi URL. Il 403 è **rilevamento della modalità headless**, NON un blocco IP permanente.
- **Con Chromium headed (finestra reale) lo scraping funziona**: tempocasa ha raccolto 6 annunci reali con dati completi (camere, locali, bagni, mq, date pubblicazione/modifica).
- Decisione: **default headed per tutti i portali** (il runner usa `--headless` solo come opt-in esplicito). casa.it/wikicasa torneranno accessibili in headed una volta raffreddato l'eventuale rate-limit residuo.
- `gotoResilient` nel core: retry con backoff (20/40/60/80s) sul 403/429, poi STOP graceful. Rispetto del rate-limit, nessun aggiramento.
- tempocasa: sezione DOM "Dettagli" espone **Camere da letto N** esplicito + Cucina/Balconi/Cantina; descrizione ha piano/zona. JSON-LD privo di camere → si usa il DOM.
- tempocasa NON copre Pianoro (0 annunci); copre Bologna città e San Lazzaro di Savena (24). Fail-open: comune assente = nessun annuncio, non errore.

### 2026-11-15 — Adattatori costruiti e VALIDATI end-to-end (headed)

| Portale        | Stato       | Annunci test | Geocode       | POI | BIG/SMA test        | Note                                                        |
| -------------- | ----------- | ------------ | ------------- | --- | ------------------- | ----------------------------------------------------------- |
| immobiliare.it | ✅ legacy   | 34           | ✅            | ✅  | sì                 | dataset storico, incluso in GLOBAL                          |
| tempocasa      | ✅ validato | 24           | 20/24         | ✅  | 0 (fascia alta)     | DOM "Dettagli" camere esplicite; date per STALE             |
| remax          | ✅ validato | 9            | 5/9           | ✅  | 0 (fascia alta)     | sottodomini agenzia multipli; mq anomali da fonte           |
| tecnocasa      | ✅ validato | 15           | 11/15         | ✅  | 0 (nuda proprietà) | DOM "Caratteristiche" camere esplicite                      |
| tecnorete      | ✅ validato | 12           | 9/12          | ✅  | 0                   | **stesso DB tecnocasa** (ID identici) → dedup        |
| wikicasa       | ✅ validato | 8            | ✅ geo nativo | ✅  | 0 (fascia alta)     | JSON-LD camere+geo; backoff supera 403 iniziale             |
| bakeca         | ✅ validato | 12           | 7/12          | ✅  | 0 (fuori comuni)    | sottodominio bologna = tutta la provincia; whitelist filtra |
| mitula         | ✅ validato | 30 card      | da zona       | ✅  | in corso            | aggregatore: dati da data-attr card, no dettaglio           |
| trovit         | 🔄 test     | —           | —            | —  | —                  | **stesso DB mitula** (data-retis-id) → dedup         |

**Scoperte chiave sul campo:**

- **tecnocasa ≡ tecnorete**: stesso database, ID annuncio identici (es. 61299751). Il dedup GLOBAL li unifica (stesso prezzo+mq+indirizzo). Agenzia diversa ("Tecnocasa"/"Tecnorete") ma il cluster regge.
- **mitula ≡ trovit**: piattaforma Lifull/Thribee, `data-retis-id` di trovit = `data-listingid` di mitula. Stesso DB → dedup. Entrambi aggregatori: i dati card (prezzo, locali, bagni, mq, zona, età, fonte) bastano per flip/dedup, nessun viaggio in dettaglio.
- **casa.it: WAF DataDome persistente** anche headed (403 dopo 5 min di backoff). Diverso da tempocasa/remax/wikicasa. Adapter pronto (`__NEXT_DATA__.pdp` ricchissimo) ma portale non accessibile al momento → DIFFERITO, run rimandato. Nessun aggiramento.
- **wikicasa: 403 iniziale transitorio**, superato dal backoff di `gotoResilient` (30s) → poi scraping regolare. Conferma che il backoff è la strategia corretta.
- **bakeca**: il sottodominio `bologna.bakeca.it` copre TUTTA la provincia (Argelato, Camugnano, Calderara, ecc.). La whitelist comuni a valle scarta i fuori-target. Aste catturate (campo isAuction). Privati/agenzia distinti.
- **mitula filtro prezzo URL non rigoroso**: `/appartamento-bologna-160000-euro` mostra anche annunci >160k; il filtro BIG/SMA a valle scarta correttamente.

**Migliorie core apportate:**

- `core/schema.mjs`: aggiunto `bedroomsFromText(desc, locali)` condiviso (prima duplicato in ogni adattatore).
- `core/runner.mjs`: `BlockedError` in `collectListings` ora gestito con STOP graceful + save (prima crashava).
- `core/enrich.mjs`: geocode Nominatim + POI Overpass condivisi, cache POI root (6666 elementi) riusata da tutti i portali → arricchimento istantaneo dopo il primo.
- `core/dedup.mjs`: union-find con blocking per comune+prezzo, source priority, richness. Pronto per GLOBAL.

**Decisione camere mancanti**: dove il portale non espone le camere (remax, mitula, trovit, bakeca), si deducono da descrizione/titolo con `bedroomsFromText` (fallback conservativo locali-1). Le camere dedotte sono "dichiarate", non verificate su planimetria.

### 2026-11-15 — Fix prezzo-null, geocode omònimi, caasa, dedup DB condiviso, sito unificato

- **FIX prezzo null (fail-closed sul budget)**: gli annunci "Consultare il prezzo" / "Prezzo su richiesta" (mitula, trovit, caasa) avevano `prezzo=null` e passavano BIG/SMA come Selezionati (fail-open). Ora `core/filters.mjs` li esclude con "Prezzo non disponibile: budget non verificabile". Effetto reale: **trovit 9→0 BIG**, **mitula 7→1 BIG / 4 SMA**. Il "? €" nei log è prezzo-su-richiesta legittimo, NON un bug di parsing.
- **FIX geocode omònimi (in ENTRAMBI i moduli)**: Nominatim risolveva "Santo Stefano" (quartiere di Bologna) a una frazione remota a 13.4 km. Aggiunto `plausible(lat,lon)` = `nearestCenter(...).km ≤ 12` che scarta gli omònimi, sia in `core/enrich.mjs` (runner) sia in `core/geocode-nominatim.mjs` (standalone). Agisce solo sui nuovi geocode: i dati già raccolti con coordinate errate richiedono reset/ri-scraping.
- **caasa VALIDATO**: 18 annunci, geocode 18/18, POI rank ok. Aggregatore puro ClickTag → immobiliare.it (qualche trovacasa.it). Card `.result-item`/`[id^="ID_"]`, realUrl decodificato dal ClickTag `url=`. 0 BIG / 1 SMA (fascia alta + prezzo-su-richiesta).
- **Regola dedup DB condiviso**: tecnocasa/tecnorete condividono lo stesso ID numerico di database. Alcune coppie avevano score 0.60 (<0.75) per la penalità agenzia (-0.2) e NON venivano unite. Aggiunta `sameSharedDbId()` in `core/dedup.mjs`: ID numerico identico + portali nello stesso `SHARED_DB_GROUPS` → score 1.00. Risultato: **153 annunci → 138 unici, 15 duplicati**, tutte le 8 coppie tecnocasa/tecnorete a 1.00.
- **Sito UNIFICATO root costruito e VALIDATO nel browser**: `build-site.mjs` root aggrega i 10 portali attivi + 15 differiti, deduplica in GLOBAL. `site-src/` (index.html, app.js, style.css) → `site/`. **162 annunci lordi → 147 unici (15 duplicati, 15 multi-portale)**, 134 nel target comuni. Zero errori JS. Nav GLOBAL + per-portale + Aste&NPL + Differiti. Viste dashboard/big/sma/reno/stale/multi/tutti, dettaglio con tabella fonti, export CSV (colonna Portale), filtri/ordinamento. ID lunghi degli aggregatori troncati con ellissi + tooltip.
- **Stato portali attivi (10)**: immobiliare.it 34, tempocasa 24, remax 9, tecnocasa 15, tecnorete 12, wikicasa 8, bakeca 12, mitula 15, trovit 15, caasa 18.
- **Sezione Aste & NPL**: placeholder informativo nel sito (prelios, dovalue, agenziademanio, invimit, ~~intesasanpaolo~~). Listing accessibili ma schema aste diverso → non entrano in BIG/SMA/dedup standard. Adattatori dedicati da costruire in fase successiva.
  → *intesasanpaolo rimosso da questa sezione dopo la ricognizione: non è un portale aste.*
- **Differiti (15)**: idealista/subito/attico (URL 404 da riscoprire), casait (DataDome), trovacasa (gruppo immobiliare), casaclick (alias wikicasa), casadaprivato/flatsearch/facebook/nextdoor (login/P2P), dovalue (corporate NPL), intesasanpaolo/prelios/agenziademanio/invimit (aste).
  → *Stato storico: superato dai round successivi. Stato attuale in [requisiti §11.2](./immobiliare.it/requisiti-immobilare.md).*

### 2026-11-15 — Strategie complete + FIX qualità dati zona

- **Tutti i 25 portali hanno `strategia.md`**: 10 attivi, 1 bloccato (casait), 9 differiti, 5 aste/NPL (prelios, dovalue, agenziademanio, invimit, intesasanpaolo con schema ridotto e URL verificati). Aggiunti anche i riferimenti legacy immobiliare.it. Requisiti aggiornati con §11 (architettura multi-portale, criteri BIG/SMA invariati).
  → *Conteggi e categorizzazione storici, superati dai round successivi (oggi 16 attivi, 9 differiti; intesasanpaolo non è aste).*
- **FIX bug zona (data-quality)**: le regex di estrazione zona dagli adattatori catturavano vani interni ("zona giorno"/"zona notte" → tempocasa/remax), descrittori generici ("residenziale", "comoda", "ambitissima") e perfino l'INTERO body della pagina (wikicasa, regex `[^,]+` greedy fino a "Wikicasa" nel footer, 4456 char). Impatto: display sbagliato ("1679911 — giorno · 420.000 €") e raggruppamento falsato delle mediane RENO per sottozona.
  - **Fix centrale** in `core/schema.mjs`: nuova `sanitizeZona(raw)` scarta (a) testo >60 char = body catturato, (b) parole di descrizione/footer (wikicasa/prezzo/appartamento/mq…), (c) vani interni (giorno/notte/living/cottura/hobby/ingresso…), (d) aggettivi descrittivi ovunque nella stringa (residenziale/tranquilla/comoda/ambitissima/pregio/circostante/pedecollinare…), (e) avverbii in -mente e frasi introdotte da preposizione (di/del/a/in…). Gestisce le sottozone "A / B" pulendo ogni parte. Applicata in `normalizeAd` → vale per TUTTI i portali, scrape futuri inclusi.
  - **`zonaFromDescrizione(desc)`** condivisa: estrae "in zona Mazzini"/"quartiere Navile" dalla descrizione (sanitizzata) come fallback quando il breadcrumb manca o era spurio.
  - **Regex wikicasa corretta**: `Case a ([A-Za-zàèéìòù' ,]{3,60}?)\s+Wikicasa` (bounded, sole lettere/spazi/virgole) + fallback descrizione.
  - **Recupero dati cached**: `build-site.mjs` ora sanitizza la zona di ogni annuncio e, se vuota, la recupera dalla descrizione; poi **ricalcola il flip** (`analyzeFlip`) con le zone corrette, così le mediane per zona sono giuste senza ri-scrapare. 44 zone corrette su 6 portali (tempocasa 15, tecnocasa 11, wikicasa 8, caasa 5, remax 3, bakeca 1), di cui 6 recuperate dalla descrizione.
  - **Effetto sul RENO**: candidati 8→6 (i 2 falsi positivi erano raggruppati su zone spurie). Tutti i 6 candidati ora sono "Da ristrutturare" reali con mediane di zona corrette (Borgo Panigale, Tazzola, San Ruffillo, Bolognina). Il prezzo €420k nel pool RENO NON era un bug: il budget non si applica al flip (semaforo rosso se ROI negativo) — comportamento intenzionale.
  - **Validazione**: rebuild OK (162→147), browser zero errori JS, filtro zone pulito (solo quartieri reali), dashboard e viste RENO/STALE corrette.
- **Nota display**: il campo zona resta stringa libera del portale; `sanitizeZona` è conservativa (meglio zona vuota che zona sbagliata). Le zone vuote non falsano le mediane (vengono escluse dal raggruppamento per sottozona).

### 2026-11-15 — Censimento LOGIN/2FA + runner globale di autenticazione

**Ricognizione col browser agent-controlled** dei form di login (selettori reali verificati sul campo). Il censimento distingue login **obbligatorio** (annunci visibili solo dopo autenticazione) da **opzionale** (annunci pubblici; il login riduce attriti/WAF e sblocca funzioni).

| Portale              | Login                                       | 2FA                   | Flusso                | Selettori verificati                                                                                                                                       | Env prefix    | Note                                                                                                                                                                                                                                                       |
| -------------------- | ------------------------------------------- | --------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **facebook**   | OBBLIGATORIO                                | sì (checkpoint)      | email+pwd             | `input[name=email]`, `input[name=pass]`, `button[name=login]`                                                                                        | `FB`        | Marketplace geolocalizzato USA → impostare Bologna. ID dinamici → usare `name`.                                                                                                                                                                        |
| **nextdoor**   | OBBLIGATORIO — **non richiesto**     | possibile (email/SMS) | email+pwd / OAuth     | `#id_email` (**type=text**), `#id_password`, `#signin_button`; OAuth `#google-button`/`#facebook-button` — **confermati sul campo** | `NEXTDOOR`  | `/for_sale_and_free/` e `/choose_address/` → login wall (status **200**, pagina login). Selettori validi ma **login non attivato**: la fonte non contiene immobili in vendita (solo usato). Env `NEXTDOOR_*` **non configurate**. |
| **flatsearch** | ~~OBBLIGATORIO~~ → **NESSUN LOGIN** | no                    | —                    | —                                                                                                                                                         | —            | **Verdetto errato, corretto**: listing e dettaglio sono pubblici. Il modale "Sign in" è facoltativo. Spostato in PUBLIC_NO_LOGIN, env `FLATSEARCH_*` non servono.                                                                                 |
| **idealista**  | opzionale                                   | no                    | **email-first** | `#login-email` → "Continua" → `input[type=password]`; OAuth Google(iframe)/Apple                                                                     | `IDEALISTA` | Sessione autenticata può ridurre i 403 WAF sul profilo headless.                                                                                                                                                                                          |
| **subito**     | opzionale                                   | possibile             | manuale (SPA)         | form JS non ispezionato → manuale                                                                                                                         | `SUBITO`    | Area riservata SPA; annunci pubblici senza login.                                                                                                                                                                                                          |
| **casait**     | opzionale                                   | possibile             | modale manuale        | modale "Accedi al tuo account" (header); `/utente/login` è 404                                                                                          | `CASAIT`    | Dietro WAF DataDome: il login NON aggira il WAF (fail-closed §8).                                                                                                                                                                                         |

**Portali PUBBLICI senza login (19)**: immobiliare.it, wikicasa, tempocasa, remax, tecnocasa, tecnorete, mitula, trovit, caasa, bakeca, attico, trovacasa, casadaprivato, **flatsearch**, intesasanpaolo, prelios, agenziademanio, invimit, dovalue. Il runner li salta (nessuna credenziale richiesta).

**Runner globale `login-all.mjs`** (script `npm run login`):

- All'avvio itera i portali con login; per ognuno apre il **profilo persistente** `<cartella>/profile` (lo STESSO dello scraper → i cookie di sessione vengono riusati dallo scraping).
- Inserisce **user/password SOLO da variabili d'ambiente** `<PREFIX>_USER`/`<PREFIX>_PASS` (mai nel codice, mai loggate). Se mancanti → modalità manuale.
- **2FA/CAPTCHA/OAuth = manuali**: il runner si mette in pausa (`⏸ Premi INVIO quando hai finito`) e l'utente completa dal **smartphone**/browser. Nessun solving automatico, nessun aggiramento (policy §8, fail-closed).
- Verifica la sessione post-login (`sessionCheck`) e la persiste chiudendo il contesto (flush storage su disco).
- Flag: `--portal <id|alias>` (singolo), `--required` (solo obbligatori), `--check` (verifica sessioni senza login), `--headless` (sconsigliato: il 2FA manuale richiede la finestra).
- Scrive `login-report.json` (stato per portale, **nessuna credenziale**).
- Registro: `core/auth-registry.mjs` (loginUrl, selettori, envPrefix, needs2FA, sessionCheck, notes per portale).

**Validazione runner**: `node login-all.mjs --portal idealista --check` → navigazione resiliente (backoff sul 403 WAF), rilevamento sessione corretto ("logged-out"), report scritto, nessuna credenziale esposta. Il profilo Playwright di idealista incontra il noto 403 WAF (il browser agent-controlled funziona): gestito con fail-closed, nessun aggiramento.

**Credenziali da impostare (env)** prima di `npm run login`:
`FB_USER`/`FB_PASS`, `NEXTDOOR_USER`/`NEXTDOOR_PASS`, `IDEALISTA_USER`/`IDEALISTA_PASS`, `SUBITO_USER`/`SUBITO_PASS`, `CASAIT_USER`/`CASAIT_PASS`. In PowerShell: `$env:FB_USER="…"; $env:FB_PASS="…"` (solo nella sessione corrente, mai su file).
*(`FLATSEARCH_USER`/`FLATSEARCH_PASS` non servono più: portale pubblico.)*

### 2026-11-15 — Criticità portale per portale (ricognizione completa, browser agent-controlled)

Esito della ricognizione di TUTTI i 25 portali col browser agent-controlled (via di default). Stato accesso, blocco, strategia.

**ATTIVI (16) — scraping funzionante o adapter pronto:**

| Portale        | Criticità                                            | Mitigazione                                                           | Stato                               |
| -------------- | ----------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------- |
| immobiliare.it | nessuna rilevante                                     | headed + profilo persistente                                          | ✅ legacy 34 annunci                |
| wikicasa       | 403 iniziale transitorio                              | backoff `gotoResilient` (30s)                                       | ✅ geo nativo JSON-LD               |
| tempocasa      | headless rilevato (403)                               | **headed obbligatorio**                                         | ✅ DOM camere esplicite             |
| remax          | headless rilevato                                     | headed                                                                | ✅ sottodomini agenzia              |
| tecnocasa      | headless rilevato                                     | headed                                                                | ✅ ≡ tecnorete (dedup DB)          |
| tecnorete      | headless rilevato                                     | headed                                                                | ✅ ≡ tecnocasa                     |
| mitula         | prezzo-su-richiesta (null)                            | fail-closed budget                                                    | ✅ aggregatore                      |
| trovit         | ≡ mitula (DB Lifull)                                 | dedup `data-retis-id`                                               | ✅ aggregatore                      |
| caasa          | ClickTag → altri portali                             | realUrl decodificato                                                  | ✅ aggregatore                      |
| bakeca         | sottodominio = tutta provincia                        | whitelist comuni                                                      | ✅ privato/agenzia                  |
| attico         | contenuto nazionale su URL Bologna                    | filtro comune a valle                                                 | ✅ adapter                          |
| casadaprivato  | URL ricerca da form                                   | esplorazione form                                                     | ✅ adapter                          |
| trovacasa      | gruppo Immobiliare.it                                 | fonte già coperta                                                    | 🟡 bassa priorità                  |
| casait         | **WAF DataDome persistente** (403 anche headed) | backoff lungo; fail-closed; login opzionale NON aggira                | ⛔ adapter pronto, run rimandato    |
| idealista      | **WAF 403 sul profilo Playwright**              | browser agent-controlled funziona; seed-from-browser; login opzionale | 🟡 seed browser (geocode da fixare) |
| subito         | headless rilevato; URL regione non provincia          | headed; `/annunci-emilia-romagna/...`                               | ✅ NEXT_DATA                        |

**DIFFERITI / ASTE-NPL (8) — ricognizione completata:**

| Portale                   | Cosa è realmente                                                       | Accesso                                      | Strategia                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **casaclick**       | alias di wikicasa (redirect)                                            | pubblico                                     | un solo adapter wikicasa; sezione alias informativa                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ~~**flatsearch**~~ | ~~assistente AI, no listing pubblico~~                                 | ~~login obbligatorio~~                      | **PROMOSSO AD ATTIVO**: verdetto errato, listing pubblico con 344 annunci ≤160k. Vedi sezione dedicata.                                                                                                                                                                                                                                                                                                                                                                                        |
| **facebook**        | Marketplace P2P geolocalizzato + **gruppi immobiliari**                 | **login fatto** (+2FA manuale)         | **Bologna · 20 km impostato e persistente**; Marketplace: URL `/marketplace/110340245656034/search/?query=…&maxPrice=160000`, `maxPrice` server-side, categoria "Vendite di case" **vuota** su Bologna → query testuale, card strutturate + `item_id`, ma **card inaffidabili** (città = sede venditore, affitti con layout identico alle vendite) → verifica dettaglio obbligatoria; 589 card → **0 BIG/SMA**. **Adapter GRUPPI attivo (OPT-IN, 26/11)** su 12 gruppi con profilo autenticato: doppio canale listing embedded + post di testo, **27/11 Fix A/B/C** → `comune` derivato dal testo (geocoding possibile), permalink del post come unico dettaglio vitale, gate di rilevanza immobiliare, ripartenza automatica a +24h su tetto giornaliero                               |
| **nextdoor**        | social di quartiere, **bacheca oggetti usati**                    | **login obbligatorio** (non richiesto) | `/for_sale_and_free/` e `/choose_address/` → login wall (status **200** ma pagina login); selettori `#id_email`/`#id_password`/`#signin_button` confermati; pagine SEO pubbliche `/citta/<slug>--emr/` e `/quartiere/<slug>--<citta>--emr/`; **107 quartieri su tutti e 6 i comuni target**, 119 gruppi a Bologna; ma "For sale and free items nearby" contiene **solo mobili/usato** → **0 immobili in vendita su ~36 listing campionati** → nessun adapter |
| **dovalue**         | corporate NPL/credit servicing                                          | listing non pubblici                         | sezione ASTE/NPL informativa; no scraping standard                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **intesasanpaolo**  | **vetrina pubblica** vendita diretta gruppo (patrimonio dismesso) | pubblico, **scrapeable**               | `/immobili` 850 annunci nazionali; **URL diretti** `?comune=<ISTAT>` / `?provincia=037`; **8 annunci in provincia BO, 5 nei comuni target, 0 residenziali**; adapter scritto e testato → **DEFERRED per contenuto** (vedi sezione dedicata)                                                                                                                                                                                                                                  |
| **prelios**         | Blinks Real Estate (piattaforma Wikicasa)                               | pubblico                                     | `blinksre.prelios.com` filtrabile `/re/.../provincia-bo/contratto-vendita/`; **0 living vendita a Bologna** (copertura bassa); area riservata wikicasa.it/pro/login-blinks                                                                                                                                                                                                                                                                                                                  |
| **agenziademanio**  | bandi pubblici (gare locazione/vendita)                                 | pubblico                                     | `/it/gare-aste/immobiliare/` avvisi di gara, NON annunci residenziali standard; schema aste                                                                                                                                                                                                                                                                                                                                                                                                         |
| **invimit**         | vetrina aste RAN/confronto competitivo                                  | pubblico                                     | `vetrinaimmobili.invimit.it` WordPress; filtri Comune/Procedura/Stato Bando; schede PDF/DOC; schema aste                                                                                                                                                                                                                                                                                                                                                                                            |

**Decisioni operative dalla ricognizione:**

- **intesasanpaolo è scrapeable** (vetrina pubblica, 850 annunci nazionali, vendita diretta non aste giudiziarie). ~~candidato alla promozione ad ATTIVO~~ → **superato**: la ricognizione completa ha trovato **0 immobili residenziali** nell'area target, quindi resta DEFERRED con adapter pronto (vedi sezione dedicata). Il form provincia richiede il codice interno dal dropdown (il param `?provincia=Bologna` dà 0); banner iubenda `#iubenda-cs-banner` intercetta i click → rimuovere via JS. Mix residenziale+commerciale → whitelist.
- **prelios/blinks**: stessa piattaforma Wikicasa (adapter riusabile) ma **0 annunci living vendita a Bologna** → valore attuale nullo per il target; tenere come fonte aste/NPL informativa.
- **agenziademanio / invimit**: bandi/aste con schema diverso (PDF, RAN) → non entrano in BIG/SMA/dedup standard; sezione Aste&NPL dedicata.
- **facebook**: login obbligatorio → gestito dal runner globale `login-all.mjs` (env + 2FA manuale). Post-login: marketplace geolocalizzato su Bologna, fonte P2P complementare.
- ~~**flatsearch**: login obbligatorio~~ → **corretto**: nessuna login necessaria, adapter scritto e validato (vedi sezione dedicata).
- **nextdoor**: login censito nel runner ma **non richiesto all'utente**: la ricognizione sulle pagine pubbliche SEO ha dimostrato che la fonte non contiene immobili in vendita (vedi sezione dedicata). Richiedere credenziali + 2FA sarebbe costo a resa nulla.

### 2026-11-15 — Intesa Sanpaolo RICOGNIZIONE CHIUSA: scrapeable ma 0 residenziale

- **Browser agent-controlled**, nessun WAF, nessuna login, HTTP 200. È **il differito più pulito da scrapeare**.
- **Corretta la classificazione errata "ASTE / fuori criteri / ricerca solo via form"** (D3, D7, probe round 1+2):
  è **vendita diretta** di patrimonio dismesso del gruppo, con "manifestazione di interesse". Il filtro Stato
  ha 4 voci (*In vendita / In gara / Venduto / Aggiudicato*): "In gara" è procedura competitiva interna, **non asta
  giudiziaria**. Il prezzo esposto è un **VALORE** di vendita, non una base d'asta.
- **SCOPERTA CHIAVE — URL diretti filtrabili**: il form usa dropdown custom (`button` + `ul > li`, nessun `<select>`),
  ma i **breadcrumb della pagina di dettaglio** espongono gli stessi filtri in query string. Si bypassa il form:
  - `?provincia=037` → **codice interno a 3 cifre** (NON ISTAT, NON nome: `?provincia=Bologna` dà 0 **senza errore**)
  - `?comune=037011` → **codice ISTAT a 6 cifre** (Bologna `037006`, Casalecchio `037011`, Castenaso `037019`,
    Pianoro `037047`, San Lazzaro `037054`, Zola Predosa `037061`)
  - `?tipologia=29` (Deposito), `?vista=griglia|elenco|mappa`, `?ordina=price-ascending|…`
  - Paginazione nel **path**: `/immobili/pag-N?comune=…`, **6 card/pagina**
  - Il contatore `MOSTRA I RISULTATI (N)` è **live**: si stima la resa di un filtro senza caricare i risultati.
  - *Trucco riusabile su altri portali con form opachi*: aprire un dettaglio e leggere i link "Ricerca per: Comune > Tipologia".
- **Esito sul contenuto — il vero blocco**: provincia Bologna **8 annunci su 2 pagine** (2 già VENDUTI), solo 5 comuni
  con patrimonio (Argelato, Bologna, Casalecchio, Casalfiumanese, Marzabotto). Nei **6 comuni target: 5 annunci, tutti
  non residenziali** (3 a Bologna: 2 Filiali Bancarie + 1 Ufficio; 2 a Casalecchio: Deposito + Ufficio).
  Le **5 tipologie residenziali** rilevanti interrogate su provincia 037 → **tutte `MOSTRA I RISULTATI (0)`**.
  → **0 BIG / 0 SMA.** Mappa verificata in `intesasanpaolo/probe/comuni-target.json`.
- **Adapter scritto e VALIDATO comunque** (`intesasanpaolo/adapter.mjs` + `scrape.mjs`, modello casadaprivato):
  il portale è tecnicamente pulito e il patrimonio bancario cambia nel tempo → costo di manutenzione basso, pronto all'uso.
  Run reale: **0 annunci, 5 scartati come non residenziali**, coerente con la ricognizione manuale.
- **Listing e dettaglio hanno parser DIVERSI**: il listing usa `<table>` (Indirizzo/Superficie), il dettaglio
  **non ha né `<table>` né `__NEXT_DATA__` né JSON-LD** → coppie di `<p>` fratelli con label
  `Tipologia`/`Comune`/`Indirizzo`/**`Valore`**/`Superficie`. Il `<title>` contiene **`rif. IT…`**, id stabile utile al **dedup**.
  Non espone locali/camere/bagni/piano → per un eventuale residenziale servirebbe la **brochure PDF** (`media.getrix.it`).
- **Gotcha — falso positivo CAPTCHA**: il footer di **ogni** pagina recita "Questo sito è protetto da reCAPTCHA"
  (il widget è solo sul form di contatto, mai usato). Il `checkBlocked` condiviso cerca `/captcha/i` nel testo e
  **abortiva ogni dettaglio**. L'adapter usa un `checkPage` locale che verifica solo il blocco reale (HTTP 403/429,
  "accesso negato", iframe challenge, assenza dati attesi): **resta fail-closed, nessun CAPTCHA risolto**.
- **Decisione**: **resta DEFERRED**, ma il motivo cambia natura — da "aste fuori criteri" (sbagliato) a
  **"scrapeable e pronto, patrimonio non residenziale nell'area target"**. Promuoverlo ad ACTIVE aggiungerebbe
  un portale a resa nulla. **Nessuna login richiesta** (vetrina pubblica). Ricognizione Intesa **chiusa**.
- **LEZIONE (conferma del pattern Nextdoor)**: anche qui il blocco è di **contenuto**, non tecnico.
  **Verificare il contenuto PRIMA di investire nell'adapter**: la facilità di scraping non predice la resa.

### 2026-11-15 — Facebook RICOGNIZIONE CHIUSA: Marketplace sbloccato ma resa nulla per il flip

- **Login manuale eseguito** (2FA dallo smartphone), profilo persistente `facebook/profile/`.
- **Marketplace geolocalizzato su Bologna · 20 km**, persistente nell'account. URL stabile:
  `https://www.facebook.com/marketplace/110340245656034/search/?query=<q>&maxPrice=160000&exact=false`
  (`110340245656034` = ID città Bologna). `maxPrice` funziona server-side; `latitude/longitude/radius`
  nell'URL sono **ignorati**; lo slug `/marketplace/bologna/` perde la geo → usare l'ID numerico.
- **Cambio località**: il controllo "<Città> · <N></n> km" apre il dialog "Cambia luogo". Digitare "Bologna"
  **non abilita "Applica"**: serve selezionare il suggerimento (`pressSequentially` + `ArrowDown` + `Enter`).
  Raggio disponibile: 1/2/5/10/20/40/60/80/100/250/500 km (**no 30**) → scelto 20 km.
- **Categoria "Vendite di case" (`category_id=1270772586445798`) è VUOTA su Bologna** → usare query testuale.
- **Raccolta**: 589 card su 9 query, 72 candidate ≤160k, **7 in zona, 0 BIG, 0 SMA**.
- **Criticità decisiva — la card non è affidabile, il dettaglio è obbligatorio**:
  (1) la città nella card è la **sede del venditore**, non la posizione dell'immobile (case in Puglia
  risultavano "Bologna"); (2) le card **"Affitti" hanno lo stesso layout delle vendite** ("2 camere da letto
  1 bagno Casa") col prezzo *al mese* → un affitto da €91.350/mese era stato classificato **BIG**;
  (3) nel mix finiscono anche **auto usate** (Mercedes GLE a €30.990);
  (4) l'unica vendita residenziale reale in zona (bilocale via Zanardi 196, 43 m², €149.000, privato)
  è pubblicata **3 volte** con `item_id` diversi → dedup interno per indirizzo+prezzo+mq, ed è fuori criteri.
- **Strumenti**: `facebook/probe/filter-marketplace.mjs` (filtro zona + esclusioni affitto/non-res/fuori-zona
  + gate sugli esiti verificati) e `facebook/probe/marketplace-verificati.json` (esiti dal dettaglio).
- **Decisione**: Marketplace Facebook è **tecnicamente scrapeable** ma **non promuovibile ad adapter
  primario**: costo di verifica del dettaglio alto, resa zero sui criteri flip. Resta **fonte P2P
  complementare** per STALE, sezione informativa nel sito. **Ricognizione Facebook chiusa** → si passa a Nextdoor.

### 2026-11-15 — Nextdoor RICOGNIZIONE CHIUSA: login wall + fonte non immobiliare

- **Browser agent-controlled** su `https://it.nextdoor.com/login/`. Nessun WAF/CAPTCHA: l'unico blocco è l'autenticazione.
- **Credenziali assenti**: `NEXTDOOR_USER`/`NEXTDOOR_EMAIL`/`NEXTDOOR_PASS`/`NEXTDOOR_PASSWORD` tutte vuote, nessun `.env` → sarebbe servito login manuale. **Non richiesto** (vedi esito).
- **Login wall verificato**: `/for_sale_and_free/` (con e senza `?category=for_sale`), `nextdoor.it/for_sale_and_free/`,
  `/choose_address/` → tutti chiusi. **Status HTTP 200 anche sulla pagina di login** → il rilevamento va fatto
  su URL/contenuto finale, non sullo status. **404**: `/neighborhood/bologna/`, `/city/bologna/`, `/it/for-sale-and-free/`.
- **Selettori confermati sul campo** (il registry era già corretto): `input#id_email` (**`type=text`**, non `email`),
  `input#id_password`, `button#signin_button`; OAuth `#google-button`/`#facebook-button`. Form `method=get`.
- **URL pubblici scoperti**: `/trova-quartiere/` → 20 regioni (**Emilia-Romagna = `emr`**) → `/trova-quartiere/emr/`
  → elenco città. Pattern reale: **`/citta/<slug>--<regione>/`** e **`/quartiere/<slug>--<citta>--<regione>/`**.
- **Copertura geografica ottima**: **107 quartieri su tutti e 6 i comuni della whitelist**
  (Bologna 63 · San Lazzaro 14 · Casalecchio 11 · Castenaso 4 · Pianoro 8 · Zola Predosa 7),
  119 gruppi a Bologna, "1.000+ listings". Mappa persistita in `nextdoor/probe/quartieri-target.json`
  (estrattore: `nextdoor/probe/estrai-quartieri.mjs`).
- **Criticità decisiva — la fonte non è immobiliare**: le pagine SEO espongono la sezione
  **"For sale and free items nearby"**. Campionata su 6 pagine (città Bologna + Bolognina Nord-Ovest, Costa,
  Mazzini, Savena/San Lazzaro, Pianoro): sedie, divani, catene da neve, letti, armadi, macchina da cucire,
  carta Pokémon, congelatore, **auto usata a €6.500**. **0 immobili in vendita su ~36 listing.**
  L'unico match è *"Affittasi Garage Centro" €1* → escluso due volte (affitto ≠ vendita, garage ≠ residenziale).
  **For Sale & Free è il mercatino dell'usato del quartiere**, non esiste una categoria case/appartamenti.
- **Decisione**: **nessun adapter Nextdoor**, **nessuna richiesta di login**. Il login da solo non sbloccherebbe
  annunci utili: il limite è il **contenuto**, non l'accesso. La fonte **non entra in GLOBAL**.
  Rivalutare solo se emergono vendite reali nei **gruppi** di quartiere (canale diverso, chiuso al pubblico).
- **Gotcha tecnico — timing DOM**: una `page.evaluate` a ~2500 ms dal `goto` può restituire DOM **vuoto**
  (`input:[]`, `button:[]`, `form:[]`) con snapshot accessibility già popolato. **Non è shadow DOM**
  (`hostCount:0`) → usare `page.locator(sel).count()` (auto-wait) o ripetere la evaluate.
- **Gotcha tecnico — filtro link**: i link città stanno sotto `/citta/…`, non sotto `/trova-quartiere/<reg>/…`;
  una regex troppo stretta dà `links:[]` su una pagina piena → in ricognizione fidarsi dello **snapshot accessibility**.
- **Gotcha encoding**: `innerText` può arrivare in mojibake (`â‚¬` per `€`, `Â·` per `·`) → normalizzare prima del parsing prezzi.
- **Gotcha tecnico**: `window.__x` si **azzera ad ogni `page.goto`** → accumulare lato Node (`Object.assign`).
  Regex prezzo: `[\d.\s]` greedy cattura il contatore foto "+5" concatenando le cifre → usare `[\d.]`.
- **casait / idealista**: WAF (DataDome / 403). Il browser agent-controlled accede; il profilo Playwright headless no. Fail-closed: nessun aggiramento. Per idealista esiste `seed-from-browser.mjs` (geocode da fixare: indirizzo/zona dal titolo). Login opzionale censito nel runner (può ridurre gli attriti ma NON aggira il WAF).

### 2026-11-15 — FlatSearch RICOGNIZIONE CHIUSA: promosso ad ATTIVO (verdetto iniziale errato)

**Il differito più ricco del progetto era classificato per errore come "login obbligatorio".**
La prima ricognizione aveva provato solo URL intuitivi (`/compra`, `/ricerca`, `/annunci`, `/search`,
`/case/bologna`, …) — tutti 404 — e la home mostra un assistente AI che suggerisce un prodotto chiuso.
**Errore di metodo**: non erano stati letti i link reali della home. La home linka **"Annunci per città"**
verso i percorsi veri, tutti pubblici. `robots.txt` = `User-Agent: * / Allow: /` (vietati solo `/api/` e `/admin/`).
**Nessun login, nessun WAF, nessun CAPTCHA.** Il modale "Sign in" esiste ma è facoltativo.

**Resa misurata ≤160.000 € sui 6 comuni target: 344 annunci — più di tutti gli altri portali attivi messi insieme.**

| Comune                | ≤160k        |
| --------------------- | ------------- |
| Bologna               | 273           |
| Zola Predosa          | 18            |
| Pianoro               | 16            |
| San Lazzaro di Savena | 15            |
| Casalecchio di Reno   | 14            |
| Castenaso             | 8             |
| **Totale**      | **344** |

(Senza filtro prezzo Bologna dichiara 4.199 annunci. Mappa in `flatsearch/probe/resa-target.json`.)

- **Cos'è**: **aggregatore di 7 portali** (Subito, Immobiliare.it, Casa.it, Idealista, …). Ogni annuncio dichiara
  su quali portali è pubblicato → **la fonte migliore del progetto per il dedup cross-portale in GLOBAL**.
- **URL**: listing `/properties/sale/province-bologna/municipality-<slug>?price_max=160000&ordering=-updated_at&page=N`;
  dettaglio `/property/<UUID v4>`; pagina provincia elenca i comuni e i loro slug.
- **GOTCHA slug**: gli spazi sono **`%20`, NON trattini**. `municipality-casalecchio%20di%20reno` ✅ —
  `municipality-casalecchio-di-reno` ❌ 404. Apostrofo non encodato (`castello%20d'argile`).
- **GOTCHA filtri**: **solo `price_max` è onorato**. `priceTo`/`max_price`/`maxPrice`/`prezzoMax`/`price=0-160000`/`priceRange`
  sono ignorati **SILENZIOSAMENTE** (il totale non cambia e sembra che funzionino). 20 card/pagina.
  *Regola generale: verificare sempre il contatore dopo aver applicato un filtro, non fidarsi del nome del parametro.*
- **JSON-LD È LA FONTE PRIMARIA DEL DETTAGLIO** (seconda correzione: una nota intermedia diceva che il JSON-LD
  contenesse solo Organization/WebSite). Il secondo blocco `<script type="application/ld+json">` ha un `@graph`
  con 4 nodi: Organization, WebSite, **`RealEstateListing`**, BreadcrumbList. **Cercare il nodo per `@type`, non il primo.**
  Fornisce `geo.latitude/longitude` reali, `offers.price`, `about.floorSize/numberOfRoomsTotal/numberOfBathroomsTotal`,
  `address.streetAddress/addressLocality/postalCode`, `name`, `description`, `image[]`, `datePosted`.
- **DOM come fallback**: `.meta-card__label` / `.meta-card__value` → Superficie, Locali, **CAMERE** (esposte:
  correzione di un'altra nota che le diceva assenti), Bagni, Tipologia, Piano, Classe energetica, Riscaldamento.
  `.property-detail-price`, riga sotto `<h1>` (`indirizzo · Comune, Quartiere`), "Proposto da <agenzia></agenzia>"
  (assente ⇒ **privato**, utile a STALE), "Altre caratteristiche". **Contatti NON esposti** ("disponibili sul portale di origine").
- **GOTCHA COORDINATE — il bug più insidioso incontrato finora**: cercare `lat` con regex libere nell'HTML
  matcha **"F-lat-search"** (nome del brand) e numeri casuali, producendo coordinate **plausibili ma FALSE**,
  identiche su annunci di quartieri diversi. Il primo pilota aveva tutte le coordinate uguali (44.4938203, 11.3426327)
  e il difetto non era visibile a occhio. Diagnosticato con 3 probe (0 coppie plausibili → dump delle occorrenze di "lat"
  → intercettazione delle risposte). **Si legge solo il JSON-LD**; se serve una regex, word-boundary obbligatorio
  (`\b(?:latitude|longitude|lat|lng|lon)\b`). La mappa dichiara "zona, non indirizzo esatto": precisione di quartiere,
  sufficiente per il filtro ≤3 km.
- **Chiave di dedup esatta (opportunità non ancora sfruttata)**: i link ai portali d'origine sono tracker
  `/api/property-analytics/<ID numerico>/track` dove **l'ID è l'ID dell'annuncio sul portale d'origine**
  (668297848 = Subito, 134727351 = Immobiliare.it). Incrociando `portaliOrigine` + questi ID con gli `id` degli
  adapter diretti si può ottenere un **dedup esatto** invece che euristico. Campo `portaliOrigine` già salvato negli annunci.
- **Trappole dati**: (1) **nuda proprietà nel mix** (2 su 12 nel pilota) → esclusa; (2) **affitti marcati VENDITA**
  a € 1.200 → sanity `prezzo < 15000 ⇒ null` (fail-closed); (3) **UUID diversi per lo stesso immobile**
  (via della Barca 47 due volte, stesso prezzo/mq) → dedup interno su **indirizzo+prezzo+mq**, non sull'id;
  (4) `mapStato` **ritorna l'input se non riconosce nulla** → passargli solo un estratto breve, mai la descrizione
  intera (il pilota aveva `stato` = descrizione completa).
- **Pre-filtro superficie in `collectListings`**: il mix ≤160k è **dominato da monolocali 30-45 m²**, che il §2 esclude.
  La card espone i m² → si scartano prima di aprire il dettaglio: **344 candidati → 86** (~75% di dettagli evitati,
  ~4× più veloce) senza perdere nessun annuncio valido.
- **Adapter validato end-to-end**: `flatsearch/adapter.mjs` + `scrape.mjs`. Secondo pilota (post-fix JSON-LD):
  12 annunci, **10 coordinate distinte** (erano 1), `stato` breve, `zona` e `indirizzo` popolati, `portaliOrigine` su 12/12.
- **Registri aggiornati**: `build-site.mjs` DEFERRED→ACTIVE (**17 attivi, 8 differiti**), `core/auth-registry.mjs`
  rimosso da AUTH e aggiunto a `PUBLIC_NO_LOGIN` (19), env `FLATSEARCH_*` non più necessarie.
  Dettagli completi in [flatsearch/strategia.md](./flatsearch/strategia.md).
- **LEZIONE (terza conferma del pattern)**: Intesa sembrava utile ed è vuoto di residenziale; Nextdoor sembrava
  bloccato e non contiene immobili; **flatsearch sembrava chiuso ed è il più ricco**. Il verdetto va dato sul
  **contenuto reale**, non sull'aspetto della home né sugli URL intuitivi.
  **Tecnica riusabile**: leggere i link reali della home → compilare il form e osservare l'URL generato →
  ispezionare TUTTI i blocchi JSON-LD cercando il nodo per `@type` → misurare la resa prima di scrivere l'adapter.

### 2026-11-15 — FIX criterio superficie minima (bug condiviso, tutti i portali)

- **Bug**: la regola §2 *"monolocale vale come 1 camera SOLO se ≥55 m²"* era **documentata ma MAI implementata**.
  `core/filters.mjs` faceva `if (profile.monolocaleIsCamera && rooms === 1 && bedrooms < 1) bedrooms = 1;`
  **senza alcun controllo sulla superficie**; `superficieMq` non era mai referenziato nel file e non esisteva
  alcun `minSuperficie` nel progetto. Effetto: monolocali da **30-38 m² promossi a SMA su TUTTI i portali**.
  Scoperto grazie al pilota flatsearch, il cui mix è dominato da monolocali piccoli.
- **Fix** in `core/filters.mjs`: `minSuperficie: 55` su entrambi i PROFILES (il §2 lo prevede per BIG e SMA);
  esclusione con reason esplicita quando `superficieMq < 55`; il monolocale vale come camera solo con
  superficie **dichiarata e ≥55 m²**. Se la superficie **non è dichiarata** l'annuncio non viene escluso per
  la soglia (dato mancante ≠ violazione accertata) ma il monolocale **non** viene promosso a camera.
- **Validazione**: `test-superficie.mjs` — 7 casi mirati (38 m² escluso, 55 m² soglia esatta incluso, 70 m² incluso,
  mq non dichiarati, bilocale 60 m², BIG 45 m² escluso, BIG 70 m² incluso) + non-sovrapposizione BIG/SMA. **Tutti OK.**

---

## Dedup cross-portale: da euristico a ESATTO dove il portale lo consente

**Problema.** GLOBAL deduplicava solo per euristica (comune + prezzo ±1% + mq ±2,
conferme da agenzia/camere/locali/titolo, soglia 0.75). Funziona, ma sbaglia in due casi:
prezzo **obsoleto** su un aggregatore (delta > 1% ⇒ nessun match) e stesso immobile
con mq mancante. Con l'ingresso di flatsearch — che è un aggregatore degli stessi
immobili degli altri portali — il rischio di doppioni in GLOBAL diventa concreto.

**Soluzione.** Flatsearch espone, nel box "Pubblicato su", i link tracker
`/api/property-analytics/<ID>/track`: **quell'ID è l'id dell'annuncio sul portale
d'origine**. L'adapter ora salva `idsOrigine: [{portale, id}]` e `core/dedup.mjs`:

1. mappa il nome display sul nostro id portale (`ORIGIN_ALIASES`), ignorando i non mappati;
2. `sameOriginId()` assegna **score 1.0** al match dichiarato (aggregatore→diretto, o
   aggregatore→aggregatore che puntano allo stesso annuncio);
3. aggiunge un **secondo blocking sugli ID d'origine**, così il match si trova anche
   quando prezzo e mq divergono e il bucket comune+prezzo non li metterebbe a confronto.

**Garanzie.** Un ID numerico uguale su portali diversi **senza** dichiarazione d'origine
resta una coincidenza: nessun match. `SOURCE_PRIORITY` mette flatsearch **ultimo**, quindi
quando l'immobile arriva anche dal portale diretto vince sempre la fonte primaria.

**Verifica.** `test-dedup-origine.mjs` — 9 casi, tutti verdi: ID batte prezzo/mq divergenti,
match fallisce senza ID, coincidenza di ID tra portali non matcha, portale ignoto ignorato,
cluster unico con prezzo obsoleto, vince il diretto, due aggregatori convergono,
annuncio estraneo resta separato.

**JSON già raccolti.** `flatsearch/enrich-ids.mjs` rivisita solo i dettagli già noti e
aggiunge `idsOrigine` senza riscaricare gli annunci (salvataggio incrementale, stop
graceful su blocco, riprendibile con `--resume`).

**Decisione automatica.** Estendere lo stesso meccanismo agli altri aggregatori
(trovit, mitula, casaclick) **solo se** espongono un ID d'origine verificabile: non si
inventano chiavi. Finché non è verificato, restano sull'euristica.

---

## Qualità dati: regole centralizzate nel core

Le regole di qualità **non stanno negli adapter**: vivono in `core/` e valgono per tutti
i portali, coperte da un solo test. Un pattern duplicato nell'adapter è la causa più
frequente di esclusioni mancanti su un portale solo.

### Dove vive ogni regola

| Regola                        | API                                                       | Effetto                                              |
| ----------------------------- | --------------------------------------------------------- | ---------------------------------------------------- |
| Aste                          | `detectAuction(ad)` — `core/filters.mjs`             | esclusione da BIG/SMA, dal flip e dai comparabili ARV |
| Uso non residenziale          | `detectNonResidential(ad)` — `core/filters.mjs`      | esclusione da BIG/SMA e dal flip                      |
| Comune contraddetto dal testo | `comuneContraddetto(ad)` — `core/geo.mjs`            | esclusione da BIG/SMA e dal flip                      |
| Camere dal testo              | `bedroomsFromText(desc, locali)` — `core/schema.mjs` | conteggio camere reale, non dedotto dai locali       |
| Zona                          | `sanitizeZona(raw)` — `core/schema.mjs`              | scarta le zone catturate da frasi descrittive        |
| Mediane ARV                   | `computeMedians` — `core/flip.mjs`                   | le aste non entrano nei comparabili                  |

`detectAuction` riconosce 17 termini (`PVP`, `RGE`, `base d'asta`, `offerta minima di`,
`custode giudiziario`, `decreto di trasferimento`, `vendita giudiziaria`, …), **non** la
sola parola "asta".

### Due punti di ingresso indipendenti

`applyFilters` (profili BIG/SMA) e `analyzeFlip` (pool flip) hanno liste di "no" duri
**separate**: `analyzeFlip` non legge `applyProfiles`. Un fix in uno **non si propaga
all'altro**.

**Regola permanente: ogni nuova esclusione va aggiunta in ENTRAMBI** e coperta da un caso
in `test-qualita-dati.mjs`.

### Regole sul testo degli annunci

- **La descrizione batte il JSON-LD sul luogo.** Un JSON-LD può essere perfettamente
  coerente (comune, CAP, coordinate) e **falso**: gli aggregatori geocodificano le
  omonimie. `comuneContraddetto` confronta il testo con 29 `COMUNI_FUORI` **frase per
  frase**, scartando le frasi che parlano dell'agenzia ("Agenzia con sede a Modena" non è
  il luogo dell'immobile). Restituisce il comune con l'**iniziale maiuscola**: confrontare
  case-insensitive.
- **Le descrizioni arrivano spesso come blocco unico senza punteggiatura.** Lo split per
  frasi può produrre una sola frase che contiene sia il dato utile sia i contatti. Il
  flag contatti vale **dalla menzione in poi, non retroattivamente**: si analizza
  `raw.slice(0, contact.index)`.
- **Le camere si leggono, non si deducono.** La regex deve accettare il plurale
  (`camere?` con il `\b` finale) e i numerali in lettere. Il fallback `locali - 1`
  **gonfia** le camere: usarlo solo se il testo non dice nulla.
- **La zona non è una frase.** Espressioni come "servizi della zona quali attività
  commerciali" non sono un quartiere. `sanitizeZona` scarta i termini descrittivi
  (`quali`, `attività`, `commerciali`, `servizi`, `parchi`, `fermate`, …) preservando i
  toponimi legittimi ("Parco Nicholas Green") e le sottozone ("A / B").

### Nomi di campo dello schema (usare questi, non varianti)

`camere`, `locali`, `superficieMq`, `esito`, `esitoSma`, `isAuction`,
**`flip.candidato`**.

Un controllo scritto con un nome sbagliato (`camereDaLetto`, `candidate`) legge
`undefined` da entrambi i lati e riporta **"0 anomalie": un falso verde**. Nei test e
negli script di verifica usare sempre i nomi reali.

`ad._nonResidenziale` è **temporaneo**: `analyzeFlip` lo cancella dopo l'uso. Per
verificare il non residenziale sui dati pubblicati chiamare `detectNonResidential(ad)`.

### Strumenti

- **`sanitize-dati.mjs`** (root): corregge i JSON cached di tutti i portali **senza
  re-scrape**. Flag `--dry-run` e `--portale X`. **Corregge, non cancella**: gli annunci
  restano tracciabili e il sito mostra la motivazione dell'esclusione. Nel conteggio
  distingue i **campi mancanti** dai **valori sbagliati**: sommarli dà numeri gonfiati.
- **Il build riapplica i filtri** (`applyProfiles`) sui dati cached: se le regole in
  `core/filters.mjs` cambiano, il sito riflette le regole correnti senza un re-scrape.
- **`test-qualita-dati.mjs`**: **36 casi, tutti verdi**. Usa solo le API pubbliche del
  core (niente `eval` sul sorgente). Copre aste, comune, camere, `applyProfiles`,
  mediane ARV, non residenziale, zona, e **l'assenza di falsi positivi** sui 57 annunci
  legittimi di flatsearch.

### Semantica delle etichette KPI

`inTarget` nella webapp filtra **solo per comune**: i "226" sono l'**area ammessa**, non i
selezionati. Le etichette lo dicono esplicitamente: *"Immobili unici (dedup)"* (246),
*"€/m² mediano area ammessa"*, *"Annunci area ammessa per portale"*.

BIG/SMA mostrano di proposito **tutti** gli annunci dell'area con badge e filtro "Esito":
è il modo di leggere anche le motivazioni di esclusione, non un difetto.

### Stato verificato

| Metrica                | Valore                                                                        |
| ---------------------- | ----------------------------------------------------------------------------- |
| Annunci lordi          | 327                                                                           |
| Immobili unici (dedup) | **246**                                                                 |
| Nell'area ammessa      | 226                                                                           |
| Selezionati BIG        | **13**                                                                  |
| Selezionati SMA        | **5**                                                                   |
| Candidati FLIP RENO    | **8** (0 verdi, 0 gialli, 8 rossi)                                      |
| Aste flaggate          | **21** (bakeca 1, attico 2, trovacasa 8, casadaprivato 1, flatsearch 9) |
| Aste tra i target      | **0**                                                                   |
| Target sotto 55 m²    | **0**                                                                   |
| Camere discordanti     | **0**                                                                   |
| Zone spurie            | **0**                                                                   |

Miglior RENO: `immobiliare/127234671`, Bologna Borgo Panigale, 160k, 98 m²,
**ROI 7,3% rosso** (ARV 2600 €/m² da override zona). Nessun candidato RENO sotto 40 m²:
**non serve una soglia di superficie aggiuntiva** nel pool RENO.

Suite: `test-qualita-dati` 36/36, `test-dedup-origine` tutti OK, `test-superficie` tutti
OK, `validate-site` coerente. Webapp verificata nel browser agent-controlled:
**0 errori JS**, 17 portali attivi, 8 differiti.

**Backup conservati.** `.bak-sanitize/` (17 JSON pre-sanitize) **non viene rimosso**: è
l'unica copia dei valori originali e permette di auditare ogni correzione. Il build legge
solo `annunci-*.json` nelle cartelle `output/`, quindi il backup non influenza il sito.

### 2026-11-19 — Diagnosi 403 wikicasa (primo uso operativo del flusso ibrido D9)

- Profilo Playwright wikicasa: 403 persistente (headless e headed, backoff rispettato) → STOP D4. Ultimo run OK: 18/11, 75 annunci.
- Browser reale (Copilot Browser): listing e dettaglio leggibili, 75 card, JSON-LD `RealEstateListing`+offers+geo intatto → **nessun cambio DOM, adapter valido**.
- Probe agent-driven archiviati (listing+detail) in `probe-archive/probe-agent-wikicasa.json`; `probe:verify --from-archive` 3/3 OK.
- `probe-verify` esteso: supporto `probeChecks.detailChecks` (asserzioni JSON-LD sul dettaglio, step separato da archivio o 1 pagina live extra).
- Diagnosi e piano (attesa 24-48h, poi retry a freddo) in `wikicasa/strategia.md`. Nessun aggiramento.

### 2026-11-19 — Migliorie runner A+B+D (approvate dall'utente)

- **A — Cooldown anti-ban**: nuovo `core/health.mjs` + `core/portal-health.json`. Un `BlockedError` registra il portale con **cooldown fisso 24h** (scelta esplicita dell'utente: NON crescente); un run riuscito lo azzera (evento `recovered`). Runner e `run-all` saltano i portali in cooldown; **exit code 3 = bloccato/saltato** (prima i blocchi uscivano 0 e sembravano successi). `--force` ignora il cooldown, solo dopo verifica manuale. Storico eventi con cap 200.
- **B — Retry dettaglio + coda falliti**: errore transiente sul dettaglio → 1 ritento dopo pausa lunga (15-25s); mai sui `BlockedError` (D4). Doppio fallimento → `<portale>/output/falliti-<stamp>.json`; `--retry-failed --resume <json>` riprova solo quelli senza ri-raccogliere le listing.
- **D — Report**: ogni run scrive `<portale>/output/run-summary-<stamp>.json` (annunci, nuovi, BIG/SMA, falliti, blocco, durata); `run-all` aggrega in `logs/run-<stamp>/report.json` con riepilogo console (⛔ bloccati distinto da ✖ errori).
- Test: `node test-health.mjs` 8/8; test end-to-end runner con adapter finto 4/4 (retry recupera, coda falliti, retry-failed, blocco→exit 3+cooldown, skip senza browser).
- Wikicasa registrato in cooldown fino al 2026-11-20 07:20 UTC (blocco diagnosticato oggi).


### 2026-11-19 — Track A: ledger temporale unificato (memoria tra i run)

- Nuovo `core/ledger.mjs` + `ledger.json` in root (write atomico tmp+rename). Chiave di identità: il **cluster dedup**, non il singolo annuncio — chiavi `portale:id` + `orig:portale:id` (idsOrigine degli aggregatori, alias inclusi): stesso immobile su più portali o con fonte vincente cambiata resta UNA voce (`L000001`…).
- Per voce: `firstSeen/lastSeen` (**giorni osservati**, non dichiarati), serie prezzi per fonte (1 punto/giorno, solo sui cambi), ribassi reali per fonte, stato attivo/sparito, ripubblicazioni, ultima istantanea. Fusione automatica quando il dedup unisce voci prima separate (vince il firstSeen più vecchio).
- **Ribasso = calo sulla STESSA fonte**: cambiare fonte vincente (o portale che sparisce dal cluster) non è un ribasso. Il conteggio mostrato è il max tra le fonti, non la somma (lo stesso calo propagato su N portali si conta una volta).
- **Sparito ≠ venduto**: "non più visibile" → probabile vendita/rimozione. **Guard anti-run-rotto**: se >50% delle voci attive (>20 totali) è assente, NESSUNA sparizione marcata (`guardAttivo` nel diff e nel sito) — più probabile un portale rotto che 100 vendite insieme.
- **Ripubblicazioni con ID nuovo**: merge solo su voce sparita, stesso comune+indirizzo normalizzato, mq ±2, prezzo ±10%, candidato UNIVOCO (2 candidati = ambiguità → nessun merge). firstSeen preservato: il venditore non azzera l'anzianità cambiando ID.
- **Idempotente**: re-run nello stesso giorno aggiorna il punto di giornata senza duplicare serie/diff/run. Aste escluse dal ledger (D7, come dal dedup standard). Prezzo null non entra nelle serie.
- Integrazione: `build-site.mjs` aggiorna il ledger dopo il dedup, allega `a.ledger` (compatto: firstSeen, giorni, ribassi, timeline cap 12) agli annunci e pubblica `payload.novita` (diff + spariti ultimi 30 gg + ultimi 30 run). `--no-ledger` per build effimere. `analyzeFlip` accetta `osservazioni`: STALE usa max(giorni dichiarati, osservati) e i ribassi cross-run del ledger al posto dello storico per-portale.
- Sito: vista **Novità** (nuovi/ribassati dall'ultimo run, per GLOBAL e per portale), badge NUOVO/RIBASSATO sulla colonna Annuncio, KPI e card "Ribassi osservati" / "Spariti — probabili vendite" in dashboard GLOBAL, blocco "Memoria radar" con timeline prezzi nel dettaglio.
- Test: `node test-ledger.mjs` **58/58** (creazione, idempotenza, ribassi, guard, riapparizioni, ripubblicazioni univoche/ambigue, multi-fonte, fusioni, idsOrigine, persistenza, integrazione STALE). Regressione: dedup-origine e superficie tutti OK. Primo run reale: 801 voci su 880 unici (79 cluster asta esclusi), secondo run stesso giorno 0 nuovi. `validate-site` OK, UI verificata nel browser agent-controlled.
- **FAIL pre-esistenti** in `test-qualita-dati` (5): i fixture `ecd8fb7c` (trovacasa) e `29655698` (idealista) non sono più nei dataset correnti del 18/11 — i test leggono l'ultimo JSON, non fixture congelate. Non correlati al ledger; da congelare i fixture in un round dedicato.


### 2026-11-21 — Filtri nativi su TUTTI i portali (campagna approvata dall'utente: "tutti")

**Problema**: il run del 20/11 raccoglieva ~1053 annunci lordi, di cui ~525 (50%)
sopra i 160k — scartati solo a valle, sprecando pagine, dettagli e geocoding.
Solo 5 portali filtravano lato server (immobiliare.it, idealista, trovacasa, mitula,
flatsearch); attico/casadaprivato avevano reti client-side documentate.

**Ricognizione**: Flusso 1 D9 sul browser reale per i 9 portali mancanti (≤3 pagine
cadauno, ritmo D4), probe archiviati in `probe-archive/probe-agent-<id>.json`.
Ogni URL filtrata è stata VERIFICATA sul campo (conteggi/chips/card), mai inventata.

| Portale | Meccanismo | Prima → Dopo (Bologna) |
| --- | --- | --- |
| subito | query `?pe=160000&szs=40` (**pe=MAX, ps=MIN: trappola**) | 1379 → 484 |
| bakeca | slug path `mqcaseinvendita/40-0/prezzoimmobile/0-160000/` (**query string ignorata**) | 519 → 141 |
| trovit | path `-160000-euro` (semantica "intorno" ~+5k) + **rete client-side ≤160k** | 5475 → 297 |
| wikicasa | query `?PrezzoMassimo=160000&SuperficieMinima=40` (**case-sensitive**) | ~1529 → 61 |
| caasa | query `?euro-a=160000&mq-da=40` | filtrato, 13 pagine |
| remax | query `?prezzo_max=160000&superficie_min=40` | 6 (tutti >200k) → 0 |
| tempocasa | **NESSUN filtro via URL** (JS-only, fasce fisse) → rete client-side sul dettaglio | invariato, dettagli risparmiati |
| tecnocasa | query `?max_price=160000&min_surface=40` | 15 → 6 |
| tecnorete | stessi parametri (piattaforma/DB condivisi con tecnocasa) | 15 → 6 |

**Paginazioni corrette dove i filtri le cambiavano**: subito `&o=N`; wikicasa `&p=N`;
caasa `&page=N` (il vecchio `page-N.html` con filtri dà **404**); remax `&page=N`;
tecnocasa/tecnorete `/pag-N.html?query` (query preservata).

**Reti client-side** (dove il server non basta): trovit ≤160k in collectListings
("intorno" tollera +5k); tempocasa ≤160k/≥40mq in scrapeDetail → null (il runner
salta, niente geocoding sprecato). remax: guardia "Nessun annuncio trovato" per NON
raccogliere le card suggerite di altri comuni a 0 risultati.

**probeChecks su tutti e 9 gli adapter** + estensioni minime del tooling:
`stripQuery:false` (trovit: i link vivono nella query), check `nextData` (subito;
nei probe Playwright non misurato → inconcludente, non rotto), `minCards` (remax:
0 card legittimo), sameUrl tollerante a www/slash in pickStep.

**Verifica**: `probe:verify --from-archive` exit 0 su 9/9. Test core invariati:
browser-probe 7/7, ledger 58/58. Verify live headless: caasa 3/3 ✅, tecnocasa 2/2 ✅,
tecnorete 2/2 ✅ (tollerano headless); subito 45 card ✅; remax 0 card = filtri OK.
bakeca/trovit/wikicasa/tempocasa: 403/CAPTCHA in headless — **atteso, headless rilevato
(decisione 15/11: SEMPRE headed)**, cooldown 24h registrato, nessun aggiramento;
adapter validati sull'evidenza del browser reale. Avviso `--headless` documentato
nell'header di probe-verify.

**Soglia di raccolta = 40 m²** (target utente), non 55: i profili BIG/SMA restano
più stretti (minSuperficie 55) e si applicano a valle, invariati (D2).
Atteso: il ~50% di volume fuori budget sparisce a monte; primo run di conferma
al prossimo `npm run radar` (4 portali saltati per cooldown fino al 22/11).

### 2026-11-26 — Facebook GRUPPI: adapter costruito (fonte P2P complementare, OPT-IN)

Richiesta del PO: passare al vaglio **tutti** i gruppi immobiliari, accettare annunci con
**campi mancanti** purché i dati presenti rispettino i parametri.

**Scelte di design**
- **Doppio canale** in `collectListings`: ① listing Marketplace embedded nel gruppo (`product_id`
  da `/commerce/listing/<id>` o `?product_id=` → ID stabile `L<pid>`, prezzo/luogo strutturati);
  ② **post di testo libero** (ID `P<pid>` o hash del testo) con parsing regex (prezzo, mq, locali,
  camere, bagni, tipologia, piano, stato, APE, via, zona).
- **Fail-open in adapter, fail-closed nel core**: l'adapter **non scarta mai** per campo mancante;
  produce l'annuncio e lascia decidere a `applyProfiles`, che motiva l'esclusione ("Prezzo non
  dichiarato", "Coordinate non disponibili"). Così il dataset mostra **cosa c'è** senza falsi
  positivi nei BIG/SMA. È l'effetto voluto dalla regola del PO.
- **`comune` lasciato vuoto di proposito**: la città della card è la **sede del venditore**, non la
  posizione dell'immobile (gotcha 15/11). Sono `via`/`zona` + geocoding di `core/enrich.mjs` a rendere
  selezionabili gli annunci FB.
- **Tetto per gruppo** `max(5, ceil(maxAds / GROUPS.length))`: senza, il primo gruppo esaurirebbe il
  budget e gli altri non verrebbero mai vagliati (bug scoperto dallo smoke test).
- **Gruppo non accessibile** (privato/non iscritto) → `salto`, non errore. **Login wall** ≠ blocco
  anti-bot → messaggio operativo (`node facebook/probe/login-wait.mjs`), nessun `BlockedError`, quindi
  **nessun cooldown immeritato** (D4).
- **Portale OPT-IN**: `facebook` in `OPT_IN` (non `PORTALS`) in `run-all.mjs`: serve la sessione
  autenticata e il ritmo lento (`pace.minMs 5000`).
- **Ritmo D4**: max 8 scroll/gruppo (env `FB_MAX_SCROLLS`), pause 2,5–5s, feed virtualizzato harvestato
  in modo incrementale (`Set` di ID già visti), click su "Altro…" **prima** della lettura, sanificazione
  zero-width + rimozione del rumore `<span>Facebook</span>`.

**Validazione**
- `node facebook/probe/adapter-smoke.mjs`: harness **offline** con pagina mockata (dispatch sul
  `.toString()` delle funzioni iniettate). Ha smascherato **3 bug di parsing**: `matchAll` con regex non
  global, moltiplicatore `000` applicato ai numeri già completi, "euro 590k" non matchato (vinceva
  l'"anticipo 30.000"). Riscritto `extractPrezzo` con blocchi condivisi (`NUM`/`SCALE`/`UNITS`) +
  `toNumber`/`scaleOf`; plausibilità 15k–2M e **massimo nel range** (i valori minori sono caparra/spese).
- `probe:verify --id facebook --from-archive` → **exit 0** (3/3 asserzioni). Archivio:
  `probe-archive/probe-agent-facebook.json` (step `gruppi-iscritti` + `listing`).
- Esito ricognizione gruppi iscritti (26/11, `facebook/probe/joined-groups.mjs`): **16 gruppi, solo 1
  immobiliare** (`109764239152` "vendita case tra privati") → il grosso del vaglio sono gruppi **censiti
  pubblici** in `strategia.md`, non iscritti.

### 2026-11-27 — Facebook GRUPPI: tre correttivi (geocoding, canale dettaglio, rilevanza)

Bilancio del pilota 26/11: 26 annunci, **0 BIG / 0 SMA, geocoding 0/26**, `indirizzo` 0/26, `zona` 2/26.
Diagnosi con `facebook/probe/inspect-run.mjs` + `diag-geocode.mjs` e tre probe dedicati. Correttivi in
`facebook/adapter.mjs` (dettaglio in `facebook/strategia.md`):

- **Fix A — `comune` derivato (era la causa strutturale dei 0/26)**: `core/enrich.mjs geocodeAds` costruisce
  **ogni** query Nominatim solo `if (ad.comune)`; l'adapter 26/11 lasciava `comune=''` di proposito →
  **nessun annuncio FB era geocodabile** e `core/filters.mjs:362` li escludeva tutti con
  "Coordinate non disponibili", indipendentemente da prezzo/mq. `derivaLuogo(testo)` esporta ora la
  derivazione a quattro livelli (toponimi di `FRAZIONI_NOTE` → `COMUNI_FUORI` con preposizione di luogo →
  `card.cityHint` se in whitelist → nome del gruppo), con anestetizzazione delle stringhe di via, scelta del
  toponimo più vicino all'inizio della riga, righe `NON_LUOGO` (agenzia/sede/confronti) ignorate e
  `escludeToponimo()` sui falsi amici. **Invariata la regola del progetto**: l'adapter deriva solo ciò che la
  pagina dichiara, il giudizio resta ai filtri centrali (casing innocuo: `filters.mjs:329` e
  `frazioneCentro` lowerizzano).
- **Fix B — il canale di dettaglio era morto, in silenzio**: `L 0, P 26` nel pilota.
  `probe-listing-detail.mjs` e `probe-card-anchor.mjs` provano che `/marketplace/listing/<pid>` reindirizza a
  `partner_listing/` e `/marketplace/profile/<uid>/?product_id=<pid>` apre una pagina "selezioni partner"
  vuota: **entrambi HTTP 200, senza banner né login wall**, quindi lo scraper li interpretava come
  "annuncio non più disponibile". Unico canale vitale = permalink `/groups/<gid>/posts/<pid>/`; `HARVEST_FN`
  lo risale dal DOM (`climb()`), e se non c'è si usa il **solo testo della card** senza navigare (`url:''`).
- **Fix C — gate di rilevanza**: `eAnnuncioImmobiliare()` + `eOfferta()` scartano post non immobiliari e
  richieste d'acquisto ("cerco casa", "affittasi"), **non** i parametri flip (quelli restano al core).
  Gli scarti `null` dell'adapter finiscono in `output/scarti-<stamp>.json` con motivazione reale: prima
  `core/runner.mjs` alimentava la coda `falliti` solo su eccezione, quindi gli scarti logici erano
  invisibili e non riprovabili.
- **Scroll robusto** `SCROLL_FN`: `window.scrollBy` montava in 3 gruppi su 4 → escalation su window e
  contenitori scrollabili, con log diagnostico per gruppo.
- **Ripartenza programmata** (`facebook/scheduler.mjs`, `scrape.mjs --auto-restart`): il marketplace dei
  gruppi ha un tetto giornaliero; a 0 annunci nuovi senza blocco lo scheduler pianifica `+24h` in
  `output/schedule.json` e il processo resta vivo fino alla finestra (scelta del PO).
- Validazione: smoke test offline **7/7** sulla tabella assertiva di `derivaLuogo` e 3/3 card rumorate
  (oroscopo e "cerco affitto" esclusi); run headed reale 27/11 su 12 gruppi: **30 card → 25 annunci,
  geocoding 5/25 (era 0/26), `zona` 8/25, `indirizzo` 8/25, 0 BLOCKED, 0 errori**, 0 BIG/0 SMA.

### 2026-11-27 (sera) — Facebook: Fix D, la sanitizzazione del testo è il collo di bottiglia

Il run 27/11 ha provato i Fix A/B/C ma ha lasciato 20/25 annunci senza coordinate. Analizzando i testi con
`probe/inspect-run.mjs` la causa non è la logica di derivazione: è che **Meta consegna il testo lordo**, e
ogni estrazione lavora su spazzatura. Misura in `facebook/adapter.mjs`, asserzioni in
`facebook/probe/clean-cromo.mjs` (**8/8 verdi**):

- **`spogliaCromo()`**: toglie la cornice del feed (`ha pubblicato qualcosa su…`, `risposto su Messenger`,
  `N giorni fa`, `N foto`, `Scopri +`, `Facebook`) e i **nomi dei gruppi**. Due dettagli non ovvi:
  `\bFacebook\b` **non matcha mai** la stringa reale `FacebookFacebookFacebook…` (dopo la parola c'è una
  lettera, non un word boundary) → serve `(?:Facebook\s*)+`; e il nome del gruppo contiene
  "casa/vendita/immobiliari", quindi un repost vuoto superava il gate di rilevanza (3 card nel run).
- **`desincolla()`**: Meta incolla i token (`Bologna3 camere`, `Piazza MaggiorePrivilegiamo`), e il match
  dei toponimi di `derivaLuogo` è `(?:^| )nome(?: |$)` → senza spezzare, il comune **non esiste** e
  l'annuncio non è geocodabile. È la causa residua dei 20/25 senza coordinate.
- **`eOfferta()` a forma debole**: 6/25 erano richieste d'acquisto scritte **a metà** testo, invisibili a un
  regex ancorato a inizio stringa. Ora `RE_DOMANDA` è libera e cede solo davanti a un **verbo di vendita in
  prima persona** (`vendo/vendiamo/cedo/propongo/offro`) — non alla parola "vendita": "stiamo cercando una
  villetta in vendita" è una domanda.
- **Estrattori**: `extractMq` rigetta `0 mq` (era `superficieMq=0`, un dato falso, non assente) e ammette
  10–2000; la regex *via* accetta solo token maiuscoli (max 4 parole + civico) invece di divorare la frase
  ("via Benedetto Marcello sono disponibili 3"); `FUORI_EXTRA` estende `TOPONIMI_FUORI` alle città fuori
  area realmente presenti (Milano, Roma, Reggio Calabria, Aprilia, Arona) così l'esclusione diventa
  **"Comune non ammesso"** invece del fuorviante "Coordinate non disponibili".
- Il gate di `collectListings` e `scrapeDetail` valutano il testo **spogliato e desincollato**, non il lordo.
- Limite operativo: `probe:verify -- --live` apre un browser sullo **stesso profilo** `facebook/profile/`
  dello scraper → non eseguibile durante un run (lock del profilo).

### 2026-11-27 (sera tardi) — Facebook: Fix E2, la storia del permalink è nel dialog, non nel feed

Terzo run headed `fb-run-27b`: **22 card → 12 annunci, 10 scarti, geocoding 1/12, 0 BIG / 0 SMA, 0 blocchi**
(`facebook/output/pilot-2026-11-27b.log`). Restavano 4 annunci con **titolo e dati incoerenti**: la
diagnosi iniziale ("prezzo rubato dai commenti") era **falsa**. Tre probe Playwright
(`probe-detail-dom` → `-scope` → `-dialog`) hanno mostrato la struttura reale:

| Verità verificata | Evidenza |
| --- | --- |
| Il permalink apre un `[role="dialog"]` **sopra** il feed, ma `[role="main"]` resta il feed con **altre storie** | `main` = 1 elemento, 4 paragrafi non-commento: "Cerco badante convivente…" |
| La storia richiesta è l'unico paragrafo non-commento del dialog | `dialog` = 2 (doppiati), 1 storia ciascuno: "Vendo trilocale mq. 104 a Buccinasco… 455.000" |
| I commenti hanno un marcatore strutturale | 22 `role=article` con `aria-label="Commento di …"` (11 commenti doppiati) |
| I DOM FB superano i 25 livelli | serve `el.closest(marker)`, non una camminata di `parentElement` |
| Il `<title>` è un'ancora | `"<gruppo> | <incipit storia> | Facebook"` |

Quindi "prendi il `div[dir="auto"]` più lungo della pagina" **eleggeva un annuncio diverso**: il prezzo
455000 era corretto, il `titolo` proveniva dalla storia sbagliata.

**Decisione**: `DETAIL_FN` riscritta con raccolta **per contenitore** (dialog prima del feed), esclusione
strutturale dei commenti, ancoraggio al `<title>` (segmento centrale, normalizzato, primi 28 caratteri) e
campo diagnostico `scope`. `extra` (i commenti) **non viene mai sommata** al corpo.
**Vincolo tecnico scoperto**: `page.evaluate` serializza solo il *corpo* della funzione → ogni funzione o
costante di modulo referenziata dentro `*_FN` genera `ReferenceError` nel browser. La logica di isolamento
è quindi **duplicata** (inline in `DETAIL_FN` + `isolaStoria()` esportata e testabile offline), con commento
che impone di tenere allineate le due copie.

Correttivi collegati: `extractVia` riconosce il **chip autore** (`RE_CHIP_AUTORE`, rimuove la coda maiuscola
solo se ricompare subito dopo come `Nome … ·`); `tagliaCommenti` è declassato a **guardia** sul testo già
isolato (serve per i repost, dove il corpo arriva come stringa unica).

**Verifica**: `facebook/probe/clean-cromo.mjs` **11/11 verdi** (caso 9 riscritto, caso 10 nuovo su
`isolaStoria`); probe live sui 5 permalink inquinati (`facebook/output/probe-detail-fix.txt`) →
`P10165303131334153` = "Vendo trilocale mq. 104 a Buccinasco… Euro 455.000", prezzo 455000, privato true;
`P10165294624009153` = "Vendesi piccolo appartamento… Piansano (VT)", 30000. Gli altri tre permalink sono
**scarti corretti** (dump in `facebook/output/probe-scarti.txt`): due richieste d'acquisto ("Cerco casa da
3 locali in poi, minimo 60mq. Budget 230k" / "Siamo una famiglia alla ricerca di una casa di grandi
dimensioni…", dove 70/400 mq sono **requisiti**, non dati) e uno con la sola riga titolo "Vendo garage
Bologna" (<40 caratteri dopo la sanificazione). Procedura rimessa in `facebook/probe/PROBE-E2.md`.

**Non è un bug il geocoding 1/12**: `core/enrich.mjs` pone `MAX_GEOCODE_KM = 12`, `plausible()` respinge
fuori area, `raggioComuneKm` 30 km solo con `place:true`, e ogni query richiede `comune`. I post dei gruppi
citano raramente un comune dell'area → la maggioranza **deve** cadere. La guardia resta (D4), va
documentata, non aggirata. `probeChecks` aggiornato al double shape dei link
(`/(?:\/groups\/[0-9A-Za-z._-]+\/|\/marketplace\/)`, prima il solo `\/groups\/\d+\/` non trovava nulla con
i link campionati dai gruppi a slug: `bolognacasavendo`, `appartamento.a.costa`).


### 2026-11-28 — Facebook: Fix F, il testo del feed non si somma più alla storia del permalink

Quarto run headed con la `DETAIL_FN` di Fix E2: i 4 titoli inquinati erano spariti, ma dai 17 annunci di
`annunci-2026-11-26-21-50.json` restava sporcizia: `P10165303131334153` si trascinava la coda del feed
("Kevin Alvin · 1 g Ciao, il prezzo segnato è in euro?Mi piace Rispondi Condividi 48"), la card-only
`L1878792209963236` era ridotta a chip Meta, e tre richieste d'acquisto passavano il gate
(`P29786046840981678` 230k, `P26399019719717474` 320k, `P994323553263570` 400 mq).

Causa unica, nel codice di `scrapeDetail`: `tagliaCommenti([data.main, card.hint].join('\n\n'))`. La storia
del permalink (ormai corretta) veniva **concatenata** al testo della card del feed, così in un unico blocco
convivevano l'annuncio vero e quello del vicino; `extractPrezzo` prende il **massimo** dei candidati e
`extractMq` accetta 10–2000 → un prezzo più alto nel blocco sbagliato **sbatteva fuori** quello giusto.

**Decisione**: `corpo = storia`, punto. Il `hint` del feed non si usa mai per una card navigata, nemmeno
come riserva quando la storia è breve. L'eccezione è solo la **card listing senza `postHref`** (canale
morto, Fix B), dove non c'è pagina da aprire e il feed è l'unica fonte.

Perché la riserva "storia corta → usa il feed" è stata scartata dopo averla scritta: il dump
`facebook/output/probe-scarti.txt` mostra che per `P2301328293982742` il dialog contiene
`[S] Vendo garage Bologna` + `[C] Vendo posto auto … mq 18 … € 89.000 … Piazza San Francesco`. Il paragrafo
ricco è un **commento di un altro utente che pubblicizza un altro annuncio**. Ripescarlo dal `hint` (dove
Facebook mostra il commento più rilevante sotto la card) avrebbe riabilitato esattamente il difetto di Fix
E2: dati attribuiti al proprietario sbagliato. `data.extra` non entra **mai** nel corpo. Fall-open sui
campi mancanti, fall-closed sull'attribuzione.

**Verifica**: `node --check` OK; `facebook/probe/clean-cromo.mjs` **11/11 verdi**;
`facebook/probe/adapter-smoke.mjs` con due casi di regressione dedicati (`HINT_SPORCO`/`HINT_GARAGE`,
asserzione "il feed non contamina la card navigata" + "storia illeggibile su card navigata → scarto").
Il caso di regressione ha inoltre scoperchiato un secondo difetto, indipendentemente da Fix F: la storia
buona dice **"Vendo trilocale mq. 104"** e `MQ_RE` riconosce solo la forma "104 mq" → la superficie restava
`null` anche su testo pulito. Aggiunta `MQ_RE_ETICHETTA` (etichetta prima del numero, `mq 104`, `mq. 104`,
`Superficie mq: 120`), con lo stesso range 10–2000. Smoke 28/11: **2/2 casi Fix F verdi**
(`facebook/output/smoke-fixf2.txt`), `clean-cromo.mjs` 11/11.
Run 28/11 headed, 19.5 min, **25 card → 13 annunci, 12 scarti, geocoding 3/13, 0 BIG / 0 SMA, 0 blocchi**
(`annunci-2026-11-26-22-24.json`, `run-summary-2026-11-26-22-24.json`): **0/13** testi contengono ancora la
coda "Mi piace / Rispondi / Condividi" (baseline 21:50: presente) e `P10165303131334153` riporta soltanto
"Vendo trilocale mq. 104 a Buccinasco … Euro 455.000". Le richieste d'acquisto escono scartate
(`P29786046840981678`, `P994323553263570` → "post non immobiliare").

### 2026-11-28 — Facebook: run di conferma #5 e gate sulle offerte di terzi

Il run 28/11 22:45 (21.4 min) conferma Fix F sul dato reale: **29 card → 17 annunci, 12 scarti,
geocoding 4/17, 0 BIG / 0 SMA, 0 blocchi** (`annunci-2026-11-26-22-45.json`,
`run-summary-2026-11-26-22-45.json`). Bilancio offline: **0/17** testi contengono la coda commenti
(baseline 26/11 21:50: presente in 4 annunci) e `P10165303131334153` riporta `superficieMq = 104`,
quindi anche `MQ_RE_ETICHETTA` funziona. I numeri del paragrafo precedente (25 card → 13 annunci,
19.5 min) erano del run intermedio 22:24, non di questo.

Due difetti residui scoperchiati dall'ispezione, entrambi corretti lo stesso giorno.

**1) Falso positivo di offerta — `eOfferta` riscritta.** `P26399019719717474` ("CERCHIAMO CASA –
BOLOGNA E PROVINCIA … budget massimo 320.000 €") era entrato tra gli annunci con `prezzo = 320000`,
che nel post è il **budget**, non una richiesta. Root cause: la frase "*se conoscete qualcuno **che
vende***" conteneva un verbo di vendita, e `RE_OFFERTA` lo leggeva come offerta del poster annullando
il filtro domande.

**Decisione**: `RE_OFFERTA_DI_TERZI` neutralizza i verbi di vendita attribuiti a terzi
(`che/cui/qualcuno/chi/persone/agenzie/privati … vendono*) prima di ogni valutazione, e il verdetto si
basa sull'**apertura** (primi 200 caratteri, `LUNGHEZZA_APERTURA`): chi apre con una richiesta sta
cercando anche se poi cita vendite altrui, chi apre con "Vendo trilocale … cerco solo persone serie"
resta un annuncio perché il verbo del poster è nell'apertura. `RE_CONTRODOMANDA` mantiene priorità
assoluta.
Replay offline sui 17 annunci del run #5: respinge **solo** `P26399019719717474`, nessun danno
collaterale (le 3 offerte legittime restano).

**2) Cromo delle card-only.** Le 5 card listing senza `postHref` (Fix B: il `hint` del feed è l'unica
fonte) mostravano: chip autore in testa ("Elena Ferrante 9 ore fa …"), che finiva nel **titolo** perché
`titoloSrc = desc.split('\n')[0]`; il plurale "**9 ore** fa" (il pattern usava `orar\w*`, che non copre
`ore`); "Messaggio" incollato alla fine del titolo (`BORZONASCAMessaggiob`, `\b` non scatta a metà
parola); i token aleatori dell'alt-text delle foto ("4.com", "AS.com"); la coda "Vedi meno", assente da
`RE_INIZIO_COMMENTI`.

**Decisione**: nuova `tagliaChipApertura`, applicata al solo `card.hint` (mai alla storia del
permalink): stacca il prefisso fino al primo `·` **solo se** contiene una traccia temporale e **non**
dati d'annuncio (`€`, mq, locali, camere) — così un titolo legittimo tipo "Vendo appartamento 90 mq … ·
libero subito" non viene tagliato. Il chip può essere incollato al tempo (`Angela Todeschinicirca
un'ora fa`), quindi si scorre a caratteri, non a parole. In `CROMO_FB`: plurali dei tempi espliciti,
pattern `circa un'ora fa`, `\bMessaggi\w*` + lookbehind per la forma incollata, `[A-Za-z0-9]{1,8}\.com`.
In `RE_INIZIO_COMMENTI`: `Vedi meno` e `Scrivi un commento`. I chip Marketplace `+N € · Città`
restano per scelta: sono l'unico prezzo/luogo disponibile su quelle card, rimuoverli lascerebbe il
testo vuoto (il gate di rilevanza centrale li scarta comunque se fuori zona).

**Verifica**: `node --check` OK; `facebook/probe/clean-cromo.mjs` **14/14 verdi** (nuovi test 9b
"chip autore in testa e coda Marketplace" e 9c "domini di spurio dell'alt-text", più 7b sull'apertura e
un 4° caso nell'8); `adapter-smoke.mjs` invariato. Replay offline sui 5 testi card-only reali:
`L1770279457374314` 944→673 caratteri partendo da "Vendo a Porto Garibaldi", `L1457496425858603`
916→397 partendo da "Si affittano due stanze", `L1618322076171675` 1205→969 partendo da "NUOVA
COSTRUZIONE IN VENDITA".

**Aperto**: `eOfferta` e i pattern cromo di oggi non sono ancora passati da un run headed (#6).
Due card-only (`L1878792209963236`, `L1443849687371928`) restano sporche per natura: sono solo chip
Meta senza testo d'autore, e `extractPrezzo` prende il **max** dei candidati 15k–2M (per questo
`L1443849687371928` dà 47000 contro il "7000 €" del testo).

### 2026-11-28 — Facebook entra nel sito locale (build-site.mjs)

Il portale `facebook` passa da *differito* ad **attivo** in `build-site.mjs`: la voce `DEFERRED`
("Facebook Marketplace", motivazione scritta quando l'adapter non esisteva) è stata sostituita dalla
riga `{ dir: 'facebook', id: 'facebook', name: 'Facebook' }` in `ACTIVE`, quindi il generatore legge
l'ultimo `facebook/output/annunci-*.json` (`annunci-2026-11-26-22-45.json`) come tutti gli altri portali:
dedup cross-portale, riapplicazione dei profili BIG/SMA correnti, `analyzeFlip`, ledger e mappa.

Build risultata: **933 annunci → 372 unici** (561 duplicati, 124 multi-portale), **36 portali attivi**,
`facebook` = 17 annunci, tutti e 17 presenti anche in GLOBAL, **4 con coordinate** (gli unici geocodati
dal run #5), esiti BIG/SMA 0/0 come nel JSON. Nessun errore JS nel render della pagina.

**Ledger**: i 17 annunci Facebook sono entrati come `+17 nuovi` e il log riporta
`GUARD: copertura crollata, sparizioni NON marcate` — è la protezione già nota del ledger quando un
run copre una frazione piccola del mercato; non è un effetto di questa modifica.

**Servito**: `node chat-server.mjs` era già in ascolto su http://localhost:8787 (pid attivo dal 25/11)
e ricarica `data.js` dalla mtime a ogni richiesta, quindi la nuova build è visibile senza riavvio
(verificato: payload da 5.390.110 byte identico al file su disco, `"id":"facebook"` presente).


### 2026-12-08 — Sezione "Affitti → acquisto": opportunità datate/sotto mercato (regola utente 08/12)

Nuova sezione del sito, SEPARATA da "Lead privati" (decisione utente 08/12): individua gli affitti
il cui aspetto o prezzo suggerisce un proprietario potenzialmente disposto a vendere. Include
**privati E agenzie** (per le agenzie il contatto chiede di raggiungere il proprietario), nessuno
vincolo BIG/SMA. Contatto solo MANUALE dal portale d'origine (D4 invariata). Tutti i segnali sono
attivati insieme; la redditività informativa di ciascuno si valuterà dai dati raccolti.

**Segnali e score 0–100** (`core/affitto.mjs` + `core/affitto-config.mjs`, modulo puro stile flip):
- keyword "datato/da ristrutturare" nel testo (max 25 pt);
- canone €/m² sotto la mediana di zona/comune calcolata sugli affitti stessi (max 30 pt, sconto
  minimo 20%, pieno a 35%; ≥4 comparabili zona, ≥8 comune, altrimenti il segnale salta — fail-closed);
- STALE da ledger affitti (max 20 pt: ≥120 giorni online + ribassi canone osservati);
- vision foto (max 25 pt, solo `datato:true` con confidence ≥0.6);
- keyword "proprietario motivato" (max 10 pt).
Livelli: alto ≥50, medio ≥30, basso sotto. Ogni segnale espone l'evidenza nel dettaglio della scheda.

**Memoria dedicata** `ledger-affitti.json`: gli affitti restano fuori dal dedup (il canone non si
fonde con una vendita) ma entrano in un ledger separato come cluster singleton marcati `affitto:true`;
il guard anti-crollo di `core/ledger.mjs` non si applica ai run di soli affitti (un crollo di copertura
tra run di affitti è normale). Test in `test-ledger.mjs` (casi solo-affitti e mix).

**Vision foto via Ollama locale** (scelta utente 08/12: gratis, più lento; nessuna chiamata cloud):
- `core/ai.mjs`: nuovo `aiVisionJson` (download foto → base64 → messaggio multipart OpenAI-compatibile,
  cache per URL in `ai-cache.json` con `visionCacheKey`); `aiJson`/`aiChat`/`aiBatch` invariati;
- `ai-affitto-vision.mjs` (`npm run affitti:vision`): imbuto = affitto + foto + (keyword datato O
  canone €/m² <9), max 2 foto, registro `affitti-vision.json` solo con confidence ≥0.6 (D2);
  `--dry-run --id --provider --model --max`. Modelli suggeriti: `qwen2.5vl:7b`, `llava:7b`, `minicpm-v`
  (`VISION_MODELS` in ai-config). **Verifica live differita**: Ollama non era in esecuzione sulla
  macchina al momento dell'implementazione; test offline con fetch mockato (16 OK).
- `fotoLista` (max 3 URL, niente pagine extra) aggiunto a `core/schema.mjs` (fallback su `foto`) e
  popolato dagli adapter idealista, subito, wikicasa, attico e immobiliare.it. Gli altri portali
  usano il fallback sulla copertina finché non vengono estesi.

**Build e sito**: `build-site.mjs` calcola `opportunitaAffitti` (registro vision + ledger affitti),
`site-src/app.js` aggiunge la vista `affitto` (score, segnali con evidenza, chi pubblica, canone €/m²,
sconto zona) in GLOBAL e per portale, KPI in dashboard. Prima build: 17 affitti analizzati →
8 opportunità (2 medio). Test: `test-affitto.mjs` (12), `test-ai-vision.mjs` (16), `test-ledger.mjs`
(79), regressioni flip/qualita-dati/ai/dedup/health/json-store tutte verdi.
### 2026-12-08 ? D14: Aggregatori sempre in run + lock per-portale

Decisione utente (08/12, dopo run pulita 34 portali / 0 blocchi):

- **Aggregatori (trovit, mitula, flatsearch, trovacasa) SEMPRE inclusi in `npm run radar`**, mai in --exclude di default: nella run 08/12 hanno prodotto la quota maggiore di candidati (trovit 21 BIG, mitula 9, flatsearch 6 su 13 selezionati post-dedup). Il dedup D5 (fonte primaria vince) neutralizza i duplicati: il costo di tenerli ? solo tempo di run, il beneficio ? copertura + ridondanza quando un portale diretto ? in cooldown.
- **Lock per-portale** (`core/run-lock.mjs`, aggancio in `core/runner.mjs`): `<portale>/output/.run.lock` con pid+startedAt. Secondo scraper dello stesso portale ? **exit 4** (gi? in esecuzione), distinto da exit 3 (cooldown/blocco). Lock stale (pid morto) sovrascritto; release solo del proprietario, anche su exit. run-all mostra ? e non conta il portale come errore. Motivo: incidente 08/12, scraper manuale dell'utente + run globale scrivevano lo stesso `annunci-<stamp>.json` (profilo persistente condiviso). Test: `node test-run-lock.mjs` (7 casi).
- **latestJson per mtime** (run-all.mjs, build-site.mjs): l'ordine lessicografico dei nomi poteva far vincere un run parziale con stamp pi? recente nel nome ma concluso prima. Ora vince il file modificato pi? di recente.


### 2026-12-08 (sera) — Vision estesa a tutto il radar + processing notturno manuale (regola utente 08/12)

La vision locale (Ollama, `qwen3.5:4b` — capability vision verificata LIVE, ~60-100 s/chiamata su
Iris Xe, nessun monitor da staccare) non è più solo per gli affitti: estrae info da TUTTE le foto
e dai documenti PDF degli annunci. ~~Avvio manuale la sera~~ **Correzione 08/12 sera (utente):
"night" non c'entra** → rinominato `vision-run.mjs` / `npm run vision`, ed è la SECONDA FASE
del pipeline: `run-all.mjs` la avvia in coda dopo build+validazione del sito, solo se Ollama
risponde (skip silenzioso altrimenti); `--no-vision` la salta, `--vision-max-minutes N` ne
fissa il budget (default 480). Dopo la vision il sito viene rigenerato per propagare i campi.

**Pezzi nuovi**:
- `core/media.mjs` + `media-config.mjs`: archivio foto/PDF su disco `media/<portale>/<id>/` con
  manifest, cache permanente per URL (mai ri-download), pausa gentile e max 2 download paralleli.
  Pulizia protetta: media non referenziati da 3 run consecutivi + orfani su disco da 30 giorni.
- `core/media-normalize.mjs`: conversione AVIF→JPEG via `sharp` (i CDN come Subito servono AVIF,
  che Ollama non decodifica); cache `<file>.vision.jpg`.
- `core/pdf.mjs`: PDF→PNG via `pdf-to-img` (max 6 pagine, scala 1.6). Test live: brochure letta
  correttamente (prezzo/mq estratti, conf 0.95).
- `core/vision-tasks.mjs`: 6 task dichiarativi — **rendering** (CANCELLO: distingue foto autentiche
  da rendering/stock; se rendering=true conf≥0.7 stato/camere/dotazioni non si pagano né applicano),
  **stato** reale, **camere** da planimetria (fonte forte) o foto, **dotazioni** visibili,
  **qualita** corredo fotografico, **pdf-brochure** (dati strutturati dalle pagine PDF).
- `core/vision-apply.mjs`: applicazione fail-closed ai campi. Mai sovrascrittura del portale:
  stato vuoto + conf≥0.8 → riempito con fonteStato; divergenza → `statoVision.discrepanza`;
  camerePlanimetria solo da planimetria conf≥0.8; dotazioni solo su campi vuoti, discrepanze
  tracciate; prezzo brochure → `prezzoVision` (mai ad.prezzo).
- `vision-run.mjs` (`npm run vision`): tutti gli annunci (~995), priorità affitti → stati
  datati → economici → resto; budget `--max-minutes` (default 480) e `--max-ads`; salvataggio
  dopo ogni annuncio e dopo ogni chiamata (crash-safe, la cache non ripaga); opzioni `--id`,
  `--tasks`, `--only-download`, `--purge-dry-run`, `--model`. Registro `vision-registro.json`.
- `build-site.mjs` applica il registro PRIMA dei profili; il sito mostra chip con evidenza
  (RENDERING rosso, stato foto, camere foto, qualità, discrepanze, prezzo brochure).
- `core/affitto.mjs`: `statoVision` datato alimenta il segnale keyword delle opportunità affitto
  (vince il punteggio maggiore foto/testo, mai somma doppia).

**Fix raccolta foto Subito** (causa dei `foto:''` storici): il CDN è cambiato, `images[].urls.small`
non esiste più → ora `cdnBaseUrl + ?rule=large-fixed-card-2x-auto&format=jpg` (probe live 08/12,
`format=jpg` forza JPEG altrimenti il CDN negozia AVIF). Re-run: 56/60 annunci con foto,
15/17 affitti con foto. `fotoLista` alzata a max 5 URL in schema (la vision sceglie fino a 4 foto).

**Primo esito reale** (subito:668453390, lead privato BIG): rendering=false (foto autentiche),
stato=datato conf 0.85 ("tinteggiatura vecchia, arredi anni '70-'80"), terrazzo e doppi vetri
visibili → opportunità affitto salita da medio ad ALTO. Dipendenze nuove: `sharp`, `pdf-to-img`.
Test: vision-tasks 54, media 15, ai-vision 16, affitto 13, ledger 79, regressioni tutte verdi.


### 2026-12-08 (sera, 2) — Pilot decision-model Alibaba per il ranking annunci (regola utente)

Domanda utente: usare `decision-model-preview` (preview fino al 14/12) per decidere gli annunci
più promettenti. Risposta: SÌ come **ranking additivo complementare**, MAI come sostituto delle
regole deterministiche BIG/SMA/RENO (D2: il modello dà score con probabilità, non verdetti).

- **Trasporto**: `bl decision` (CLI Bailian). VERIFICATO LIVE: la chiave **Token Plan NON supporta
  decision** (warning PROFILE_API_KEY_FALLBACK); serve API key DashScope STANDARD nel profilo
  `default` (`bl auth login --api-key <key> --config default`). Profilo intl → HTTP 404 su entrambe
  le region: senza chiave standard il pilot non parte. Scelta utente: **prima un pilot 30 annunci**.
- **Formato API verificato**: `criteria` degli score è un ARRAY ordinato basso→alto (non oggetto);
  choice è oggetto opzione→descrizione; max 16 domande/richiesta, latenza ~lineare.
- `core/decision-config.mjs`: 3 domande (promettente score 3 livelli, trattabile noul,
  contatto_prioritario choice), minProbability 0.6, bonus additivi (alto +15, medio +7,
  trattabile +8, subito +5).
- `core/decision.mjs`: buildDecisionState (state compatto: dati + esiti radar + vision, descrizione
  ≤1200 char, NO url/contatti; affitti marcati col CANONE, mai EUR/mq di vendita), callDecision via
  bl con attribution `script`, normalizeAnswers (value+probability, tollera probabilities/output),
  applyDecisionRegistry (fail-closed: sotto soglia esclusa dal bonus, mai penalità né veto),
  selectPilotAds (priorità opportunità affitto → RENO → BIG/SMA, max 30).
- `decision-pilot.mjs` (`npm run decision`): legge ultimo run per portale + vision-registro +
  storico per-portale, ricalcola flip/opportunità senza toccare i ledger; `--dry-run` (state
  ispezionabile), `--id`, `--force`, `--max-ads`; registro `decision-registro.json` crash-safe,
  stop su auth mancante o 3 errori consecutivi.
- Build: `applyDecisionRegistry` dopo la vision; sito: chip `AI: alto +N` (verde/giallo) con
  probabilità nel tooltip. `decision-registro.json` in .gitignore.
- Test: test-decision.mjs 8/8 (trasporto mockato, nessuna chiamata live); regressioni verdi.
- **Stato**: codice pronto e dry-run verificato su annunci reali; il pilot LIVE aspetta la chiave
  standard dell'utente. Finestra preview: fino al 14/12/2026.

**CORREZIONE 08/12 ore 21:20 (screenshot utente)**: `decision-model` (Qwen Domain Model, badge New)
è INCLUSO nel Token Plan internazionale — nessuna chiave aggiuntiva, nessun costo extra. Il blocco
precedente riguardava `decision-model-preview` sull'endpoint workspace standard, NON il modello del
piano. Endpoint verificato live: `--config token-plan --base-url
https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1 --model decision-model`.
Formato risposta reale: score → {score 0..1, legend numerata, probabilities per indice} (valore =
livello argmax, nome prima dei ":" della legend); noul → {noul: p} con p = probabilità di TRUE;
choice → {choice, probabilities}. `normalizeAnswers` aggiornato + test col payload reale.
**PILOT ESEGUITO (30/30 annunci, 0 errori, ~1-2 s/annuncio, ~200-600 token input/chiamata)**:
5 alto, 12 medio, 6 basso, 7 sotto soglia 0.6 (registrati ma non applicati). Verdetti sensati:
affitti cari → basso/osservare; RENO economici → alto/subito. Chip `AI: alto +20` verificato nel
sito (attico:55336091, p 0.77). Config: `core/decision-config.mjs` punta al piano, profilo
`token-plan`. Test 9/9.


### 2026-12-08 (sera, 3) — Decision-model STRUTTURALE nel radar (regola utente)

Dopo il pilot 30/30 riuscito, l'utente chiede: "estendi" e "l'utilizzo del decision model deve
essere strutturale sul radar". Implementato:

- **Tutti gli annunci**: `selectPilotAds(ads, {all:true})` — pool completo con prezzo, ordine
  operativo preservato (affitti → RENO → BIG/SMA → resto). Niente più limite 30.
- **Cache per STATE-HASH** (`decisionStateKey`): hash di state+domande+modello salvato nel
  registro. Il run quotidiano rianalizza SOLO gli annunci nuovi o con dati cambiati (prezzo,
  stato, vision, ribassi entrano nello state) → costo marginale quasi zero a regime.
- **Fase fissa in run-all.mjs**: raccolta → build+validate → GPU vision → **decision-model**
  → build+validate finale. `--no-decision` la salta, `--decision-max-minutes N` (default 60)
  il budget. Se bl/auth non disponibili: skip con log, il radar non dipende dal decision.
- `decision-pilot.mjs`: budget tempo (--max-minutes), exit 1 solo se 0 ok con errori;
  --pilot rimosso (il comportamento pilot non serve più), --force per rianalizzare tutto.
- Test: test-decision.mjs 10/10 (stateKey stabile/cambia, selectPilotAds all=true).
- Prima run strutturale completa lanciata (995 annunci, ~1-2 s/annuncio).

### 2026-12-08 (sera, 4) — Vision CLOUD di default (modelli Visual Understanding del piano)

Domanda utente: perché Ollama locale e non qwen4-max / glm-5.4 / deepseek-v4.1-flash-1017
del Token Plan (tutti "Visual Understanding")? Risposta: SI PUÒ, ed è meglio. Il suggerimento
locale era nato quando l'unica via cloud sembrava a consumo; i modelli del piano hanno la
vision inclusa. Test live sulla STESSA foto (subito:668453390, task stato):
- deepseek-v4.1-flash-1017: 2.6 s, datato conf 0.72 (~450 in + 185 out, 50% off nights)
- qwen4-max: 4.0 s, datato conf 0.60 (~450 in + 243 out)
- glm-5.4: 9.8 s, datato conf 0.75 (~560 in + 250 out)
- qwen3.5:4b locale: ~64-98 s, datato conf 0.85 (costo zero, offline)
Fix necessario: `aiVisionJson` usava max_tokens 220 → i modelli cloud THINKING esaurivano
il budget nel reasoning e restituivano content vuoto/troncato. Ora 2048 per il cloud
(220 resta per ollama con reasoning_effort none). `VISION_CLOUD_MODELS` in ai-config.
`vision-run.mjs`: DEFAULT `--provider token-plan`; `--provider ollama` per il locale
gratuito/offline. run-all: `--vision-provider ollama` opzionale, budget cloud default
120 min (locale 480). Cache per provider+modello: gli esiti locali già pagati restano
validi, il cloud rianalizza dove serve.

**REGOLA UTENTE 08/12 ore 22: "il visual più ACCURATO, non il più veloce od economico".**
Benchmark su 3 annunci reali × 4 task × 3 modelli cloud (36 chiamate, esiti in
files/bench-vision-results.json della sessione):
- **qwen4-max → DEFAULT**: evidenze più specifiche (graniglia, elettrodomestici a incasso,
  distorsione grandangolare reale), confidence meglio calibrata, ~2-10 s/chiamata.
- deepseek-v4.1-flash-1017: veloce ma meno preciso (terrazzo scambiato per balcone nel lead
  BIG subito:668453390 — errore che conta proprio dove contattiamo i privati).
- glm-5.4: buona qualità ma 2× HTTP 400 su 12 chiamate e 12-35 s: meno affidabile.
Difetto trovato in qwen4-max: camere=0 da foto parziali (una camera non fotografata ≠ assente)
→ prompt del task camere irrigidito: conteggio PARZIALE va dichiarato, conf ≤0.6, camere=0
solo da planimetria completa. Ritest: entrambi i modelli ora rispondono null/parziale correttamente.
La corsa decision strutturale intanto COMPLETATA: 973/973 annunci, 0 errori (~17 min):
80 alto, 374 medio, 101 basso, 418 sotto soglia; 77 "caldi" (alto + contatto subito, p≥0.6).

### 2026-12-08 (sera, 5) — Falsi positivi BIG/SMA segnalati dall'utente: regole sul testo completo + dedup foto

Casi reali segnalati (23:43) e fix strutturali:
- **millecase ceb3bcda** (pentalocale 145 mq Via Sant'Isaia): API price=500, testo
  "Richiesta € 500.000,00". Nuovo `core/text-rules.mjs` `correggiPrezzoDaTesto`:
  il prezzo dichiarato nel testo vince sul campo API con divario >15% e >5k €
  (mai su affitti; canoni "al mese" e €/mq esclusi; prezzo assente recuperato).
  Applicato in build-site E runner (save/reapply): nessun re-scrape necessario.
  Chip UI "prezzo dal testo ⚠" con evidenza.
  **[SUPERATA IN PARTE da D21, 10/12]**: la clausola generica "il testo vince"
  vale solo verso l'ALTO o su card implausibile (<10k); un ribasso forte con
  card plausibile tiene la scheda e marca `prezzoDiscordante`. Procedura
  vigente nella sezione D21.
- **trovit 6790002796206492034** (quota 1/6 con diritto di abitazione vitalizio):
  `detectQuotaParziale` (quote N/M, % della proprietà, usufrutto/abitazione
  vitalizio) → escluso BIG/SMA. Il decision-model l'aveva già smascherato (basso
  0.82) ma il ranking non è un veto (D2): ora è regola deterministica.
- **Doppioni cross-portale non fusi** (3 coppie trovit/idealista/immobiliare,
  foto identiche o specchiate, mq ritoccati 75↔82): nuovo `core/photo-hash.mjs`
  (sha1 byte + dHash 8x8 con hash specchiato, cache photo-hash.json) + terzo
  blocking per foto in `deduplicate(ads, {photoIndex})`; stesso sha/dHash≤6
  = match definitivo (stesso comune richiesto). Anche shingles di testo:
  descrizione copiata ≥0.85 + prezzo identico = match senza foto. Vale anche
  tra annunci dello STESSO portale (trovit pubblica UUID diversi).
- **idealista 37331520** (75k/55mq "da personalizzare"): nuova marca
  `sottoPrezzoSospetto` (<1400 €/mq) → chip giallo "verificare abitabilità" +
  domanda decision `abitabilita_rischio` (score basso/medio/alto, MAI veto,
  flag `abitabilitaRischioAI` in UI). Il caso era già coperto da
  detectIpoteticoResidenziale (due ambienti/due bagni).
- **trovit 6300000794910688273** ("Appartamento ad uso magazzino"): regola
  "ad uso magazzino/deposito/…" come soggetto in detectNonResidential.
  BUG STORICO trovato: la regex `semi[-\s]?interrato` NON matchava
  "seminterrato" (la i è condivisa: sem+interrato, non semi+interrato) →
  detectSeminterratoDaTesto non ha mai funzionato sulla forma base. Fix
  `sem(?:i[-\s]?)?interrat[oa]` + split frasi anche su " Rif".
- **trovit 1380001796120560836** (Castel San Pietro, fuori area): alias comuni
  ("castel san pietro" → Castel San Pietro Terme) in `comuneFuoriDaTesto`,
  preposizione di luogo richiesta, frasi agenzia escluse.
- **idealista 7253338** (sottotetto Cat. C2): la vecchia catRe ECCEPIVA C2-C11
  (errato: C/2 magazzino e C/3 laboratorio SONO non residenziali). Ora tutte
  le B/C/D/E matchano; "sottotetto/attico" è soggetto, non vano accessorio;
  preamble "NO AGENZIE - NO EMAIL" rimosso prima dello split; "Cat." protetto
  (il punto spezzava la frase e la categoria spariva).
- **NUOVA REGOLA UTENTE: abitabilità GIÀ in possesso.** `detectAbitabilitaNegata`:
  abitabilità/agibilità negata, assente o "da ottenere" → escluso. Il silenzio
  NON esclude (D2: quasi nessun annuncio la dichiara; il non-residenziale lo
  catturano le altre regole). Requisito §2 aggiornato.
- **Testo completo**: trovit ora apre il DETTAGLIO (una navigazione/annuncio,
  D4 invariato) per testo integrale + foto (prima: card troncata "…", 0 foto).
  idealista: filtro logo/placeholder SVG sui selettori img (108 annunci avevano
  foto=logo → vision HTTP 400); anche mediaLista di vision-tasks filtra gli
  URL SVG/icone nel fallback.
- Test: `test-text-rules.mjs` 27/27; regressioni qualita-dati 145, dedup-origine,
  affitto 13, superficie, flip-pool 7, ledger 79, vision-tasks 54, ai-vision 16,
  media 15, decision 10 — tutte verdi.
- Probe thribee trovit: CAPTCHA su profilo Playwright (D4: STOP, nessun
  aggiramento). L'adapter fail-safe usa la card se il dettaglio è bloccato;
  BlockedError ferma il run con cooldown 24h.

**Dedup, seguito (stessa notte)**: la prima rebuild ha rivelato megacluster
PREESISTENTI (169 e 80 annunci fusi): l'union-find concatenava match deboli
"prezzo uguale + mq ±5%" tra bilocali diversi a 155k. Fix in core/dedup.mjs:
- veto INDIRIZZO: due indirizzi veri diversi = case diverse (via senza civico
  tollerata; città/brand in coda rimossi: "…, Bologna (BO)", "| wikicasa.it");
- veto ZONA: microzone diverse senza indirizzo uguale = case diverse (card
  mitula "Borgo Panigale" vs "Santa Viola" stesso prezzo/mq);
- gate prezzo senza indirizzo ristretto a mq ±3 (era ±5%);
- match debole senza conferma forte (indirizzo/agenzia vera/titolo/testo)
  cappato a 0.7 < soglia; "Attico.it"/"IMMOBILIARE.IT" sono nomi-portale,
  non agenzie; stopwords di zona nei titoli ("borgo panigale" non è conferma);
- boilerplate rimosso dagli shingles ("ItalianoEnglishDeutsch", "Mostra
  tutto", "Visualizza foto Molto richiesta … 1 Locale 1 Bagno … in Casa.it");
- containment testo: card <70-90 shingles o <24% del testo lungo non provano
  una copia; match da testo richiede prezzo identico + mq ±3 o agenzia vera;
- sha1 foto calcolato SOLO su immagini vere (108 idealista avevano il logo
  SVG come foto → stesso sha → megacluster); cache photo-hash.json ripulita.
Risultato: 1032 annunci → 584 unici (prima della notte: 243 con megacluster
da 667 fonti; baseline storica ~289 cluster con 38 megacluster da >5).
I 2 cluster rimasti >10 sono LEGITTIMI: la stessa ASTA di Via del Rosaspina 6
ripubblicata da 13 intermediari e Via Ragazzi del '99 da 11.
Le 3 coppie segnalate dall'utente ora sono FUSE (verify su site/data.js).

### 2026-12-09 (notte) — Catena notturna: redetail + parallelismo decision/vision
- Nuovo flag runner `--redetail --resume <json>`: riapre SOLO i dettagli degli
  annunci già raccolti (niente listing, D4 più leggero), aggiorna testo/foto
  dopo un fix adapter, preserva geocode/POI/origini/date. `--max-ads N` limita.
  Inoltrato da run-all (`PASSTHROUGH`). Motivazione: `--resume` da solo salta
  i doneIds → i ~300 annunci trovit/idealista non si sarebbero mai aggiornati.
- decision-pilot: pool `--concurrency N` (default 4) sulle chiamate bl decision
  (ognuna è un processo con request-file proprio); registro con mutex a catena
  di promesse (stesso pattern di vision-run). 929 annunci ~17 min → ~5 min.
- vision-run: `--refresh [portali]` ignora gli esiti in registro (gate `done()`
  altrimenti salta gli annunci già "completi" con foto vecchie/logo); la cache
  per URL+task+modello resta → nessuna foto già vista si ripaga. latestJson
  allineato a mtime (non nome file), come run-all e decision-pilot.
- La catena notturna lancia: redetail trovit+idealista (2 headed paralleli) →
  decision (4 worker) → vision (6 worker, --refresh trovit,idealista) → build
  + validate. Un blocco anti-bot (exit 3) non ferma le fasi successive.

**Seguito megacluster (stessa notte, post-catena)**: la rebuild ha mostrato un
megacluster da 229 fonti (immobiliare:133899955 come calamita). Cause e fix:
- trovit: il querySelectorAll('img') generico raccoglieva le foto degli annunci
  CORRELATI nella pagina detail (4/5 foto per annuncio erano di altri immobili;
  la chiave base64 contiene un id IMMAGINE, non l'id annuncio). Fix:
  `trovitOwnPhotos()` in core/media-normalize.mjs (prima foto DOM = header
  scheda, successive solo con lo stesso idIMG, suffissi i2/i3/i4); adapter con
  `inCorrelati()` che esclude contenitori similar/related/suggest.
- idealista: avatar agenzia `st3.idealista.it/profilephotos/...` identico su
  108 annunci + foto `/blur/` dei correlati. UNUSABLE_URL ora include
  profilephotos|/blur/ (media-normalize, photo-hash, vision-tasks); isFotoVera
  dell'adapter allineato.
- photo-hash: gli URL considerati sono SOLO quelli referenziati oggi; se la
  firma cambia, la cache per quell'annuncio viene cancellata SUBITO (altrimenti
  un annuncio oggi senza foto ereditava l'identita' vecchia dell'avatar).
- dedup samePhoto: dHash<=6 su foto quasi-uniformi (pareti bianche/corridoi)
  collideva tra case diverse; ora vince solo senza conflitto fisico
  (mq>3 di scarto OR prezzo>5% OR zone diverse).
- immobiliare.it (standalone, senza adapter.mjs) era ESCLUSO dai filtri DIRS
  di vision-run e decision-pilot: 37 annunci mai analizzati da AI. Ora incluso
  per nome in entrambi.
- checkBlocked (core/human.mjs) non riconosceva il challenge "This is an
  automatic anti-bot check... unusual activity": un redetail --force ha
  avvelenato 57+52 annunci trovit col testo del challenge. Regex ampliata;
  annunci ripristinati dai JSON precedenti; cooldown trovit 24h registrato
  (D4, fino a 2026-12-10T01:38Z). Il runner ora rifiuta dettagli "peggiorati"
  (descrizione <60% del precedente o foto perse) e preserva prezzo/mq/locali/
  zona quando il fresh e' vuoto; il re-dettaglio passa i fatti noti nella card.
- prezzo trovit dal dettaglio: head/h2/bodyTxt + fallback monolocale..
  quadrilocale (la card ricostruita non conteneva il prezzo).

**Contaminazione da correlati nel redetail (09/12, chiusura)**: il pass-2 con
--force aveva incorporato in 69 annunci trovit la CARD di un correlato (titolo
"170.000 € Attico ad Assisi…", prezzo/mq/comune dell'altro immobile). Fix:
- adapter trovit: paras/head escludono i contenitori correlati E i paragrafi
  che iniziano con un prezzo; nuovo campo h1 (scheda vera) con priorità su
  card/head/body per prezzo e fatti.
- runner redetail: un annuncio col titolo che inizia con un prezzo è
  "contaminato" e si riapre sempre (anche se fresco con prezzo).
- dati: 69 ripristinati dalle versioni valide degli annunci-*.json storici
  (preservando geocode/POI/origini); backfill dei fatti persi nel redetail
  (prezzo/mq/locali/zona) dalle listing precedenti → 0 annunci senza prezzo.
- dedup: nuova via "copia lunga con prezzo ignoto" (containment ≥0.9 con corto
  ≥150 shingles e ≥35% del lungo, OR Jaccard ≥0.5, veto zona): fonde il
  doppione senza prezzo con l'originale (trovit 6860 ↔ immobiliare 132292386).
  Test in test-dedup-origine.mjs (3 casi nuovi).
Risultato finale: 1032 → 582 unici, 164 multi-portale, 19 BIG / 6 SMA,
0 senza prezzo. Tutte e 3 le coppie segnalate FUSE; i cluster >10 residui
sono le 2 aste legittime (Rosaspina 21 fonti, Ragazzi del '99 11).


### 2026-12-09 — Contatto telefonico SEMPRE evidente nel dettaglio (regola utente 09/12)

Requisito utente: "in ogni dettaglio annuncio deve essere sempre ben chiaro il numero
telefonico del privato o agenzia da contattare" — la velocità del cogliere l'occasione
è essenziale.

- **Nuovo campo schema `telefono`** (core/schema.mjs): numero pubblicato nell'annuncio
  (privato o agenzia), `''` se non pubblicato. Mai inventato.
- **core/phone.mjs** (modulo puro): `telefoniNelTesto` (numeri italiani dal testo, scarta
  CAP/prezzi/date), `telefonoDaJsonLd` (telephone su RealEstateAgent/Organization/
  LocalBusiness/seller, anche in @graph), `telefonoDaHrefTel`, `fillTelefono`
  (precedenza: adapter > JSON-LD > href tel: > testo), `pagePhoneData` (UNA evaluate
  sulla pagina già aperta: ld+json + a[href^="tel:"]).
- **Runner**: fallback centralizzato dopo fillDates, sia nel run normale sia nel
  redetail (campo preservato se il fresh è vuoto). Nessuna navigazione extra,
  NESSUN click su "mostra numero" (D4 fail-closed: solo dati già nel DOM/JSON).
- **Adapter**: dove il portale espone il numero in campo strutturato (JSON-LD
  telephone, API, box contatti DOM) lo valorizzano direttamente; la fonte adapter
  vince sempre sul fallback.
- **build-site**: backfill sui dati cached dal testo (titolo+descrizione), senza
  re-scrape; il telefono viaggia anche nelle `fonti` dei cluster dedup e il winner
  eredita il numero da una fonte del cluster se il proprio è vuoto.
- **Sito**: nel dettaglio (riga espansa e pannello mappa, stesso detailBody) blocco
  contatto in testa: "📞 Chiama Privato/Agenzia X" con numero grande e link `tel:`
  cliccabile (chiama dal telefono). Se il numero non è pubblicato: avviso esplicito
  "numero non pubblicato" + link all'annuncio sul portale (fail-closed, mai numeri
  inventati). Stile coi token CSS dei temi.

### 2026-12-09 — Link Mitula stantii ≠ annunci morti; 'morto' NON esclude (regola utente 09/12)

Caso utente: due "Selezionato" Mitula (Santa Viola 188 m² 140k; Cirenaica 130 m² 120k)
al click davano "non è più disponibile". Ricognizione browser reale: gli annunci sono
VIVI sulle origini — sono i TRACKER salvati a essere scaduti.

- **Quirk Mitula**: gli URL `adclickdetail?…t_pvid=<vecchio>` sono firmati e scadono →
  404 anche per annunci vivi. Il link vero è il base64 in `data-clickdestination`
  (clk.thribee.com, timestamp+sign). `decodeClick` ora conserva il tracker;
  `mitula/refresh-links.mjs --resume <json>` rinfresca gli URL dal listing /find.
- **Verifica a due hop**: tracker → scheda interna `adclickdetail?type=traffic` →
  link "Contact from <origine>" → annuncio originale. Il contact può rimbalzare su
  `pisos.mitula.com/botalert`: whitelist domini origine, mai 'vivo' su rimbalzi mitula;
  fallback diretto su `ad.urlOrigine` già nota.
- **`parseFonteCard`** (mitula/adapter.mjs): code card lunghe ("in Wikicasa - Bologna -
  Santa Viola - Tempocasa") → fonte+agenzia; prima 45/200 annunci restavano MAI verificati.
  Gate verifica esteso agli aggregatori puri (`DIRECT_LINK_AGGREGATORS` mitula/trovit).
- **Regola utente**: esito 'morto' NON esclude da BIG/SMA — badge "⚠ link" + avviso nel
  dettaglio, l'utente telefona comunque (annunci disattivati/riattivati). Ricontrollo
  morti ogni 3 giorni (`DEAD_RECHECK_DAYS`), cache invalidata se la URL cambia.
- **Backfill descrizione dall'origine** (card <300 char): ha rivelato i difetti nascosti
  dei due casi — MG150 = seminterrato accatastato C2 (Wikicasa 29606092, Tempocasa
  Santa Viola) → Escluso; Cirenaica = immobile a Castel Bolognese, non Bologna
  (Pcase sc9674411, Immobiliare Solare) → Escluso per comune contraddetto.
  `ad.urlOrigine` = link diretto all'inserzionista nel sito.

### 2026-12-09 — Seminterrato "in vendita" col soggetto prima: buco del detector + pool RENO

Dall'analisi dei conflitti decision-model (17 annunci "promettente alto" + rischio
abitabilità): il gemello flatsearch di MG150 (09c348d8, "Ampio seminterrato in
vendita a Santa Viola", 188 m² a 798 €/m², campo piano vuoto) sfuggiva al detector.

- **Buco in `detectSeminterratoDaTesto`**: la regex copriva "vendita (di) ampio
  seminterrato" ma NON l'ordine inverso "seminterrato in vendita" (soggetto prima).
  Aggiunta la variante `\b(seminterrato|magazzino/deposito seminterrato) in vendita\b`.
- **Pool FLIP RENO allineato ai profili**: `core/flip.mjs` e `immobiliare.it/flip.mjs`
  controllavano il seminterrato solo dal campo piano strutturato; ora usano anche
  `detectSeminterratoDaTesto` come "no" duro (stesso contratto di applyProfiles).
  Senza, il falso affare a 798 €/m² restava candidabile RENO anche da escluso BIG.
- Il decision-model NON è stato toccato (resta additivo, mai veto): il fix è tutto
  deterministico. Test: test-flip-pool 9/9 (2 nuovi casi), test-text-rules 37/37,
  test-qualita-dati 145/145, test-ledger 79/79.

### 2026-12-09 (pomeriggio) — Batch fix dall'analisi esterna dei 22 BIG / 8 SMA

L'analisi ChatGPT dei radar del 9/12 ha segnalato falsi positivi reali. Verificati
uno per uno sui dati: cause deterministiche, nessuna colpa del decision-model
(mai toccato, resta additivo). Fix applicati:

- **`detectImmobileLocato`** (core/filters.mjs, nuovo): "appartamento/immobile
  locato", "attualmente locato/affittato", "contratto in essere", "con finita
  locazione", "locato fino al…", "vendita a reddito", "conduttore presente".
  `detectAffitto` aveva un guard che ritornava '' su "a reddito" (vendita con
  inquilino ≠ annuncio affitto) → i locati passavano BIG/SMA. Casi: Canonici
  (3 gemelli), Pozzo (locato fino 2030, 3 gemelli), San Savino (fino 10/2026).
  Wired in applyFilters (skip con ignoreAffitto: i lead privati si giudicano
  sull'idoneità fisica) + "no" duro nei pool RENO (core/flip.mjs e
  immobiliare.it/flip.mjs).
- **Prezzo accessorio** (core/text-rules.mjs): NUM_PREZZO tollera migliaia con
  virgola stile inglese + decimali con spazio ("euro 160,000, 00", Pietra: il
  prezzo vero era 160k, 30k era l'autorimessa). Scarto prezzi con legatura
  accessorio ("per l'autorimessa" dopo; "box… al prezzo di" prima) SENZA
  squalificare l'elenco pertinenze ("cantina e autorimessa… richiesta 160.000").
- **Prezzo card = spesa nel testo** (`marcaPrezzoSpesaDaTesto` + SPESA_RE):
  Saragozza EK-132368828 a 20.000 € era la quota "circa 20.000 € a testa" del
  rifacimento solaio. Frase di spesa (lookaround: i punti nei numeri non sono
  confini di frase) → prezzo azzerato + `prezzoSpesaDaTesto` → escluso
  fail-closed da detectTrattativaRiservata con motivazione esplicita.
- **Ipotetico residenziale, testo marketing** (detectIpoteticoResidenziale):
  subordRe esteso a "nel rispetto della fattibilità tecnica e urbanistica",
  "venduto nello stato di fatto", "eventuale realizzazione della soluzione
  ipotizzata" (Milliario 75k: rendering IA, bilocale solo ipotizzato).
- **Backfill origini, cause root dei falsi mitula**: card boilerplate ~110-170
  char senza testo inserzionista. (a) extractOriginDescription: euristica
  Wikicasa senza "Rif:" (toolbar "Salva" → "Leggi tutto"/"Informazioni
  principali", paragrafi ≥60 char) e casa.it (selettore lingua multilingua dopo
  "Descrizione", delimitatori estesi "Leggi tutto" lowercase) — tarate col
  browser reale (Flusso 1, ~13 pagine, D4). (b) gate `descrizioneDaOrigine` in
  needsDescBackfill: un backfill riuscito non si riapre a ogni run. (c) redetail
  (core/runner.mjs): preserva urlOrigine e non risovrascrive il testo
  backfillato con la card corta. (d) DEAD_RE: "questo annuncio non sembra
  esserci più" (404 soft casa.it).
- **Dedup per urlOrigine** (core/dedup.mjs, originKeyFromUrl): due card mitula
  che puntano allo STESSO annuncio d'origine (casa.it idl/numerico, wikicasa,
  idealista, immobiliare, subito, trovacasa) ora collassano anche senza
  idsOrigine. Le 7 righe dell'asta Rosaspina → un cluster.
- **Backfill live mirato** (browser reale, Flusso 1): 13 origini aperte, tutte
  le card sospette risolte — Cento 30975552 (comune reale Cento → escluso),
  nuda Algardi + nuda John Cage (usufruttuaria 62) → esclusi, San Savino e
  Milliario gemelli → esclusi, 8 card asta Rosaspina → testo d'origine +
  esclusi. Risultato sito: **22 BIG → 11, 8 SMA → 1** (Roveri 125k 1 locale,
  card senza testo verificabile, resta da approfondire a freddo).
- Test: text-rules 49/49 (+12: accessorio, locato, prezzo-spesa),
  dedup-origine +4 (urlOrigine), qualita-dati 146 (fixture Canonici neutralizzata
  per i test link-morto + nuovo test locato), flip-pool 9/9, affitto 13/13,
  decision 10/10, ledger 79/79.
- Budget SMA: l'analisi esterna citava 80-110k, ma la specifica vigente
  (requisiti-immobilare.md) è ≤130k: NON cambiato.

### 2026-12-09 (sera) — Run completa + fix regressioni del backfill origini

Run completa `run-all` (33 portali, ~65 min): tutti OK tranne **immobiliare.it
bloccato 403** dopo 22 annunci (exit 3, cooldown 24h) e **trovit saltato** per
cooldown preesistente. La run fresca ha però RIPORTATO il sito a 21 BIG / 6 SMA
(vs 11/1 post-fix): tre regressioni deterministiche, tutte nel plumbing del
backfill, decision-model sempre intatto.

- **Run fresca senza `--resume` perde il testo d'origine** (core/runner.mjs):
  carry-over automatico dal precedente `annunci-*.json` (per mtime): se la nuova
  card è più corta, ripristina `descrizione`+`urlOrigine`+`verificaOrigine`
  backfillati (mai riaprire pagine, gate `descrizioneDaOrigine`). Rete finale
  dopo verifyOrigins per gli annunci non ri-dettagliati.
- **Gate `nota ~ /origine/` troppo stretto** (core/verify-source.mjs): i 'vivo'
  del tracker thribee che redirigono DIRETTAMENTE all'inserzionista non hanno
  nota → nessun backfill. Ora il gate è: card <300 char + pagina sull'origine +
  mai già backfillato.
- **Falsi 'morto' dal tracker flatsearch** (core/verify-source.mjs, probe): la
  variante `/track/web-app` risponde 404 con la pagina API Django anche per
  annunci VIVI → 23 'morto' fasulli nel run. Ora un 404 sul dominio del TRACKER
  (flatsearch/thribee) è 'sconosciuto', mai 'morto'. Dati e cache sanati.
- **Fallback URL origine diretta anche nel ramo idsOrigine**: tracker tecnico
  in 404/bloccato + `ad.urlOrigine` nota → si apre l'originale direttamente
  (prima esisteva solo nel ramo link-diretto).
- **idsOrigine da urlOrigine** (verify-source + script sui dati): mitula senza
  idsOrigine non fondeva coi gemelli immobiliare.it NON raccolti (cooldown) →
  duplicati e falsi positivi serviti due volte. Ora l'id si deriva dalla URL
  d'origine verificata (originKeyFromUrl esportata da dedup.mjs).
- **Backfill browser reale (Flusso 1, ~27 pagine, D4)**: Playwright headless
  prendeva 'sconosciuto' su immobiliare.it (pagina vuota per-cliente, come
  wikicasa 19/11) → ricognizione sul browser reale di tutte le 27 origini dei
  selezionati mitula. Esiti: magazzino C2 Massarenti 60k, forno (cessione
  attività) Saffi 59k, C/2 non convertibile Altaseta 130k, nuda proprietà ×8
  (Algardi, Gabella, Industria ×2, Napoli, Agucchi, John Cage, Pietramellara),
  locati ×2 (San Savino 10/2026, Pozzo 2030), seminterrati ×3 (MG150 C2,
  Carrati A/3, Massarenti C3), magazzino Saffi 107k, ufficio in cambio d'uso
  San Donato, Milliario (rendering IA), Saragozza solaio 20k a testa.
  Roveri 125k 1 locale: scheda mitula nuda "non è più disponibile" sul browser
  reale → morto (badge ⚠, regola utente: non esclude). Pian di Macina 130k:
  pagina vuota anche sul browser reale → sconosciuto, resta in valutazione.
- Risultato sito finale: **9 BIG / 1 SMA** (Roveri 125k, badge link morto).
 Suite tutte verdi (text-rules 49, qualita-dati 146, dedup, flip-pool 9,
  affitto 13, decision 10, ledger 79, superficie, mitula-fonte).

### 2026-12-09 (notte) — Dedup Lifull trovit↔mitula: il caso "Roveri = Castel San Pietro"

L'ultimo SMA (mitula "Róveri" 125k, 1 locale) era in realtà un annuncio di
**Castel San Pietro Terme**: il gemello trovit aveva il testo completo
("Proponiamo in vendita a Castel San Pietro…") ed era GIÀ escluso da
`comuneFuoriDaTesto`. Il problema non era nei filtri ma nel **dedup**: i due
non si fondevano, quindi il sito serviva la card mitula cieca al posto del
trovit informato.

- **Chiave foto = id del DB Lifull** (core/media-normalize.mjs,
  `lifullImgId` esportata): trovit e mitula sono lo stesso DB del gruppo
  Lifull. La chiave foto trovit (`images.trovit.com/v1/<base64>`, campo
  `key`) termina con `_<idIMG>.jpg`: quando idIMG ≠ id annuncio, quello è
  l'id DB canonico = suffisso numerico dell'id mitula gemello. 296 foto
  trovit con idIMG ≠ id nel solo output dell'ultima run.
- **`sameLifullId(a,b)`** (core/dedup.mjs): match definitivo (come
  `sameOriginId`) tra trovit e mitula quando i suffissi numerici degli id
  coincidono OPPURE la foto di uno porta l'id DB dell'altro. Scavalca il
  veto "zone diverse" (Róveri vs San Donato: la zona mitula era errata) ed
  è wired in similarity, blocking (`lifull:<id>`) e ciclo union.
- **pickWinner informato**: una card boilerplate (<300 char, senza
  `descrizioneDaOrigine`) non vince MAI contro un gemello informato del
  cluster, a prescindere dalla priorità fonte. Prima vinceva mitula
  (priorità più alta) e il testo che provava Castel San Pietro spariva.
- Test: dedup-origine +7 casi (match foto, fusione nonostante zone diverse,
  winner informato, nessun falso positivo senza foto/id, stesso suffisso,
  priorità fonte invariata nei cluster normali). Suite tutte verdi
  (qualita-dati 146, ledger 79, text-rules 49, media 15, flip-pool 9,
  affitto 13, decision 10, health 13, run-lock 7, superficie, mitula-fonte).
- JSON trovit ri-filtrato (`--reapply-filters`): l'esitoSma "Selezionato"
  salvato sul CSP era stantio (regola comune-fuori già attiva, esito BIG
  Escluso corretto); ora 14 BIG / 0 SMA locali, coerente col sito.
- Effetto del gate informato su altri cluster: via Da Faenza 160k, il
  winner passa da casadaprivato (card ~250 char) a caasa (testo completo
  607 char) — stessa fusione di prima, ma ora vince la fonte col testo.
- Risultato sito: **477 → 403 unici** (668 duplicati, 166 multi-portale),
  **9 BIG / 0 SMA**. Decision-model sempre intatto.


### 2026-12-09 (notte, 2) — Code review globale: contatti, agenzie, descrizioni

Rilettura dell'intero working tree (56 file modificati + 6 non tracciati) su
richiesta del PO. I sospetti emersi dalla lettura sono stati verificati sui
dati reali prima di ogni correzione: solo i difetti accertati sono stati
corretti.

- **Centralino caasa spacciato per telefono dell'agenzia** (130 annunci su
  144, lo stesso numero sotto 19 agenzie diverse). Causa: l'adapter caasa
  costruisce la scheda dalla card senza navigare, quindi `page` resta sul
  listing e il runner legge i contatti del PORTALE invece di quelli
  dell'annuncio. Fix: flag `noPageContacts: true` nell'adapter + guard
  `canReadPageContacts(adapter, ad, { isAuction })` in core/phone.mjs,
  usata nei due punti del runner. Dati: telefono azzerato sui 130.
- **Nome agenzia errato su attico.it** ("Attico.it" / "Scheda agenzia"):
  il portale espone un link "Scheda agenzia" con il nome vero nel `<p>`
  adiacente. Fix: nome dal paragrafo adiacente ai link `/agenzie/`
  (selettore verificato su 3 schede reali); fallback `'Attico.it'` rimosso.
  Il telefono di attico.it e' invece legittimo (verificato sul box "Chiama
  ora" dell'agenzia in una scheda reale): non toccato.
- **Prefisso lingua nelle descrizioni attico.it** ("ItalianoEnglish"): rimosso
  nell'adapter e nei dati.
- **Boilerplate caasa nelle descrizioni** ("LEGGI ANCORA… Leggi l'Opinione di
  Caasa…", 144 annunci su 144): tagliato nell'adapter e nei dati.
- **Nome agenzia inventato su bakeca** ("Agenzia (Bakeca)"): il portale espone
  solo il tipo inserzionista, gia' in `privato`. Fix: `agenzia: ''`; 440 nomi
  rimossi dai dati.
- **Effetto collaterale della pulizia**: via Da Faenza (caasa 1714512919 e
  casadaprivato 406832) si fondeva solo grazie al boilerplate. Fix:
  casadaprivato ora ricava l'indirizzo dal titolo (`indirizzoDaTitolo`) e il
  dedup accetta la stessa via quando il civico manca su almeno un lato
  (`sameStreet`). Il veto "zone diverse" resta se i civici sono entrambi
  presenti e diversi.
- Test: text-rules 50 (+1 contatti caasa), dedup-origine (+4 casi via Da
  Faenza), 24 suite verdi.
- Sito: **403 → 382 unici**, **9 BIG / 0 SMA**, nessuno dei 9 BIG perso.
  Nessun numero del centralino, nessun nome-portale, nessuna descrizione
  sporca residui. Decision-model mai toccato.

### Proposta non adottata: gemelli con zona diversa

Misurata ma NON applicata, perche' cambia decine di righe nel sito e la
decisione spetta al PO: una regola dedup che fondesse anche annunci con
zone etichettate diversamente quando testo, mq e camere coincidono. Con
containment >= 0.9 e mq + camere identici si formano 112 coppie, che a
lettura risultano tutte gemelli veri (la zona e' assegnata diversamente
dai portali). Adottarla renderebbe il sito piu' pulito ma unificherebbe
annunci che oggi compaiono in due zone diverse.

### 2026-12-09 (sera) - Code review globale #2: descrizioni trovacasa e guardie redirect

Secondo giro di review su richiesta del PO. Prima ho fatto un audit
deterministico su tutti i 35 portali (centralini ripetuti, nomi-portale nel
campo agenzia, descrizioni con boilerplate), poi ho verificato i sospetti sui
dati reali. Un solo difetto grave, il resto regge.

- **Descrizione trovacasa = INTERA pagina** (96 annunci su 161 con boilerplate,
  mediana 3850 char). L'adapter faceva `body.slice(di + 11, di + 4000)` dopo la
  parola "Descrizione", quindi dentro la descrizione finivano il blocco
  "Annunci simili" (altri immobili, con prezzi, mq, "Nuda Proprieta", "All'asta"),
  il breadcrumb e il footer "Immobiliare.it S.p.A." / "Cookie policy".
  Misura con verita' strutturata (tag `altreCaratteristiche` + `titolo` che
  matchano asta|incanto|tribunale|esecuzion = 26 casi su 161) e `detectAuction`
  reale: **TP=26 FP=101 FN=0** sulla descrizione intera, **TP=26 FP=0 FN=0**
  dopo il taglio. Cioe': 101 annunci normali venivano classificati come asta
  giudiziaria e scartati dai profili.
- **Fix**: nuova funzione esportata `confineDescrizione(testo)` con l'elenco
  `DESC_END` ("Caratteristiche Tipologia:", "Annunci simili", "VEDI ALTRI
  ANNUNCI", "(c) 20xx", "Cookie policy"); prende il match piu' a sinistra e
  taglia. Il taglio avviene DENTRO `page.evaluate` di `scrapeDetail`, prima
  degli usi (stato, camere, zona, piano, ascensore), cosi' anche gli altri
  campi non vengono piu' letti dal boilerplate. Stessa regola (condizione
  `fine >= 0`) nella funzione esportata e nel browser.
- **Fallback selettore**: `.immobileInfo.info` non corrisponde quando la scheda
  ha una sola classe; aggiunto `|| document.querySelector('.immobileInfo')`.
- **Guardie redirect fail-closed (D4)**. Il 09/12 dalle ~17:00 trovacasa
  risponde HTTP 200 e redirige sia il listing sia i dettagli alla homepage:
  `checkBlocked` vede solo 403/429 e CAPTCHA, quindi il blocco sarebbe passato
  come "run riuscito con 0 annunci" e avrebbe azzerato il cooldown. Due guardie:
  dopo `checkBlocked` sul listing si verifica `location.pathname` contro
  `/case-in-vendita/i`, e il dettaglio restituisce `urlFinale` + `infoBlock`
  (se manca `/annunci/` o il blocco info: `BlockedError`). Verificate dal vivo:
  pathname `/`, 0 card, HTTP 200 -> la guardia scatta.
- **Pulizia storica**: `confineDescrizione` applicata ai 12 file
  `trovacasa/output/annunci-*.json` (1340 annunci, 1330 descrizioni
  accorciate); seconda passata idempotente (0 modifiche). Restano 6 descrizioni
  >3000 char, tutte legittime (2 aste vere, 4 testi lunghi senza i confini).
- **NON sono difetti** (verificati, non toccati): `agenzia` = "Tecnocasa",
  "Tecnorete", "Gabetti", "Toscano" e' il brand della rete di agenzie, cioe'
  il nome reale dell'agenzia. Nessun centralino residuo su 35 portali.
- Test: text-rules 53 (+3 su confineDescrizione e detectAuction), 24 suite
  verdi. Sito ricostruito due volte, risultato stabile: **407 unici**
  (382 prima), **10 BIG / 0 SMA**. Nessun BIG perso e **+1 BIG sbloccato**:
  via della Crocetta 27, 159.000 EUR, 67 mq, 2 camere, prima escluso con
  motivazione `Asta giudiziaria: "biliari Agenzie immobiliari ... CONDIZIONI DI
  SERVIZIO"` presa dal footer. I +25 unici sono annunci nuovi (33) meno le
  fusioni spurie che il boilerplate condiviso creava. Decision-model intatto.

### 2026-12-09 — Risoluzione di ricerca: deroga al tetto D4 e `--max-ads`

Richiesta utente: "non sono molto soddisfatto dei risultati. Cosa può aumentare la
risoluzione di ricerca, come puoi aiutarmi a trovare altre soluzioni in questa area
designata?" — analisi quantitativa dell'imbuto (1071 lordi → 407 unici → 10 promossi,
2,4%) e simulazione di 12 scenari di soglia: **tutti danno gli stessi 10 promessi,
0 nuovi, 0 persi**, perché 335 dei 397 esclusi hanno ≥2 blocchi indipendenti (il
filtro a distanza, come unico blocco, conta **0** annunci). Alzare le soglie non
aumenta la risoluzione: serve più materia prima e una geografia più fedele.

- **Deroga a D4 sul volume (concessa dall'utente il 09/12/2026)**. `--max-ads N` con
  `N > 200` è ora ammesso, confinato tra `TETTO_D4 = 200` e `MAX_ADS_DEROGA = 600`
  (costanti esportate da `core/runner.mjs`): il default resta 200 (volume personale),
  un valore oltre 600 viene ridimensionato, un valore non numerico o ≤0 ripiega sul
  default con avviso. Ogni deroga è **dichiarata nel log del portale**
  ("⚠ DEROGA a D4 …") e in quello globale di `run-all.mjs`; il `report.json` porta il
  blocco `maxAds: { richiesti, effettivi, tettoD4, deroga }` così l'audit del run dice
  sempre se si è usciti dal volume personale. Il limite sulle **pagine per area** resta
  quello dell'adapter (`maxPages`): `--max-ads` da solo non allarga la copertura
  geografica, solo la profondità sulle aree già interrogate.
- **`run-all.mjs --help/-h`** ora stampa l'uso ed esce senza avviare un run (stesso
  incidente già risolto in `scrape.mjs` l'08/12: senza guardia, un flag sconosciuto
  partiva come raccolta reale).
- **`ai-residui.mjs` `latestJson` per mtime, non per nome file** (allineato a
  `run-all.mjs` e `vision-run.mjs`): due run nello stesso giorno possono avere stamp
  fuori ordine rispetto alla fine reale, e il registro AI leggeva il JSON sbagliato.
- **`casait` resta opt-in** (`OPT_IN` in `run-all.mjs`, fuori dal run automatico):
  riverificato a freddo il 09/12 con una singola GET senza cookie sulla listing →
  **HTTP 403 DataDome**. Il blocco è a monte del profilo Playwright e del ritmo D4,
  quindi un run automatico consumerebbe solo cooldown e rischierebbe di estendere il
  blocco. Condizione di riattivazione documentata in `casait/strategia.md`.

### 2026-12-09 — D15: Fronte speciale "Colli" BO/MO, SEPARATO dal radar storico (richiesta utente)

Richiesta utente: aprire un **secondo fronte di ricerca** per una casa sui colli/appennino
bolognese e modenese, con vincoli propri (budget 25k / tetto 30k, discrete condizioni, posto
camper ≥6,7 m, ingresso indipendente, orto, 2 camere/1 bagno/1 cucina; bonus soft per centri
vitali, ferrovia, trekking) e un **criterio climatico HARD** aggiunto in un secondo momento:
"a luglio almeno 5 °C in meno del quartiere Savena". Vincolo dominante dell'ultimo messaggio:
**la sezione deve essere COMPLETAMENTE SEPARATA dal resto del radar e NON deve influenzare la
versione originale**.

**Architettura non invasiva (come la separazione è garantita):**
- Moduli dedicati `core/colli-config.mjs` (fonte di verità geo/economica/climatica),
  `core/colli-filters.mjs` (`applyColli`), `core/enrich-colli.mjs`, `core/clima-colli.mjs`,
  `core/verify-colli.mjs`. **Nessuna modifica** a `core/geo.mjs`, `core/filters.mjs`,
  `core/enrich.mjs`, `core/poi.mjs`, `core/dedup.mjs`, `run-all.mjs`, `ledger.json`.
- Portale sintetico `colli/` (`adapter.mjs` con `id:'colli'`, **`profile:'colli'`**,
  `scrape.mjs`, `strategia.md`). Il runner ha **un solo punto di contatto**:
  `const COLLI = adapter.profile === 'colli'`; quando è falso il ramo storico
  (`applyProfiles(ad, {maxKm,minPoi})`, `enrichAds`, dedup, flip) è byte-identico a prima.
- **Non registrato in `run-all.mjs`**: il radar storico resta `npm run radar`; il fronte si
  lancia con il nuovo script **`npm run radar:colli`** (= `node colli/scrape.mjs`). Cache
  dedicate: `core/colli-cache.json`, `core/clima-cache.json`, `core/poi-cache-colli.json`
  (tutte in `.gitignore`).
- **Sito**: `build-site.mjs` aggiunge `buildColli()` che pubblica la chiave **`payload.colli`**
  separata. Gli annunci Colli **NON** entrano in `global.ads`, nel dedup, nel ledger, né nei
  profili BIG/SMA. In `site-src/app.js` gruppo di navigazione proprio `⛰️ COLLI BO/MO`,
  viste `colliSel/colliQuasi/colliTutti`, `COLLI_VIEWS` per l'hash-routing (nessuna vista
  storica raggiungibile dal fronte e viceversa), pagina criteri dedicata e blocco `colliHtml`
  nel dettaglio. CSS: solo classi nuove (`.colli-portal`, `.portal-meta`).

**Criterio climatico (12° hard) — misurato, non stimato:**
- Riferimento `rif:savena` = Savena, Monte Donato, Bologna (suburb Nominatim 44.4669/11.3768,
  quota 84 m). Open-Meteo ERA5-Land, luglio 2020-2024 (155 giorni): media massime **32,01 °C**
  → un immobile è idoneo solo se la sua media delle massime di luglio è **≤ 27,01 °C**.
- `climaAd` è async, `applyColli` sincrona → il runner timbra `ad.clima` via `applyClimaAds`
  dopo il geocoding e ri-profila. Fail-open D2: senza coordinate/API il criterio è
  "non valutabile" (`na`), **non può mai produrre "Selezionato"** ma non esclude l'annuncio.
- Esiti: `Selezionato` (12/12 hard), `Quasi idoneo` (tutti gli hard valutabili ok con ≥1 `na`,
  oppure ≥ max(5, tot-3-na)), `Escluso`. Il sito pubblica solo Selezionato + Quasi idoneo.
- `node core/verify-colli.mjs`: **38/39** centri verificati (`stazione:Castelnuovo Rangone`
  assente → riga null, ignorata dai bonus; linea dismessa). Da ricontrollare `stazione:Pianoro`.

**Fonti e stato (probe HTTP 09/12, D4 fail-closed):**
- **flatsearch = ATTIVA**: 16/28 comuni (tutti i BO) con slug `municipality-*` VERIFICATI da
  `flatsearch/probe/recon-filtri.json` (spazi `%20`). `price_max=30000` onorato dal server;
  `surface_min` volutamente NON imposto (rustici con mq assenti). **Nessun floor 15.000 €**
  (quello storico è disattivato per il fronte: floor plausibilità 1.000 €). Dettaglio JSON-LD
  `@graph` (geo reali; mai regex libere su "lat" che matchano `F-lat-search`). I 12 comuni MO
  non hanno slug noto → probe differito di `/properties/sale/province-modena`.
- **wikicasa / subito = DIFFERITE**: parser di dettaglio pronti ma listing non verificato per
  il fronte (wikicasa `prezzo-fino-a-30000` + `provincia-mo`; subito path per tipo immobile +
  provincia MO). Sondate con fetch diretto il 09/12 → **403** (WAF anti-client non-Playwright).
  Si attivano (`FONTI.*`) solo dopo `npm run probe:verify -- --id colli --live` o Flusso 1 su
  browser reale. **Mai aggiramenti** (D4). Test headed del fronte: flatsearch risponde,
  aste/prezzi fuori target filtrati correttamente sulla card.
- L'headless viene rilevato (403) come documentato il 15/11 ("headless rilevato → SEMPRE
  headed"): il fronte si raccoglie in headed con profilo `colli/profile/`.


### 2026-12-09 — D16: Area designata a POLIGONO, in UNIONE col raggio dai centri abitati

**Richiesta utente**: aumentare la risoluzione di ricerca nell'area designata (insoddisfazione
sui 10 promessi). Decisione utente: geografia a **poligono** (confini comunali di Bologna,
Pianoro e San Lazzaro di Savena, `vrt`), non più solo raggio 3 km dagli 11 centri abitati.

**Implementazione**: `core/area-designata.mjs` (nuovo, modulo puro + cache
`core/area-cache.json` gitignored, 3 geometrie, 1341 vertici, `areaPronta()`=true),
`core/verify-area-designata.mjs`, `test-area-designata.mjs` (17 casi OK). Wiring in
`core/filters.mjs`: il rifiuto per distanza diventa
`if (near.km > maxKm && inAreaDesignata(ad.lat, ad.lon) !== true)` — il poligono è in
**UNIONE (OR)** col raggio, mai in sostituzione. `null` (cache non pronta) = fail-open
sul raggio. `build-site.mjs` non richiede modifiche (passa tutto da `applyProfiles`
→ `applyFilters`).

**Perché UNIONE, misurato su 1074 annunci unici (dataset 09/12)**: dentro poligono 958,
dentro raggio 927, **guadagno 42, perdita 11** — il poligono NON è un sovrainsieme del
raggio (11 annunci entro 3 km dal centro restano fuori poligono), quindi la sostituzione
avrebbe perso promessi. Verifica sui 10 promessi attuali: **tutti dentro il poligono,
0 a rischio** (la stima precedente "3 a rischio" era su un dataset più vecchio).

**Guadagno netto reale sugli annunci GIÀ raccolti: 0 guadagnati, 0 persi.** Su 43
candidati oltre raggio ma dentro poligono, 42 sono bloccati dagli altri criteri (Rank POI
insufficiente 24, Camere 10, Bilocale non convertibile 9, Zona esclusa 6, Monolocale 6,
Comune non ammesso 6, Asta 4). Il 43° (`mitula-IT-4140002796465505856`, 142.501 €, 95 mq,
Pilastro, 4,3 km) era sembrato un +1 BIG ma è un **FALSO GUADAGNO**: la copia mitula è
`Selezionato` solo perché mitula non espone la descrizione; nella dedup cross-portale
vince la fonte primaria **idealista** (`37703349`, stesse coordinate), che la riporta come
**asta giudiziaria** ("Quadrilocale all'asta in Via Grazia Deledda") → il record globale
resta correttamente `Escluso` (D7: aste fuori dai criteri standard).

Il valore di D16 non è quindi sugli annunci già a pool, ma sulla **scoperta futura**: le
microzone (sotto) e il poligono portano dentro l'area annunci che il raggio 3 km non
poteva nemmeno intercettare (17 annunci di Pianoro su 23 sono dentro il poligono ma fuori
raggio). Effetto misurabile solo al primo run completo successivo.

**Conseguenza sulle microzone** (`core/microzone.mjs`, sub-task parallelo): `Livergnano`
era esclusa perché "oltre il filtro distanza del runner". Con D16 il motivo decade:
Livergnano è a 5,2 km da Pianoro Vecchio (fuori raggio) ma DENTRO il poligono
(verificato su `frazione-cache.json`; 17 annunci di Pianoro su 23 guadagnati solo dal
poligono). Rimossa da `ESCLUSIONI_EXTRA`: 42→**43** microzone interrogabili, 7→6
esclusioni. Restano escluse valle dello Zena (Zebio, Botteghino di Zebio) e zone della
regex `ZONE_ESCLUSE`: esclusioni di contenuto decise dall'utente, non di distanza.

**Leva geocodifica CHIUSA come non conveniente**: dei 73 annunci lordi senza coordinate,
la geocodifica nel comune dichiarato varrebbe 0 BIG + 1 SMA (21/73 sono fuori whitelist;
blocchi residui Camere 27, Comune non ammesso 21, Bilocale 17). Non si eseguono le ~73
richieste Nominatim per 1 SMA.

**Resa onesta della passata "ripara portali"** (2 diagnosi read-only su 18 portali a resa
zero, 9 muti + 9 che scartano card): resa massima teorica complessiva **1-2 annunci**.
Fix applicati: `cavallo/adapter.mjs` (regex greedy che catturava "in vendita Bologna"
come comune → 20 card su 20 scartate; resa certa **+1**: id 942, 133.000 €, Bologna),
`kapitalre/adapter.mjs` (guard residenziale allargato a palazzina/cielo-terra, falso
positivo t9147), `subito/adapter.mjs` (`szs=40`→`szs=55` + log diagnostico sul ramo
`items === null`), `core/probe-verify.mjs` (criterio "pagina resa" sui conteggi numerici
di `cardSelectors`, fallback pathname in `pickStep`, `evaluateChecks` esportato e
testabile; exit 1 aggiunto alla legenda). 14 portali su 18 sono **sani con inventario
strutturalmente fuori target** (es. kapitalre min 355.000 €, grandicase min 179.000 €,
vivacasa 8 annunci in tutto): nessun fix possibile. Adapter da riscrivere:
`reportimmobiliare` (sito migrato a ASP classico); `limmobiliare` (selettore card morto,
confermato da probe live) in cooldown.

**Dedup cross-portale verificata SANA** (misura su 1052 lordi → 409 cluster): 0 cluster
con prezzo identico e ≥4 mq distinti (nessun complesso multi-unità collassato), 14 cluster
con conflitto fisico debole (mq >3 o prezzo >5%, 85 annunci), 6 con conflitto forte — tutti
causati da dati errati degli aggregatori (trovit che espone 5 mq su un 43 mq, prezzi con
uno zero in più/mito: 10.000 € vs 100.000 €), non da over-merge dell'algoritmo.

**Test**: 26/26 suite verdi dopo il wiring e le modifiche microzone/probe-verify
(`test-browser-probe.mjs` portato a 13/13 con 4 casi su `evaluateChecks`); `npm run build`
OK (1071 lordi → 407 unici, i 10 promessi invariati, 0 annunci scartati per distanza).

### 2026-12-10 — D17: Alzata la risoluzione dei criteri BIG/SMA (superficie 45, SMA 150k, POI 25)

**Richiesta utente**: insoddisfazione per i soli **10 promessi** del run 09/12 (407 unici).
Diagnosi quantitativa (script read-only sui dati reali del run, non su stime): contati i
motivi di esclusione annuncio per annuncio e simulate 12 combinazioni di soglia. Tre sole
leve avevano resa reale; le altre (`maxPrezzo` BIG, `bilocali` BIG, `maxKm` 5, geocodifica,
dedup su coordinate) rendevano **0**.

**Decisioni utente** (via form, 09-10/12):
- `minSuperficie` **55 → 45 m²** (per entrambi i profili). Misurato: sui 129 esclusi per
  superficie la banda **40-54 m² è la più densa** (84 + 67 + 45). Sotto 45 m² il guadagno
  si ferma (→40 non aggiunge nulla oltre →45).
- tetto **SMA 130k → 150k**. Il tetto **BIG resta 160k** (invariato per decisione utente):
  alzarlo non serve, perché **35 adapter su 37 passano `price_max=160000` server-side**,
  quindi gli annunci sopra 160k non vengono nemmeno scaricati. Simulazione: BIG 180k → +0,
  BIG 200k → +0; SMA 150k → +4 reali, SMA 170k → +21 (non adottato).
- **POI rank minimo 35 → 25** (`core/poi-config.mjs` + copia `immobiliare.it/poi-config.mjs`
  per D2). Non coincide più con l'etichetta "Discreto" (≥35): la soglia di ammissione ora è
  sotto la fascia "Discreto". `build-site.mjs` leggeva un default hardcoded `'35'`: collegato
  alla costante `MIN_POI_RANK` (import aggiunto) perché il sito globale la onori.
- camere BIG **restano ≥2** (`minCamere 2→1` varrebbe +3 ma NON adottato dall'utente).
- **nessun run completo** (`run_completo=no`): le modifiche valgono sugli annunci già in
  pool e sul prossimo run; i fix `cavallo`/`subito`/microzone restano **non validati sul campo**.

**Separazione `MONOLOCALE_MIN_MQ`**: abbassare `minSuperficie` a 45 non doveva trascinare
con sé la regola "il monolocale vale come camera". Sono due concetti diversi: la prima è la
superficie minima commerciabile, la seconda è la soglia oltre cui un vano unico è vivibile
come camera. Introdotta la costante esplicita `export const MONOLOCALE_MIN_MQ = 55` in
`core/filters.mjs`; la regola monolocale ora la usa, disaccoppiata da `minSuperficie`.
**[SUPERATA da D18, 10/12]**: la promozione monolocale→camera è RIMOSSA a qualunque
metratura; `MONOLOCALE_MIN_MQ` eliminata. Un open space resta MIC; SMA richiede una
camera separata documentata.

**Effetto sui 407 unici del run 09/12** (stesso dataset, `build-site.mjs` rieseguito):

| Profilo            | vecchi (55/130k/POI35) | nuovi (45/150k/POI25) |
| ------------------ | ---------------------- | --------------------- |
| Selezionato BIG    | 10                     | **17** (+7, 0 persi)  |
| Selezionato SMA    | 0                      | **32**                |
| Unione BIG ∪ SMA   | 10                     | **49** (+39, 0 persi) |

Le tre leve sono **sinergiche, non additive**: isolate rendono superficie-45 +10,
SMA-150k +4, POI-25 +6 (sull'unione); combinate +39. I 10 promessi storici restano tutti
promessi (**0 persi**). Il BIG passa 10→17 recuperando 45-54 m² (San Ruffillo, Borgo
Panigale, universitaria) e i 70 m² di Livergnano/Pianoro prima bloccati dal POI 35.

**FALSI POSITIVI da dato errato (2 su 49, da monitorare)**: `idealista:37689174`
(13.000 €) e `trovit:...2160003795256218268` (21.000 €) entrano come SMA solo perché
l'adapter ha estratto il prezzo di un **box/posto auto** citato in descrizione ("POSTO AUTO
... quotato a parte € 13.000", "Volendo autorimessa a Euro 21.000,00") invece del prezzo
dell'appartamento. `detectAuction` non li intercetta (non sono aste). Erano già in pool ma
esclusi per superficie (50/52 m² < 55); con la soglia a 45 passano. Prezzo/mq assurdo
(260 e 404 €/mq vs media ~1.400-3.300). **Non corretti qui** (fuori scope della decisione
soglie): segnalati all'utente; eventuale fix = guard prezzo/mq minimo plausibile o
estrazione prezzo box-safe negli adapter coinvolti.

**File modificati**: `core/filters.mjs` (PROFILES, MONOLOCALE_MIN_MQ), `core/poi-config.mjs`
+ `immobiliare.it/poi-config.mjs` (MIN_POI_RANK 25), `build-site.mjs` (default POI collegato),
`immobiliare.it/scrape.mjs` (SMA 150k, `superficieMinima=45` server-side — la copia locale
NON ha `minSuperficie`, filtra solo server-side), `subito/adapter.mjs` (`szs=55→45` +
filtro client-side 45), `flatsearch/adapter.mjs` (pre-filtro card 55→45). Tutti gli altri
adapter usano già `MIN_MQ=40` (superset, coerente con 45). Test aggiornati:
`test-superficie.mjs` (casi 45/50 + SMA 150k), `test-qualita-dati.mjs` (fixture 29655698:
145k ora è **Selezionato SMA** — effetto corretto, non regressione).
**[SUPERATA IN PARTE da D27, 11/12]**: le soglie di RACCOLTA qui documentate (45/40)
sono scese a 20 su tutti i portali standard; i 45 m² di PROFILO BIG/SMA restano.
Il refactoring dell'11/12 ha inoltre rimosso i filtri LOCALI duplicati di
immobiliare.it/scrape.mjs (PROFILES senza minSuperficie, monolocaleIsCamera=true
residuo pre-D18): ora delega al valutatore comune `core/filters.mjs`.

**Test**: 26/26 suite verdi; `npm run build` OK (1071 lordi → 407 unici → **49 selezionati**
di cui 17 BIG + 32 SMA).

### 2026-12-10 — D18: Profilo MIC + modello V3-Zone dentro RENO (JSON Radar_Flip_Zone_2026-12)

> **Nota (12/12/2026)**: la parte **V3-Zone** di questa decisione è stata **rimossa** (vedi **D43**).
> Restano vigenti: il profilo **MIC** (0 camere, 130k, 20 m², priorità BIG>SMA>MIC),
> la rimozione di `MONOLOCALE_MIN_MQ` e le regole sulle **camere** (planimetria >
> portale > AI provvisoria; discordanti → DA VERIFICARE; mancante ≠ zero).

**Richiesta utente**: aggiungere MIC (monolocali) accanto a BIG/SMA e integrare il JSON
di zone/tagli/costi/ROI (`Radar_Flip_Zone_2026-12.json`, 48 zone) secondo il prompt
`Prompt_Radar_MIC_SMA_BIG.txt`. Decisioni utente via form (10/12):

- **MIC**: 0 camere separate, tetto **130k**, superficie minima **20 m²**. La promozione
  "monolocale ≥55 m² vale come camera" (D17) è **RIMOSSA**: un open space resta MIC a
  qualunque metratura; SMA richiede 1 camera separata documentata. `MONOLOCALE_MIN_MQ`
  eliminata (nessun importatore). BIG/SMA invariati (160k/150k, 45 m²). Terzo esito
  `esitoMic`/`motivazioneMic` in `applyProfiles`, priorità BIG > SMA > MIC.
- **Camere (prompt aggiornato)**: planimetria e portale discordanti → DA VERIFICARE (mai
  classifica automatica); `camereAI` da solo → segmento **provvisorio**; AI vs documentato
  → vince il documentato + segnalazione `camereDiscrepanzaAI`; mancante ≠ zero; >2 camere
  → fuori dai tre segmenti. "Seconda camera" da rendering/soppalco/soggiorno sacrificato
  → nota in scheda.
- **Zone fuori radar restano fuori**: le 5 zone collinari del JSON sono importate
  `attiva:false` in `core/flip-zone-config.mjs`; `ZONE_ESCLUSE` (geo.mjs) intatta.
  I `cap_feed_mq_alti_eur` del JSON sono solo finestre di scansione: i tetti di prezzo
  richiesto dei profili restano quelli stabiliti (decisione utente esplicita).
- **V3-Zone AFFIANCA RENO** (non lo sostituisce): nuovo `core/flip-zone.mjs` (puro) +
  `core/flip-zone-hook.mjs` (attach dopo `analyzeFlip`, niente import circolare).
  Formule JSON: exit = base×fattore_taglia×mq×0.95; lavori = mq×(950|550)×1.10;
  tetto = (exit/1.12 − 0.0366×exit − 8500 − lavori)/1.08, due scenari; ROI 12% ante
  imposte; stress exit −10%/lavori +20%/+6 mesi. `superficieMq` usata sia per exit sia
  per lavori (assunzione dichiarata in scheda). Vecchia stima netta RENO resta visibile.
- **ARV**: base_modello del JSON per zona; **≥3 comparabili omogenei** (stessa zona JSON,
  stesso segmento, usato buono/ristrutturato, mq ±20%, piano/ascensore simili, unici per
  indirizzo+prezzo+mq) la SOSTITUISCONO e i tetti si ricalcolano. Sconto uscita una sola
  volta sulle richieste (rogiti documentati: nessuno sconto). Comparabili insufficienti,
  zona incerta, segmento provvisorio, mq/prezzo mancanti → **DA VERIFICARE**, nessun
  punteggio definitivo. Prezzo/m² sospetto (`sottoPrezzoSospetto`, i 2 falsi positivi
  di D17: idealista 37689174 e trovit 2160003795…) → DA VERIFICARE: fix del guard prezzo.
- **Microzona dal civico**: `resolveZona(comune, zonaPortale)` con mapping versionato
  (nomi portale → id zona JSON); zone multiple senza subzona → ambigua (minore dei tetti
  solo pre-screening); Rastignano/Carteria senza Comune risolto → candidati PI+BO.
  `geocodeAds` (enrich.mjs) ora registra `comuneRisolto`/`_comuneRisolto` dai match
  via/civico di Nominatim (jsonv2 address): il Comune del civico vince su quello
  dichiarato dall'adapter. "Lame"/"Navile" (soli nomi amministrativi) NON mappati.
- **Output**: `payload.vzone` con Top **5 per segmento** (fascia A: ROI ≥12% al richiesto;
  fascia B: entro trattativa 6%), DA VERIFICARE e oltre-trattativa separati; viste sito
  MIC, FLIP V3-ZONE, V3 DA VERIFICARE; dettaglio con tetti/scenario/sconto/utile/ROI/
  stress/comparabili linkati.

**File**: `core/flip-zone-config.mjs`, `core/flip-zone.mjs`, `core/flip-zone-hook.mjs`
(nuovi); `core/filters.mjs`, `core/enrich.mjs`, `core/runner.mjs`, `build-site.mjs`,
`validate-site.mjs`, `immobiliare.it/scrape.mjs` (esitoMic legacy), `site-src/app.js`.
**Test**: `test-flip-zone.mjs` (28 casi, incluso l'esempio Idice del JSON riprodotto al
centesimo: exit 169.100, tetti 68.141,74/92.586,19); `test-superficie.mjs` e
`test-qualita-dati.mjs` aggiornati alle nuove regole camere (fixture 29655698 con
planimetria 1 vs portale 2 ora DA VERIFICARE: effetto corretto della regola discordanza).


## D19 ? Vision camere sui DA VERIFICARE + fix CDN casa.it (10/12/2026)

- **Contesto**: l'utente ha mostrato che la planimetria di immobiliare 134672793
  (scheda Caasa nel radar,DV "Camere da documentare") documenta chiaramente 1 camera.
  Verifica live: task vision `camere` su quella planimetria ? camere=1, fonte=planimetria,
  conf 0.95 (qwen4-max). La pipeline esisteva gi? (vision-run.mjs + vision-apply.mjs):
  il collo di bottiglia ? la DISPONIBILIT? delle planimetrie, non il modello.
- **Numeri reali**: 98 DV-camere ? 38 Caasa + 44 Mitula/Trovacasa/Trovit (aggregatori,
  schede senza media: si sbloccano solo ri-raccogliendo i portali nativi), 6 casa.it
  con planimetria, 10 con sole foto o nulla.
- **Decisioni utente (10/12)**: ? vision subito sui 6 casa.it con planimetria;
  ? aggregatori: nessuna azione extra, attendere la ri-raccolta dei portali nativi;
  ? conteggio da sole foto resta PROVVISORIO (foto parziale non certifica il totale).
- **Fix adapter casait**: `images.casa.it` non risolve pi? (DNS morto, curl 000);
  il CDN vivo ? `images-1.casa.it/<size>/listing/...` (verificato nel browser reale
  sulla scheda + curl 200). Adapter ora emette 800x600 per le planimetrie (visione AI)
  e 360x275 per la foto card. Gli URL vecchi negli output storici restano morti:
  il run vision mirato li ha riscritti in memoria prima di ensureMedia.
- **Esito run mirato (6 chiamate qwen4-max)**: 2 camere definitive
  (54964976 camere=0 conf 0.85; 54971091 camere=0 conf 0.9 ? camerePlanimetria,
  MIC non pi? provvisorio, restano DV solo per zona ambigua); 3 esiti validi ma
  conf 0.6-0.75 < 0.8 ? solo camereVision (segmento ancora provvisorio, fail-closed);
  1 sotto soglia 0.55 ? non applicato. DV-camere: 98 ? 96.
- **File**: `casait/adapter.mjs` (CDN), registro `vision-registro.json` (+6 entry).
  Nessuna modifica al motore: soglie e priorit? invariate (D2).


## D20 — Scarti manuali dal sito (10/12/2026)

- **Contesto**: l'utente ha trovato nel radar un annuncio Trovit che dichiara
  Bologna (Navile, 39.750 €) ma è realmente a Vicenza
  (`case.trovit.it/detail/trovit-IT-8350002796292847678`). Serve un modo manuale
  per nascondere questi falsi positivi senza toccare i dati raccolti.
- **Scelta**: registro scarti nel `localStorage` del browser (chiave
  `radar-scarti`), NON nel dataset: sopravvive ai rebuild di `data.js`, non
  altera gli output dei portali né il ledger, ed è per-dispositivo. Chiavi
  `portale:id` di TUTTE le fonti dell'annuncio deduplicato + URL normalizzato
  (senza query/hash) come rete di sicurezza se l'id cambia tra run.
- **UI**: pulsante «🗑 Scarta annuncio» nel dettaglio (tabella e pannello mappa)
  con motivo facoltativo; sezione sidebar GLOBAL «🗑 Scarti manuali» (sempre
  visibile, con conteggio) dove gli scartati restano consultabili e ripristinabili
  («↩ Ripristina»); toggle «mostra scarti» nei controlli per vederli inline.
  Gli scarti spariscono da TUTTE le liste, dai conteggi sidebar, dai KPI e dal
  pannello DA VERIFICARE (i counts del data.js restano lordi: la UI ricalcola).
- **Codice**: nucleo puro `core/scarti.mjs` (ESM) + gemello UMD
  `core/scarti-core.js` (browser, copiato dal build in `site/`): ogni modifica
  alle regole va replicata in entrambi, `test-scarti.mjs` verifica la parità
  (16 test). `normalizeScarti` è fail-closed: registro corrotto → nessuno scarto.
- **Verifica browser (10/12)**: scartato l'annuncio di Vicenza con motivo →
  sparisce da Tutti (306→305) e DV (257→256), vista Scarti con ripristino OK,
  toggle OK, persistenza al reload OK. Lo scarto è stato lasciato ATTIVO nel
  browser dell'utente (è il caso che ha motivato la feature).


## D21 — Prezzo: mai ribassare la scheda su una cifra-accessorio del testo (10/12/2026)

- **Contesto**: trovacasa bo-tc-7055-73827414 (via Cavalieri Ducati, monolocale
  44 m²) compariva a 15.000 € invece di 160.000 €. La card del run 18:17 era
  errata (15.000) e `correggiPrezzoDaTesto` aveva "confermato" l'errore estraendo
  dal testo "garage privato con prezzo a parte di euro 15.000". Scan completo:
  6 correzioni al ribasso >50% nel dataset, TUTTE prezzi di pertinenze
  (garage/posto auto "a parte", "acquistabile separatamente", "quotato a parte").
- **Fix regole (core/text-rules.mjs)**:
  1. `prezziNelTesto`: scartate le cifre legate a un accessorio con "a parte /
     separatamente / in più / acquistabile / disponibile" nella stessa frase;
     legatura corta "garage ad €10.000"; finestra before 60→110 char e la
     virgola non chiude più il contesto ("posto auto doppio riservato,
     acquistabile separatamente al prezzo di €10.000").
  2. `correggiPrezzoDaTesto`: il testo vince verso l'ALTO (card assurde tipo
     API 500 €) o se la card è implausibile (<10.000). Un ribasso forte con
     card plausibile è fail-closed: prezzo scheda tenuto + flag
     `prezzoDiscordante` (badge giallo nel sito) per verifica umana.
  3. Stato ricalcolato a ogni passaggio: una correzione persistita nei JSON
     da un run vecchio viene annullata (rollback a `prezzoDaTesto.prima`)
     se le regole correnti non la confermano.
- **Bonifica dati**: rimossi i punti-prezzo fake (il prezzo pertinenza) dagli
  storici `prezzi-storico.json` (trovacasa 4, mitula 2, idealista 2) e dalle
  serie del `ledger.json` (21 punti su 3 entry, criteri: spike <50% del
  precedente E del successivo, o coda <30-50% del prezzo reale corrente).
  I "ribassi del 90%" e i punteggi STALE gonfiati spariscono.
- **Esito**: Ducati 160.000 € (3.636 €/m²), nessun prezzoDiscordante residuo,
  nessuna correzione al ribasso residua. SMA selezionati 29→28, MIC 10→9
  (i due falsi economici corretti escono dalle liste). Test: 68 text-rules
  (+8 nuovi), 146 qualita-dati, 29 flip-zone verdi.
- **Mappa MIC**: la vista Mappa mostrava solo BIG/SMA. Ora include i
  selezionati MIC (pin ambra #d97706, legenda e conteggi "N BIG · N SMA ·
  N MIC", badge MIC nei tooltip/tab). Verificato: 18 BIG · 28 SMA · 9 MIC.

## D22 ? Conteggio camere dal testo: max-per-frase + elenco vani (10/12/2026)

- **Caso**: trovit-IT-1840005789726289873 (scheda globale subito:661078728,
  bilocale 45 m? 130.000 ? San Ruffillo) classificato BIG con 2 camere. La
  descrizione elenca UNA camera ("Tinello con cucinotto, Camera da letto
  matrimoniale, Bagno finestrato") ma la ripresa in altra frase ("aria
  condizionata nuova nella camera da letto") raddoppiava il conteggio delle
  occorrenze regex.
- **Regola nuova (core/schema.mjs)**:
  1. `camereDocumentateNelTesto`: conteggio PER FRASE, non globale. In un
     elenco di vani (?2 virgole + altro vano: tinello/cucina/soggiorno/bagno?)
     ogni occorrenza ? una camera distinta e si sommano; fuori dagli elenchi
     le occorrenze della stessa frase sono la stessa camera ripresa ? 1 per
     frase. Vince il massimo tra le frasi (l'elenco ? la fonte pi? informativa).
     "camera matrimoniale" senza "da letto" conta; anche i numeri in parola
     ("due camere e doppi servizi") contano come occorrenze.
  2. `bedroomsFromText`: priorit? numero esplicito ? numero in parola ?
     conteggio documentato ? tipologia dichiarata (monolocale 0, bilocale 1,
     trilocale 2, quadrilocale 3) ? locali?1. Prima la tipologia veniva dopo
     un conteggio gonfiato dalle riprese.
  3. `camereTestoDiscordanti`: se elenco vani e tipologia dichiarata sono
     entrambi presenti e discordanti, nessun vincitore inventato ?
     `applyFilters` marca `camereTestoDiscordanti` ed esclude con motivo
     "Camere discordanti: elenco vani N vs "tipologia" ? verificare la
     fonte" (finisce in DA VERIFICARE / camere da documentare). La
     planimetria verificata (D2/D19) resta la fonte prioritaria e sana.
- **Ricalcolo ovunque**: build-site (dati cached, log `[camere-testo]`),
  runner.profileAd (nuovi run), sanitize-dati usano titolo+descrizione col
  parser corrente. Mai toccare `camerePlanimetria`.
- **Esito**: il caso San Ruffillo ? camere 1, BIG Escluso ("Bilocale non
  convertibile in trilocale"), SMA Selezionato. Sul dataset ~200 conteggi
  ricalcolati (46 ribassi da riprese della stessa camera, 4 rialzi da elenchi
  "due camere" prima ignorati); 15 schede globali con discordanza
  elenco/tipologia ? DA VERIFICARE. Selezionati: 17 BIG ? 33 SMA ? 9 MIC.
  Test: 78 text-rules (+10 nuovi), 146 qualita-dati, 29 flip-zone,
  54 vision-tasks, 16 scarti ? tutti verdi.

## D23 ? Run Colli bloccato: il sito conserva l'ultimo run riuscito (10/12/2026)

- **Caso**: `node colli/scrape.mjs --headless` (16:10) ? HTTP 403 persistente
  di flatsearch (4 tentativi con backoff 25/50/75/100s) ? STOP fail-closed
  (exit 3, policy D4, nessun aggiramento). Il runner scrive comunque
  `annunci-2026-12-10-15-10.json` VUOTO e `run-summary` con `blocked`.
  Cooldown 24h registrato in `core/portal-health.json` (colli ? fino
  11/12 15:14 UTC).
- **Fix build (build-site.mjs, buildColli)**: se l'ultimo `annunci-*.json`
  ? vuoto, si risale all'ultimo file NON vuoto e si pubblica quello, con
  `colli.ultimoBlocco = { at, reason }` dal run-summary. Il sito non perde
  pi? i dati dell'ultimo run riuscito per un run bloccato.
- **Sito (app.js)**: nel gruppo ?? COLLI BO/MO compare l'avviso ambra
  "?? Ultima raccolta bloccata (data): dati dell'ultimo run riuscito".
- **Esito**: sezione Colli invariata (3 annunci, 2 Quasi idonei: cascina
  Sasso Marconi 30k, terratetto Monterenzio 25k; 0 Selezionati ? il clima
  ?5 ?C sotto Savena richiede quota ?700 m+, vedi strategia.md).
  Retry dopo il cooldown: `npm run radar:colli`.


## D24 — Fronte Colli: budget 40.000 € e quota minima 600 m hard (10/12/2026)

- **Richiesta utente (10/12/2026)**: "per la ricerca colli aumento il budget a
  40K ma altezza minima 600m". Due chiarimenti via domanda esplicita:
  ① il budget è un TETTO HARD a 40.000 € con target soft invariato a
  25.000 € (il bonus "prezzo sotto il target" continua a premiare ≤25k);
  ② la quota ≥600 m è un criterio hard AGGIUNTIVO a quello climatico
  (luglio ≥5 °C sotto Savena), non sostitutivo: entrambi obbligatori per
  "Selezionato" → gli hard passano da 12 a 13.
- **Perché tenere entrambi**: il criterio climatico misura il comfort estivo
  reale (media massime luglio 2020-2024, ERA5-Land) e di fatto richiede già
  ~700 m; la quota 600 m è una condizione geografica esplicita e verificabile
  punto per punto. Un immobile a 620 m in versante caldo può passare la quota
  e fallire il clima: i due filtri non sono ridondanti.
- **Fonte altimetrica (mai dati scritti a mano, D2)**: confronto del 10/12 su
  8 punti noti del fronte (Savena 84 m, Monzuno ~790 m, Rioveggio ~635 m,
  Zocca ~780 m):
  - Open-Meteo `api/data/elevation` → SCARTATA: 401 "Invalid API key" (anche
    su customer-api), non più keyless;
  - ERA5-Land `archive-api` campo `elevation` → SCARTATA: è la quota della
    cella di griglia ~0,1° (≈11 km), errori fino a ~250 m su soglia di 600 m;
  - **OpenTopoData `srtm30m` → SCELTA (primaria)**: keyless, batch ≤100 punti
    per GET (`locations=lat,lon|…`), valori puntuali (Monzuno 788 m),
    rate limit pubblico ~1 req/s;
  - `api.open-elevation.com` → fallback (stessa forma batch, float, Monzuno
    795 m);
  - Open-Meteo `forecast` campo `elevation` → non usata (griglia ~1 km, meno
    precisa di srtm30m).
  Cross-check `aster30m` sugli stessi punti: scarti ≤11 m → soglia 600 m
  robusta rispetto al DEM.
- **Implementazione**:
  - `core/colli-config.mjs`: `PREZZO_MAX` 30.000 → 40.000; nuove costanti
    `QUOTA_MIN = 600`, `QUOTA_CACHE_FILE` (`core/quota-cache.json`,
    gitignored), `QUOTA_CELLA = 0.001` (~100 m, chiave di cache);
  - NUOVO `core/quota-colli.mjs`: ricalca il contratto di `clima-colli.mjs`
    (cache persistente, 3 tentativi con backoff 8s su 429/5xx,
    `AbortSignal.timeout(60000)`, ritmo ≤1 req/s tra batch,
    `applyQuotaAds(ads,{log})` che timbra `ad.quota = { ok, elev, fonte,
    motivazione, calcolatoIl }`). La risposta API è ordinata come i punti
    inviati → la chiave di cache si ricava dalla posizione, non dalle
    coordinate di risposta (arrotondate dal dataset);
  - `core/colli-filters.mjs`: 13° hard "Quota ≥ 600 m s.l.m." con la STESSA
    semantica fail-open del clima (`ok: quotaOk === true`, `na` se null/
    undefined, `out.manca` se non true): quota non valutabile → mai
    "Selezionato", mai esclusione;
  - `core/runner.mjs` (ramo COLLI): `applyQuotaAds` dopo `applyClimaAds`,
    ciascuna seguita da ri-profilatura (applyColli è sincrona); try/catch
    separati così un guasto altimetrico non perde il clima e viceversa;
  - `colli/adapter.mjs`: nessun cambio logico — `price_max`, filtro card e
    `scartoTestuale` leggono `PREZZO_MAX`, quindi le URL flatsearch passano da
    sole a `price_max=40000` (stessa forma di query verificata il 09/12);
    aggiornati i commenti che citavano 30.000 €;
  - sito: `build-site.mjs` pubblica `payload.colli.{quotaMin,prezzoMax,
    prezzoTarget}`; `site-src/app.js` aggiunge la colonna "Quota" (badge verde/
    rosso/`n/d`), la riga quota nel dettaglio annuncio, la riga hard nella
    pagina "Criteri e metodo" e le meta nella sidebar;
  - test: `test-colli-filters.mjs` (puro, nessuna rete) copre esito
    Selezionato/Quasi/Escluso con quota sopra/sotto/`na` e il tetto 40k.
- **Conseguenze attese**: con 40k si riapre il bacino appenninico alto
  (Castiglione dei Pepoli, Camugnano, Lizzano, lato MO quando gli slug
  flatsearch di `province-modena` saranno verificati); la quota 600 m esclude
  esplicitamente la bassa/media collina (gli annunci del run 09/12 stavano a
  267-397 m). I "Selezionato" restano attesi pochi: doppio hard climatico +
  altimetrico.
- **Invariati**: separazione dal radar storico (D15), policy D4 (fail-closed,
  headed obbligatorio, ≤150 card / ≤2 pagine per comune), D2 (fail-open
  dichiarato), run solo via `npm run radar:colli`.


## D25 — Dedup sui selezionati: R1 indirizzo, R2 copia-testo, R3 card cieche (10-11/12/2026)

- **Contesto (richiesta utente 10/12)**: "applica la deduplicazione almeno sui
  selezionati" → poi "ne vedo ancora di doppi". Sui 57 selezionati GLOBAL
  (BIG/SMA/MIC) restavano doppioni visibili che il dedup euristico (prezzo ±1% +
  mq ±2 + foto + testo copiato) non univa: coppie con descrizione riscritta,
  indirizzi scritti in modo diverso, o card "cieche" di aggregatori
  (mitula/trovit/caasa) che ripubblicano lo stesso immobile senza indirizzo né
  media.
- **R1 — indirizzo+civico (`similarity()`)**: stesso indirizzo normalizzato con
  civico dichiarato da ENTRAMBI + mq ±3 + prezzo ±15% + coordinate ≤150 m e
  nessun conflitto di piano → score 1. Copre le riscritture della descrizione.
- **R2 — copia di testo su coordinate**: Jaccard ≥0.55 su ≥150 shingles +
  coordinate ≤200 m + mq ±3 + prezzo ±15% → score 1. Copre gli indirizzi
  divergenti (stessa via, civico scritto altrove) quando il testo è quasi uguale.
  La soglia ≥150 shingles evita che le card-boilerplate corte fondano tutto.
- **R3 — assorbimento card cieche (pre-merge 1:N in `deduplicate()`, NON in
  `similarity()`)**: la regola è ASIMMETRICA (l'indirizzo serve solo dal lato
  informato); un `return 1` in `similarity()` unirebbe per transitività
  dell'union-find anche i DIVERSI gemelli informati della stessa cieca,
  scavalcando il veto `addrConflict` → megacluster. Come pre-merge, ogni cieca
  viene assorbita da UN SOLO informato (il più ricco): nessun ponte tra informati.
  - Cieca = `!hasEvidence()`: descrizione <220 char E senza indirizzo E senza
    mediaHashes E senza agenzia vera (i nomi-portale "IMMOBILIARE.IT" non
    contano) E senza `descrizioneDaOrigine`.
  - Veto comune diverso, prezzo non identico al centesimo, mq >±2, conflitto di
    piano/civico/indirizzo/camere/locali.
  - Percorso A: zone dichiarate da entrambi (≥4 char) → `zoneCompat` (mai
    adiacenza). Percorso B: l'informato NON pubblica la zona (trovacasa/subito)
    → coordinate ≤300 m, con veto se il punto dell'informato è un CENTROIDE di
    zona (stesso `lat,lon` a 5 decimali su ≥3 annunci). Il punto della cieca può
    essere un centroide: gli aggregatori geocodificano il quartiere, è la norma.
  - Guard: cieche con `originKeys` o già giudicate dall'AI (`verifiedPairs`)
    restano al clustering — lì `sameOriginId`/`sameLifullId` le legano
    all'annuncio GIUSTO.
- **Merge**: vince SEMPRE il lato informato; della cieca si conservano telefono,
  `idsOrigine` e una voce in `assorbiti` (poi fusa in `fonti[]` e contata in
  `duplicati`). Copia difensiva: il JSON in ingresso non viene mutato.
- **Risultato** (build 10-11/12): unici 405 → **361**, duplicati 510 → **554**,
  selezionati 57 → **44** (BIG 15, SMA 24, MIC 6). Doppioni VERI tra i
  selezionati: **0** (erano 2 prima di R3-B). Residui con lato boilerplate: 7,
  tutti giustificati (nessun candidato stesso prezzo/mq, distanza >300 m, o
  `origini` dichiarate → lasciate al clustering esatto).
- **Test**: `test-dedup-origine.mjs` 53 OK / 0 FAIL (11 casi R3 + 4 R3-B),
  `test-dedup-ai.mjs` 10, `test-text-rules.mjs` 78/78. Suite verde.
- **Invariati**: il cluster conserva TUTTI i link in `fonti[]` (nessun annuncio
  perso, una riga per immobile); l'AI può solo unire; aste/NPL e affitti fuori
  dal dedup; COLLI separato (D15).

## D26 — Selezione per l'export e preferiti a stella sul sito (10/12/2026)

- **Contesto (richiesta utente 10/12)**: "per ogni elemento nel site permettere
  di selezionare gli elementi da esportare / per ogni elemento poter flaggare
  con stella piena come elementi preferiti".
- **Selezione per l'export (effimera)**: checkbox in testa a ogni riga
  (colonne di servizio `__sel`/`__pref` iniettate in `render()`, NON in
  `VIEWS.cols()`: non entrano nel CSV, non sono ordinabili e non vanno
  replicate in ogni vista). La selezione vive in `state.selected` (Set di id) e
  si azzera a cambio vista e a navigazione via hash: è uno strumento di
  sessione per decidere cosa esportare, non un dato. Toolbar `#sel-bar` con
  conteggio e ✕ di azzeramento; `#sel-all` seleziona solo le righe VISIBILI
  (filtri e ricerca inclusi) con stato indeterminato; `#btn-csv` cambia tooltip
  quando c'è una selezione attiva.
- **Export**: selezione non vuota → il CSV contiene SOLO le righe selezionate
  (intersecate con `currentRows()`, quindi rispettano filtri e ordinamento);
  selezione vuota → comportamento storico (intera vista filtrata e ordinata).
  Nome file con suffisso `-selezione`. Nuova colonna `Preferito` (S/vuoto)
  prima di `Portale`, anche nell'export completo.
- **Preferiti (★)**: registro persistente in `localStorage['radar-preferiti']`
  con la STESSA struttura e chiavi degli scarti (`portale:id` + fonti + URL
  normalizzato): riusa `window.RADAR_SCARTI` (`chiaviAd`, `isScartato`,
  `normalizeScarti`) così un preferito resta tale anche se l'immobile arriva
  deduplicato da più portali, e non servono test nuovi sul nucleo (parità
  ESM/UMD già coperta da `test-scarti.mjs`). Stella piena = preferito, vuota =
  non preferito; controlli su riga, dettaglio espanso e pannello Mappa
  (`bindDetailActions`). Vista dedicata "★ Preferiti" per GLOBAL e Colli
  (`COLLI_VIEWS`, hash condivisibile `#/<portale>/preferiti`) con colonna
  "Preferito il" e badge di conteggio nella nav; smarcando la stella dentro la
  vista la riga esce dalla lista.
- **Perché effimera la selezione e persistenti i preferiti**: la selezione
  dipende dal contesto dell'export (sessione di lavoro); il preferito è un
  giudizio che sopravvive ai rebuild, come lo scarto (D20) ma di segno opposto.
- **Bug emerso in verifica e corretto**: `currentRows()` chiamava `v.cols()`
  incondizionato; la vista `mappa` non ha `cols` (niente tabella) →
  `v.cols is not a function` al click sulla checkbox del pannello mappa. Ora
  `v.cols ? v.cols() : []` (senza colonne non c'è ordinamento da applicare).
- **Verifica**: Playwright headless sul sito buildato, 36 asserzioni verdi
  (checkbox/stella non aprono il dettaglio; selezione sopravvive a riordino e
  filtri; `#sel-all` sulle sole righe visibili; CSV selettivo con colonna
  `Preferito`; persistenza dopo reload; vista ★ Preferiti e hash Colli;
  pannello mappa; nessun errore JS). `node validate-site.mjs` OK e
  `test-scarti.mjs` 16/16. Resa visiva controllata su temi notte/chiaro e
  viewport mobile (390px): colonne di servizio da 30px, toolbar a capo.
- **Invariati**: scarti e loro test (D20); struttura del CSV senza selezione
  (solo la colonna `Preferito` in più); `core/scarti.mjs` e `core/scarti-core.js`
  non toccati.

## D27 — Soglia di raccolta mq: 40 → 20 m² su tutti i portali (11/12/2026)

**Richiesta utente**: "gestendo anche i MIC (monolocali) ora toglierei il fuori
target se < 40 mq. Applica".

- **Decisione**: il pre-filtro di raccolta "fuori target mq < 40" (nato quando
  esistevano solo BIG/SMA) scartava i monolocali 20-39 m² che ora sono il
  target MIC (D18: minSuperficie 20). Soglia di raccolta abbassata a **20 m²**
  ovunque; **non rimossa del tutto**: <20 m² resta fuori dai tre profili
  (minimo MIC) e il fail-closed sul dato authoritative si conserva. I 45 m²
  di BIG/SMA restano invariati e filtrati a valle (`core/filters.mjs`, D2).
- **Adapter con `MIN_MQ`/`MQ_MIN` 40 → 20** (costante + URL server-side dove
  interpolata): alfaeomega, cavallo, abitarebologna, ars, giacopini, gabetti,
  grimaldi, grandicase, millecase, livingin, kapitalre, mondore,
  reportimmobiliare, limmobiliare, professionecasa, immobiliaresanlazzaro,
  tempocasa, toscano, vivacasa, mitula, trovit, caasa.
- **Valori hardcoded 40 → 20**: tecnocasa (`min_surface`), trovacasa
  (`MqMin`), flatsearch (`surface_min`), casait e casadaprivato (reti
  client-side), bakeca
  (slug `mqcaseinvendita/20-0`), attico (`dimensione-20-...`), wikicasa (rete
  client-side card + `fuoriTargetMq` sul dettaglio), idealista
  (`dimensione_20`).
- **subito**: `szs=45` → `szs=20` (URL + probeChecks) e rete client-side
  `< 45` → `< 20`. Il szs=45 di D17 escludeva alla fonte l'intero segmento MIC.
- **mondore**: `min-area` è a preset (40+max-price → 0, bug verificato 22/11):
  il server passa da 30 a **10** (preset verificato), altrimenti i MIC 20-29 m²
  non arriverebbero mai alla rete client-side ≥20.
- **immobiliare.it**: `superficieMinima=45` → `20` (superset BIG/SMA/MIC).
- **core/runner.mjs**: messaggio scarto `fuoriTargetMq` aggiornato a "< 20".
- **NON toccato**: fronte Colli (`MQ_MIN=40` in `core/colli-config.mjs` e
  criterio hard in `applyColli`): dominio separato (D15/D24), MIC non si
  applica ai colli.
- **⚠️ Da verificare al primo run live** (token/valori non preset):
  idealista `dimensione_20`, attico `dimensione-20`, bakeca `20-0`.
  Semantica verificata (min parametrico), valore no: un 404/risultati
  inattesi si trattano fail-closed (D4), poi eventuale probe browser reale.
- **Effetto atteso**: più annunci raccolti per run (i 20-44 m² prima scartati
  alla fonte); i tetti prezzo e i criteri per profilo invariati, quindi
  l'aumento di selezionati riguarda solo MIC. Budget D4 invariato
  (≤200 annunci/portale/run, ≤40 pagine).
- `strategia.md` aggiornate con nota D27: subito, wikicasa, idealista, attico,
  bakeca; requisiti immobiliare.it (riga superficie minima).

### 2026-12-11 — Refactoring "catalogo unico + valutatore condiviso" (incrementi A-E, nessuna nuova policy)

Rifattorizzazione richiesta dal PO (prompt `Prompt_Qwen4_Max_Radar`): un solo
punto decisionale, valutazione progressiva, indice operativo. **Nessun cambio
di esito deliberato**: D27 resta la baseline di regressione.

- **A — baseline congelata**: 10 suite verdi + build offline replicabile
  (`build-site.mjs --out <tmp> --no-ledger`: 959 lordi → 379 unici, BIG 10 /
  SMA 18 / MIC 3, V3-Zone 15 valutati / 173 da verificare). Residui D27 corretti
  dove mancavano (remax `min-area 45→20` + minSuperficie 45, flatsearch
  superficieMinima 45→20, caasa superficieMinima 45→20, mitula refresh-links
  minSuperficie 45→20). Default `--min-poi` del runner 35→25 (`MIN_POI_RANK`),
  come build: raccolta e build non divergono più.
- **B — catalogo e reason codes**: `core/criteri.mjs` (~40 criteri: id, ambito,
  decisione, parametro, funzione, stadio, politica assente, test) +
  `core/reason-codes.mjs` (mappa le motivazioni testuali storiche in ID
  stabili, 0 non mappate sul dataset reale). `applyFilters`/`applyProfiles`
  espongono `reasonCodes`/`reasonCodesSma`/`reasonCodesMic` SENZA cambiare le
  stringhe `motivazione*` (formati consumatori preservati).
  `core/valutatore.mjs` `valuta()`: funzione pura, 4 stadi
  (card/dettaglio/enrich/build), esiti per profilo + `fattiRichiesti` per
  stadio + `esclusioniCerteCard`. `test-catalogo.mjs`: 221 OK (esistenza
  parametri/funzioni/test, parità col valutatore, confini 19/20/39/44/45 e
  tetti 160/150/130, 3 camere, bilocale convertibile, zero vs assente).
- **C — selezione progressiva**: `core/selezione.mjs` `uscitaCertaVendita`
  (ogni profilo deve avere ≥1 ragione PROVATA; 'coordinate non disponibili' e
  'camere non documentate' non sono certezze; affitti mai certi) +
  `splitPerEnrich`: gli esclusi certi saltano geocode/POI (contatore
  `enrichSaltati` nel summary), restano nel JSON e sono ri-profilati
  post-enrich. `test-selezione.mjs`: 13 OK con stub che CONTANO le chiamate
  (zero per escluso certo, chiamata necessaria per candidato possibile).
  `immobiliare.it/scrape.mjs`: rimossi ~150 righe di filtri legacy duplicati
  (PROFILES pre-D18 con monolocaleIsCamera=true, MIC a gate locali===1):
  ora delega a `coreApplyProfiles` preservando le opzioni CLI; `--help`
  aggiunto (prima un flag sconosciuto avviava un run LIVE).
- **D — un solo valutatore**: runner `profileAd` e build-site delegano a
  `valuta()` (stadio enrich/dettaglio in raccolta, build nel sito) con campi
  storici invariati + `reasonCodes` + `ad.valutazione{policyVersion,stadio,
  fattiRichiesti}`. REAPPLY non tocca più lo storico prezzi (un replay non è
  un fatto di mercato: nessun falso evento ribasso). `test-replay.mjs`: 33 OK
  su 618 annunci reali/8 portali (doppio replay identico, replay del replay
  invariato, raccolta↔build concordanti, legacy senza campi nuovi → stessi
  esiti + campi nuovi). `test-dedup-ponte.mjs`: 10 OK anti-ponte R3.
  Fix bug reale: `core/colli-filters.mjs` `Number(null)=0` faceva fallire il
  criterio mq "se nota" → guardia null/'' (mq assente = fail-open, D24).
- **E — confronto finale**: rebuild post nella stessa baseline offline +
  confronto ISOLATO (stesso dataset, stesso working tree: `valuta()` wrapper
  vs `applyProfiles` diretta su tutti i 959 annunci/36 portali): **0 differenze
  per immobile** — il refactoring preserva gli esiti. Il diff full-tree
  pre→post mostra invece variazioni NON attribuibili al refactoring: una
  sessione concorrente stava modificando `core/dedup.mjs` (bucket prefisso
  Lifull, veto tipologia da titolo), `core/lifull-history.mjs` (gate
  contaminazione mq-nel-testo) e `core/vision-apply.mjs` (discordanza
  planimetria vs portale, idealista 37536422) nelle stesse ore. Casi osservati
  e regola responsabile: mitula-IT-7260000775566719599 MIC Selezionato→Escluso
  (nuda proprietà D2, testo corretto recuperato dal gemello trovit 10/12 al
  posto del testo contaminato Fossato); caasa-1713060871 assorbito nel cluster
  mitula-IT-3330000789208292932 (dedup prefisso Lifull + pickWinner informato:
  il gemello documenta 1 camera, BIG decade). I fix D27/POI del refactoring
  toccano la RACCOLTA futura, non il replay del pool già raccolto.
- **Decisioni**: indice operativo normativo in testa al documento; clausole
  superate annotate IN LOCO con rimando alla fonte (D2 superset, D17
  monolocale, 08/12 "vince il testo"). Cronologia, casi reali e proposte
  scartate intatti. Proposta NON applicata: irrigidimento della prova
  'frazionabile' isolato nella convRe (comportamento storico preservato e
  coperto da test; richiede decisione esplicita del PO).
- **Pendenti live** (nessuna prova nuova): token D27 idealista/attico/bakeca
  da verificare al primo run (fail-closed D4 se inattesi).

## D28 ? Processo di ammissibilit? a test multipli + fix falsi positivi BIG/SMA/MIC (11/12/2026)

Il PO ha segnalato tre batch di falsi positivi (BIG: negozi/parrucchiera, fuori
provincia, ristrutturati, camere mal contate; SMA: ufficio accatastato,
ristrutturati, a reddito, Livergnano; MIC: tabaccheria, magazzino senza
abitabilit?, Castel San Pietro, locato fino al 2030, ristrutturati, annuncio
morto). Ogni annuncio passa ora una pipeline di test di ammissibilit?
(`applyFilters` ? `applyProfiles` ? `valuta()`), con motivazione e reason code
per ogni esclusione.

**Fix sulle regole di testo (`core/filters.mjs`):**
- `detectNonResidential`: cessione attivit?/vetrine/negozio/tabaccheria/
  ricevitoria/senza muri/licenze attive. Il feed caasa perde gli accenti
  ("cessione attivit"): pattern con [?a]? opzionale; headDesc estesa a 450
  caratteri per il boilerplate caasa (~200 char di intestazione).
- `detectImmobileLocato`: +sfratto/a reddito/gi? affittato/locato fino al
  ANNO/preamble "X S.r.l. propone". BUG corretto: `\b?` non matcha mai in JS
  senza flag u (? non ? word-char) ? rimosso il \b davanti alle vocali accentate.
- `detectStatoFlipInutile`: valuta il testo ANCHE quando lo stato ? popolato;
  +ristrutturato a nuovo/di recente ristrutturazione/oggetto di ristrutturazione/
  verr? consegnato rinnovato; "ristrutturato" nudo con lookbehind
  (?<!\bda\s)(?<!\bparzialmente\s) per non colpire "da ristrutturare".
- `cameraNonSeparataDaTesto`: openspace/open space ? 0 camere (il divano letto
  non ? una camera: idealista 37536422 dichiara 2 camere ma la planimetria ne
  mostra 1 ? DA VERIFICARE, poi escluso perch? locato).
- `provinciaFuoriDaTesto` + capoTesto "TROVO:" (cercacasa fuori provincia BO).
- `vendesiCantina` su descRaw (cantina Irnerio 81 m? accatastata C/2).

**Geografia (`core/geo.mjs`, `core/microzone.mjs`):**
- ZONE_ESCLUSE +Livergnano; LOCALITA_FUORI_MANO (coordinate 44.3249394,
  11.3313448, raggio 1.2 km) wired in applyFilters; livergnano nella lista
  nomi-che-bastano di zonaEsclusa (testo libero "borgo di Livergnano") e nei
  TOKEN_VIETATI delle microzone (D16: non pi? interrogabile).
- `comuneDaFrazione`: la frazione nota di un altro comune target corregge il
  comune sbagliato dell'aggregatore (mitula "Livergnano" dichiara Bologna ma
  ? Pianoro; Castel San Pietro Terme fuori zone).

**Vision planimetrie (`core/media-normalize.mjs`, `core/vision-tasks.mjs`):**
- /blur/ ? il CDN idealista delle planimetrie VERE (WEB_DETAIL-XL-L): rimosso
  da UNUSABLE_URL/isUnusable. Il task camere su idealista 37536422 ora gira
  (cache hit, 0 chiamate nuove): camere=1 fonte planimetria conf 0.95 ?
  "Camere discordanti: planimetria 1 vs portale 2".

**Recupero testo storico Lifull (`core/lifull-history.mjs`, NUOVO):**
- Le card cieche mitula/trovit (solo boilerplate) recuperano il testo dai
  gemelli Lifull (prefisso 12 cifre) nei run storici. Gate STRETTO prezzo ?5%
  mq ?2 (l'id trovit pu? essere RIASSEGNATO: Roveri 08/12 ? "Mameli" 139k) +
  guard mqNelTesto anti-contaminazione (run 08/12 23:24: trovit "50 m?" portava
  testo Fossato "15 m?" di altro annuncio). 138 recuperi (85 mitula + 53 trovit).
- Wired in build-site PRIMA dei profili: Roveri/CSP ora Escluso (comune reale
  Castel San Pietro Terme dal testo recuperato), Musiano Escluso (MONOLOCALE
  LOCATO dal gemello 22/11).

**Dedup (`core/dedup.mjs`):**
- sameLifullId: +prefisso 12 cifre gated (prezzo ?20%, mq ?4), verificato su
  386 coppie storiche (0 incompatibilit?).
- VETO tipologia-titolo: "Bilocale" vs "Monolocale" dichiarati dai portali =
  unit? diverse (Via del Milliario 158k/40mq/1cam Tempocasa ? Via Emilia
  Ponente 155k/40mq/0cam Elena Delsignore: il testo condivideva lessico da
  agenzia, containment 0.79/jaccard 0.51, e la "copia sostanziale" li fondeva).
  Il veto vale solo con tipologia esplicita su ENTRAMBI i titoli; i titoli-
  incipit "Descrizione ?" degli aggregatori non contano (Via Ercole Nani:
  idealista "Bilocale" ma testo "Monolocale soppalcato" = stesso annuncio).

**Ledger (`core/ledger.mjs`):**
- BUG chiavi ?2: newEntry non registrava le chiavi in idx ? il loop successivo
  le pusha di nuovo. Fix: idx.set subito dopo newEntry.
- Megacluster L000001 (2541 chiavi/1235 fonti, corruzione storica bug foto
  avatar) sciolto in singleton per fonte serie; rebuild ? 467 fusi naturali.
  1064 entries con chiavi duplicate ripulite. Ledger finale: 1851 voci, max 31
  chiavi, mediana 2. Backup in ledger.json.bak-l1.

**Origini-cache (`core/origini-cache.json`, build-site):**
- Badge ? link morto applicato dalla cache persistente anche senza carry-over,
  su TUTTE le fonti del cluster (Lemonia: verifica sul caasa, winner mitula).
  Registrata verifica manuale utente per caasa-1716071793 (Lemonia, morto).
  Regola 09/12 invariata: link morto = badge, MAI esclusione.

**Esiti finali (sito rigenerato):** GLOBAL 378 unici, BIG 9, SMA 18, MIC 2.
- idealista 37059289 (132k) RISPETTA la fascia SMA ?150k ? Selezionato SMA.
- idealista 34829903 resta MIC per regola 10/12 (monolocale senza camera
  separata, "ben diviso zona giorno/notte" senza camera murata). Il PO pu?
  chiedere override SMA.
- Lemonia MIC Selezionato CON badge ? (link morto, regola 09/12).
- Tutti gli altri casi segnalati: Esclusi con motivazione corretta.

**Test:** test-text-rules 107, test-qualita-dati 152, test-dedup-origine (+13
check Lifull/recupero/tipologia), test-microzone (42 microzone, Pianoro 7,
esclusioni 7), test-ledger 80, test-vision-tasks 56, test-sito-selezione 36.
Suite verde.

**Fix aggiuntivo (11/12, post-D28):** "bilocale attualmente accatastato come
cantina" (caasa 1715471587, 65k/50mq Bolognina) passava SMA perch? il pattern
`subject` di detectNonResidential riconosceva solo "accatastato come ufficio".
Esteso a cantina/magazzino/deposito/solaio/soffitta/laboratorio/negozio: l'unit?
accatastata come accessorio NON ? residenziale. SMA 18?17. Test +2 (109).
---

## D29 — Motivi di scarto con categoria: dal "perché" al filtro (14/12/2026)

**Richiesta utente.** «Quando scarto un annuncio devo avere modo di spiegare il
motivo in una textarea», e a fine giro usare «tutti i commenti sugli scartati
per affinare il filtro». Chiarimenti dati: la textarea serve su **entrambi** i
flussi (scarto del proprietario dal sito e scarto dell'agente in `/valutazione`),
deve essere **sempre visibile** accanto ad Accetta/Scarta, con **categorie
preimpostate + testo libero**; la raccolta va esposta sia come **pulsante di
export** nel sito sia come **comando** da riga di comando.

**Regola normativa.** Un motivo partecipa all'affinamento del filtro solo se ha
**almeno 12 caratteri** di testo (`MIN_TESTO_AFFINABILE`) **e almeno una
categoria che aiuta**. Restano fuori, senza perdere il dato:

- gli scarti **senza motivo** — l'annuncio resta nascosto: è memoria, non
  apprendimento;
- gli scarti **solo sulla convenienza** (`prezzo`, `aiuta: false`) — il prezzo
  dipende dal singolo annuncio, non da una regola da correggere;
- i motivi **sotto la soglia** di testo — «ok», «no», «-» non sono regole.

Le classi sono **mutuamente esclusive** e ordinate per primo anello mancante:
`senza-motivo` > `testo-corto` > `senza-categoria` > `solo-convenienza` >
`affinabile`. Senza questa precedenza un motivo senza testo risultava anche
«solo convenienza» e i conteggi del report si sovrapponevano.

**Categorie** (id stabile, mai rinominare; `aiuta: false` solo per `prezzo`):
`zona`, `indirizzo`, `stato`, `piano`, `tipo`, `vincoli`, `dati`, `duplicato`,
`contatto`, `prezzo`, `altro`.

**Dove vive la regola.** `core/motivi-scarto.mjs` (ESM) e il gemello UMD
`core/motivi-scarto-core.js` (`window.RADAR_MOTIVI`), con parità obbligatoria
verificata da `test-motivi-scarto.mjs` — stessa disciplina di D20 per gli
scarti. Il report vive in `core/motivi-report.mjs` (puro) ed è eseguito da
`scripts/motivi-scarto.mjs` (`npm run motivi`).

**Due fonti, un report.** Il registro del browser (`radar-scarti`, esportato in
JSON dalla vista Scarti) e le note dell'agente (`answers.note` +
`answers.note_tags` su D1). L'union deduplica per `(origine, chiave)`: lo stesso
annuncio giudicato dal proprietario e dall'agente resta **due giudizi
distinti**, mentre un export riscaricato non gonfia i numeri.

**Migrazione.** `migrations/0002_crm_note_tags.sql` aggiunge
`answers.note_tags TEXT NOT NULL DEFAULT '[]'` (array JSON di id categoria).
SQLite non ha `ADD COLUMN IF NOT EXISTS`: si applica una volta sola, con
`npm run crm:migrate:tags` (remoto) o `wrangler d1 execute … --local` (locale).
La colonna arriva con `SELECT *`: nessuna query per item è stata aggiunta e
`tally` non cambia.

**Cosa NON cambia.** Il registro `radar-scarti` resta la memoria dell'annuncio
(chiavi `portale:id` + fonti + URL, D20): un annuncio scartato senza motivo
continua a essere nascosto. Nessuna nuova route pubblica: la pagina agente
riceve l'array delle categorie **serializzato dal server**, perché il middleware
esenta solo `/v/<token>`, `/valutazione` e `/agent-api/*`.

**Collaudo (11/12/2026).** Il giro completo si fa **in produzione**
(`https://radar-flip.pages.dev`): notebook = admin, smartphone = agente, stesso
link https. Questo richiede `npm run crm:migrate:tags` (0002 sul D1 remoto) e
`npm run deploy -- --branch main` prima del test. Preflight automatico eseguito
sul campo (22 asserzioni verdi): gate 401, login admin, creazione richiesta,
link https `/v/<token>`, intro 200 senza password, riscatto monouso, 2 items
nello stato agente, agente respinto sulle API admin, risposta con nota+categorie,
chiusura, dettaglio admin con esiti e tag. La pagina intro mostra ora anche il
**titolo della richiesta** (prima leggeva solo `item_count`): `functions/v/[token].js`
seleziona `item_count, title` e `introPage` accetta `title`.
La prova in LAN resta possibile (`npm run cf:dev:lan`) ma non è più il percorso
di collaudo: su `http://` il cookie admin esiste solo grazie al fix `Secure`
condizionale descritto in D13.

## D30 — Stato «visitato»: terzo registro locale (14/12/2026)

> **Nota (13/12/2026)**: la **vista** «Visitati» di questa decisione è stata
> **rimossa** (vedi **D49**). Il registro marks `visitato` resta identico e
> continua a servire al runner (D38) e al pulsante 🏠, ma gli immobili visti si
> guardano nella vista **Pipeline** col filtro Fase «Visitato»: nessuna voce di
> navigazione separata, nessun toggle «mostra visitati».

**Richiesta utente.** «Vi è anche la possibilità di promuovere gli annunci a
stato visitato per non doverli rivedere in gioco?» Il visitato non è un
rifiuto e non è un preferito: è memoria operativa (ci sono già stato, non
serve rivalutarlo a ogni run) senza perdere l'annuncio.

**Perché un terzo registro e non un riuso degli scarti.** Gli scarti alimentano
il report di affinamento (D29): se un visitato entrasse in `radar-scarti`
inquinerebbe i conteggi `affinabile`/`solo-convenienza` e imporrebbe un motivo
che non esiste. I preferiti (`radar-preferiti`, D26) non nascondono nulla.
Serve quindi un registro gemello con la stessa struttura di chiavi:

| Registro | Nasconde | Motivo | Alimenta il filtro |
|---|---|---|---|
| `radar-scarti` | sì | necessario per affinare | sì (D29) |
| `radar-preferiti` | no | non previsto | no |
| `radar-visitati` | sì | non previsto | no |

**Chiavi condivise, semantica distinta.** `core/scarti.mjs` e
`core/scarti-core.js` espongono ora `isMarcato(a, registro)`, alias neutro di
`isScartato`: le chiavi (`portale:id` + tutte le `fonti` + URL normalizzato)
sopravvivono ai rebuild e al dedup cross-portale, ma il significato resta del
registro che si interroga. Un immobile presente su più portali risulta visitato
anche se lo stesso annuncio arriva da un'altra fonte.

**Comportamento nel sito.** Terza colonna di servizio 🏠 in tabella
(`td.svc`, esclusa dal sort e dal CSV come `__sel`/`__pref`), box nel dettaglio
(riga espansa e pannello Mappa) con «🏠 Segna come visitato» / «🏠 Visitato»,
vista dedicata `#/global/visitati` e `#/colli/visitati` (colonna «Visitato il»
+ «↩ Rimetti in gioco»), toggle «mostra visitati» in topbar gemello di «mostra
scarti», nota nel contatore. L'export CSV aggiunge la colonna `Visitato`
(valore `S`) dopo `Preferito`, senza spostare le altre.

**Regola di visibilità.** `notNascosto = notScartato && notVisitato`; la vista
Scarti ignora i visitati (un annuncio scartato resta visibile lì anche se
marcato visitato), la vista Visitati ignora gli scarti. Nessuna delle due liste
nasconde l'altra: i registri sono indipendenti.

**Cosa NON cambia.** Nessun dato di portale, nessun filtro di selezione, nessuna
route Cloudflare, nessuna migrazione D1. Il registro vive solo nel browser
(localStorage) come scarti e preferiti: non è sincronizzato tra dispositivi.

**Collaudo.** `test-scarti.mjs` (18 test, `isMarcato` ESM+UMD gemelli),
`test-sito-selezione.mjs` (38 test, terza colonna `__vis` + colonna CSV
`Visitato`) e il nuovo `test-sito-visitati.mjs` (38 test: marcatura dalla riga
senza aprire il dettaglio, uscita dalle liste operative, toggle, vista dedicata,
ripristino, persistenza dopo reload, nessun errore JS). Tutti verdi.
## D31 — «Invia in valutazione»: errore HTTP 405 spiegato e aggiunta in blocco (15/12/2026)

**Sintomo riportato.** Nella modale «Invia in valutazione» la pressione di
«Crea link (8)» restituiva «Creazione non riuscita (HTTP 405)», più la richiesta
di poter selezionare tutti gli immobili invece di uno per volta.

**Diagnosi.** 405 non viene da nessuna route CRM: `functions/api/crm/requests.js`
accetta GET e POST e risponde 400/401/413, mai 405. Il 405 arrivava dal server
statico. La modale chiama `/api/crm/requests` in relativo, quindi:
`http://127.0.0.1:5500/site/index.html` (Live Server di VS Code) serve solo file
e risponde 405 a ogni POST (`/api/*` non esiste); il worker locale
(`npm run cf:dev` → `http://127.0.0.1:8789`, `functions/` + D1 locale) risponde
200 con `url` e messaggio WhatsApp. Verificato con `Invoke-WebRequest` su
entrambi i server, stesso payload. Non è un bug del CRM né dei dati.

**Fix lato UI, non lato server.** Il server resta com'è; il client spiega
l'ambiente. `crmErrorText(res, action)` distingue tre casi:
`netError` (fetch fallito, server spento) → «avvia il worker locale con
`npm run cf:dev`»; 404/405 → «questa pagina non espone le API /api/crm: è un
server solo statico»; altrimenti il messaggio del server. Usato da creazione,
riemissione/revoca e caricamento elenco. `crmFetch` non lascia più uscire
un'eccezione non gestita: il fallimento di rete diventa `{ netError: true }`.

**Aggiunta in blocco.** Nella modale:
- pulsante «＋ Aggiungi tutte le righe della vista (N)» che accoda le righe della
  vista corrente (`currentRows()`, quindi filtri, ricerca e ordinamento inclusi)
  non ancora presenti, conservando titolo e destinatario già digitati;
- checkbox per riga: deselezionare non rimuove la riga ma la esclude dall'invio
  (`it.off`), quindi un errore si annulla senza ricostruire l'elenco. La riga
  esclusa resta visibile, attenuata e barrata;
- «seleziona tutte» con stato `indeterminate` sincronizzato;
- la CTA segue le righe incluse (`Crea link (n)`), non il totale, e a zero è
  disabilitata con avviso «spunta almeno una riga».

**Tetto 60, allineato al server.** `CRM_MAX_ITEMS = 60` lato client rispecchia
`MAX_ITEMS` in `core/crm.mjs`: il pulsante si ferma a 60 e avvisa, invece di
lasciar costruire un payload che il server troncherebbe (o rifiuterebbe a
`readJson(400_000)`: la vista GLOBAL sono 490 annunci, ≈ 439 KB).

**Cosa NON cambia.** Nessuna route, nessun limite server, nessuna migrazione D1,
nessun dato di portale. Live Server resta un'anteprima solo statica: per usare il
CRM serve `npm run cf:dev`.

**Collaudo.** `test-sito-selezione.mjs` passa da 38 a 51 test (modale: checkbox
per riga, «seleziona tutte» nei due versi, aggiunta in blocco con titolo
conservato e tetto 60, messaggio d'errore con l'indicazione del worker locale,
CTA che torna cliccabile). `npm run test:sito` 51+38 verdi,
`test-crm.mjs` 28 verdi, `test-crm-e2e.mjs` 25 verdi su worker locale.

**Aggiornamento (stesso giorno).** Il messaggio include ora anche un link
«Apri questa vista sul worker locale →» che riapre lo stesso hash (vista, filtri
e ricerca inclusi) su `http://127.0.0.1:8789/`, dove le API esistono: dall'anteprima
Live Server si passa al worker con un clic, senza ricopiare l'URL a mano.
`crmShowError` lo mostra solo fuori dal worker (su `file://` apre una scheda,
su Live Server una nuova origine con login). Test di selezione: 52 verdi.

## D32 — Scarto diretto dalla riga: quarta colonna di servizio 🗑 (15/12/2026)

**Richiesta utente.** «Da queste viste devo poter scartare anch'io prima»:
dalle liste operative (BIG/SMA/…) lo scarto richiedeva di aprire il dettaglio
dell'annuncio; ora si scarta prima, senza entrare nel dettaglio, con lo stesso
flusso motivo+categorie dell'agente.

**Quarta colonna di servizio.** Accanto a ☑ (selezione), ★ (preferiti) e 🏠
(visitati) ogni riga ha 🗑: apre la modale motivo esistente (`apriMotivoScarto`,
D29) senza aprire il dettaglio. Conferma → `scartaAd` con testo e categorie,
la riga esce dalle liste operative, badge nav e contatore si aggiornano.
Nella vista Scarti (e con «mostra scarti» attivo) lo stesso bottone è in stato
`on` e diventa **ripristina** (`data-ripristina`): la colonna «↩ Ripristina»
dedicata della vista Scarti è rimossa, il gesto è unico in tutte le viste.
`__scarta` è esclusa da sort e CSV come le altre colonne di servizio.

**Bug corretto nel passaggio.** Il listener della riga (`tr`) precede la
delegation sul `tbody` nel bubbling: uno `stopPropagation` nel gestore del
bottone arrivava troppo tardi e il click su 🗑 apriva anche il dettaglio. Ora
il listener della riga ignora i click dentro `td.svc` (vale per tutte e
quattro le celle di servizio) e la delegation sul tbody resta sincrona fino
allo stop, con la parte async separata.

**Cosa NON cambia.** Registro `radar-scarti`, chiavi condivise (D29/D30),
modale motivo, affinamento, export motivi JSON, pannello Mappa e dettaglio
(escono dalle stesse funzioni). Nessun dato di portale, nessuna route.

**Collaudo.** `test-sito-selezione.mjs` passa da 52 a 60 test (quarta colonna,
🗑 apre la modale senza dettaglio, annulla non scrive, conferma scrive il
registro e aggiorna il badge, vista Scarti con 🗑-ripristina, ripristino che
svuota il registro e riporta la riga in BIG). `test-sito-visitati.mjs` 38,
`test-scarti.mjs` 18, `test-motivi-scarto.mjs` 18: tutti verdi.
Deploy in produzione verificato (branch main).

## D33 — Registri azioni su D1: localStorage solo per la UI (15/12/2026)

**Decisione utente.** «Le azioni vanno persistite su DB. LocalStorage solo per
info che riguardano la UI.» Scarti 🗑, preferiti ★ e visitati 🏠 passano dal
localStorage del singolo browser a D1 (binding `CRM_DB` esistente): un'azione
fatta dal PC vale dal telefono e da qualunque origine, e sopravvive a ogni scan.

**Schema.** `migrations/0003_marks.sql`: tabella `marks (kind, k, motivo,
categorie, data, url, titolo, updated_at)`, PK `(kind, k)`. Una riga per chiave
`portale:id` (annuncio + tutte le fonti dedup), identico al vecchio registro:
il match lato client resta `RADAR_SCARTI.isScartato/isMarcato`, invariato.
`kind` ∈ {scarto, preferito, visitato}; il prefisso del kind tiene i registri
indipendenti sulla stessa chiave.

**API.** `/api/marks` (GET tutti i registri; POST con `op: save | delete |
migrate`), dietro il gate password esistente: nessuna modifica all'autenticazione.
`core/marks-db.mjs` valida kind, forma della chiave, lunghezze; upsert via batch;
delete anche per URL normalizzato (annuncio rientrato con id diverso).

**Client.** `app.js`: i tre registri si caricano da `/api/marks` all'avvio
(`loadMarks`, poi re-render); ogni mutazione aggiorna la memoria, scrive la
cache locale e accoda la scrittura al server (`marksPush`, coda seriale: niente
corse tra toggle ravvicinati). Cache con nuove chiavi `radar-cache-*`: NON è la
fonte di verità, serve solo offline. Se una scrittura fallisce, banner discreto
«Azioni non sincronizzate» con «Riprova» (rilegge dal server e riallinea).

**Migrazione one-shot.** Al primo caricamento con server disponibile, le
vecchie chiavi `radar-scarti/preferiti/visitati` vengono importate con
`op:'migrate'` (INSERT … ON CONFLICT DO NOTHING: il server non si fa
sovrascrivere dal locale), poi rimosse dal browser; flag
`radar-marks-migrated` evita reimport. I vecchi scarti/visitati/preferiti
dell'utente non vanno persi.

**Resta in localStorage (UI).** Nav aperta/chiusa, ultima vista, larghezza
chat, tema/font (theme.js/font.js), selezione export (in memoria). Nient'altro.

**Collaudo.** Nuovo `test-marks.mjs` (12, node:sqlite sulle migrazioni reali),
nuovo `test-marks-e2e.mjs` (5: gate 401, save/delete, op/kind ignoti 400,
delete per URL, migrazione one-shot col browser e niente reimport).
`test-sito-selezione.mjs` (62) e `test-sito-visitati.mjs` (38) ora girano sul
worker locale con login e scritture reali, incluso il cross-browser: secondo
context senza cache locale vede lo scarto del primo, e viceversa sul ripristino.
CRM (28+25), scarti (18), motivi (18): invariati, tutti verdi.
Migrazione applicata a D1 locale e remoto; deploy produzione verificato.

## D34 — Selezione multi-vista: SMA + MIC in un unico invio (15/12/2026)

**Richiesta utente.** «Se seleziono tutti in SMA e poi mi sposto in MIC perdo
la selezione SMA. Si può mantenere nel site?» — revisione esplicita della
scelta precedente (la selezione si azzerava al cambio vista).

**Comportamento.** La selezione (☑) ora vive tra le viste dello stesso fronte:
selezioni i Selezionati in SMA, passi a MIC, selezioni anche lì → il pulsante
«📤 Invia in valutazione (41)» e il CSV usano TUTTE le selezionate, anche quelle
fuori dalla vista corrente. Si azzera solo con la ✕ della toolbar o cambiando
fronte (GLOBAL ↔ Colli). Il contatore dichiara la composizione:
«41 selezionati (25 qui, 16 in altre viste)».

**Implementazione.** `selectedAdsAll()` risolve le selezionate sul pool completo
del fronte (`D.global.ads` / `D.colli.ads`), non su `currentRows()`: il modale
(`crmItemsFromSelection`) e il CSV (`exportRows`) esportano l'insieme completo;
`crmItemsFromRows` attinge al pool completo per non perdere le righe fuori vista.
`clearSelection` resta solo su ✕ e cambio fronte (sidebar e `applyHash`).
La selezione resta effimera (in memoria): un reload riparte vuoto, come prima.

**Cosa NON cambia.** Il bulk-add del modale aggiunge le righe della vista
corrente; tetto 60 per richiesta; idempotenza; nessuna route né migrazione.

**Collaudo.** `test-sito-selezione.mjs` passa da 62 a 67 test: SMA→MIC conserva
la selezione, toolbar con «in altre viste», pulsante invio col totale, modale
con SMA+MIC anche fuori vista, CSV multi-vista, ✕ che azzera tutto.
Visitati 38 invariato. Deploy produzione verificato.

## D35 — Pulsante «🔗 Apri annunci»: gli originali dei portali in nuove schede (15/12/2026)

**Richiesta utente.** «Aggiungi un pulsante, apri selezionati in nuove schede
(chrome)» — chiarito: gli **annunci originali** sui portali, non le schede del sito.
Segue segnalazione: «apre solo 1 annuncio anche se + selezionati. È chrome che
blocca?» — sì: Chrome senza permesso apre **un popup per gesto utente** e blocca
gli altri (sondato: anche l'ancora `a.click()` viene bloccata, e `window.open`
con `'noopener'` restituisce sempre `null` per spec, quindi inutilizzabile per
rilevare il blocco).

**Comportamento.** Nuovo pulsante `#btn-open-ads` nella toolbar, tra CSV e
Invia in valutazione. Stessa regola del CSV (D34): apre gli annunci delle righe
**selezionate** (anche di altre viste dello stesso fronte); senza selezione,
quelli della **vista corrente**. L'URL aperto è `urlOrigine || url` (il link
del portale), deduplicato, solo http(s), **una scheda per annuncio**.

**Aperture e popup-blocker.** `window.open(u, '_blank')` **senza** `noopener`
(il ritorno `WindowProxy`/`null` distingue apertura riuscita da bloccata), poi
`win.opener = null` per la stessa sicurezza. Il loop **si ferma al primo
blocco**: il cursore avanza solo delle schede davvero aperte. Se qualcosa è
stato bloccato appare un toast (`#ads-toast`, grafica del banner sync) con la
procedura: icona «popup bloccato» nella barra indirizzi → **Consenti sempre i
popup da questo sito** → ripremere 🔗 apre le rimanenti. Col permesso concesso
Chrome apre tutto il batch in un clic (tetto `OPEN_ADS_MAX` = 25; testo
«Aperte X/Y — next N»; a giro completo riparte). Nessuna scrittura: apertura
sola, non marca «visitato».

**Collaudo.** `test-sito-selezione.mjs` 67 → 73: popup reali del context (2
selezionate → 2 schede, URL http del portale) + sezione con stub `window.open`
per-gesto: 1ª apertura ok e stop, toast con istruzioni, cursore che riprende al
2° clic, tutte le rimanenti col permesso. Visitati 38 invariato. Deploy
produzione verificato.

## D36 — Match per URL degli scarti: esclusi i redirect di tracciamento (15/12/2026)

**Segnalazione utente.** «Ricordo distintamente di aver scartato degli annunci ma
vedo la lista scartati vuota.» Due cause distinte, entrambe reali:

1. **Origine della navigazione.** Gli scarti vivono su D1 remoto (13 righe
   `kind='scarto'`): il worker locale (`wrangler pages dev`, 8789) ha D1 locale
   vuoto (0 righe) e Live Server (5500) serve solo file statici, quindi
   `/api/marks` risponde 404. Navigando in locale la vista Scarti è vuota
   (resta solo l'eventuale cache offline). In produzione le righe ci sono.
2. **Bug di match per URL (grave, direzione opposta).** Con i dati del run
   11/12 (490 annunci unici) la vista Scarti mostrava **269 righe** per 13 voci
   di registro: due voci con URL di tracciamento — `caasa:caasa-1712377456`
   (`https://www.caasa.it/ClickTag?id=…`) e `mitula:mitula-IT-7930000793701050079`
   (`https://clk.thribee.com/click?brand=…`) — ne marcavano rispettivamente
   **164 e 174** quasi tutte per URL.

**Causa radice.** `normUrl()` scarta la query (`split(/[?#]/)[0]`): per i
redirect di tracciamento la query è **l'unica** parte che distingue un annuncio
dall'altro, quindi tutte quelle URL collassano sullo stesso path generico
(`/clicktag`, `/click`). Gli annunci aggregati multi-portale hanno in `fonti[]`
proprio voci mitula/caasa con URL di redirect → `isScartato` (match per URL)
marcava quasi l'intero parco annunci. Misura sui dati reali: 879 URL
normalizzate distinte, di cui esattamente **2 ambigue** (174 e 164 annunci);
dopo il filtro, 877 URL e **0 ambigue**.

**Regola introdotta.** Nuova funzione condivisa `urlConfrontabile(u)`
(`core/scarti.mjs` + gemello `core/scarti-core.js`): normalizza come `normUrl`
poi decide se l'URL è adatta al confronto. `≥2` segmenti di path → percorso
reale, confrontabile; **1 segmento** → confrontabile solo se contiene un ID
numerico di almeno 6 cifre (tiene `attico.it/immobile-…-55368889`,
`toscano.it/1254967-appartamento-…`); non http(s) o non parsabile → `''`.
Nessuna whitelist di domini (regola strutturale, non elenco da mantenere) e
nessun uso di `new URL` (indisponibile nei contesti `vm` dei test ESM/UMD).

**Punti allineati.** `isScartato` (match per URL), nuova `voceMarcato(a,
registro)` — unica ricerca condivisa che restituisce `{chiave, entry}` e
sostituisce la copia locale nel sito (`voceScarto`) —, i ripristini per URL di
scarti/preferiti/visitati in `site-src/app.js`, e `core/marks-db.mjs`
(`normalizeMark` salva `urlConfrontabile`, `deleteMark` cancella per URL solo se
confrontabile). Il match per **chiave** `portale:id` (principale + fonti) resta
la via primaria ed è invariato: le 13 voci di registro continuano a funzionare,
comprese le due con URL tracker.

**Effetto misurato.** Vista Scarti **269 → 9 righe** (11 voci per chiave su
annunci presenti + 1 per URL reale; le altre 2 voci puntano ad annunci usciti
dal run). Nessuna pulizia dati necessaria su D1: le voci spurie non esistono,
erano falsi positivi di match.

**Conteggi coerenti.** Il badge nav 🗑 contava le **chiavi** di registro (13 per
9 annunci: un annuncio multi-portale scrive una chiave per fonte) e quindi
dopo il fix non coincideva più con le righe della vista. Introdotto
`scartiCountFor(portalId)` sullo stesso criterio già usato da
`visitatiCountFor`/`prefCountFor` (annunci realmente presenti nei dati);
`scartiCount()` = somma dei fronti con fallback alle chiavi se i dati non sono
caricati. Il badge della vista Scarti usa il pool GLOBAL, esattamente come la
lista.

**Collaudo.** `test-scarti.mjs` 18 → **24** (`urlConfrontabile`: tracker
esclusi / URL reali mantenute / 1 segmento con ID; `isScartato` con entry
tracker che non marca altri annunci né fonti con ClickTag diverso; `voceMarcato`
per chiave, per URL, tracker e registri vuoti — tutti doppi ESM+UMD).
Invariate: `test-marks.mjs` 12, `test-marks-e2e.mjs` 5, `test-crm.mjs` 28,
`test-motivi-scarto.mjs` 18, `test-motivi-report.mjs` 8,
`test-sito-selezione.mjs` 73, `test-sito-visitati.mjs` 38.

## D37 — Due ambienti (produzione/sviluppo) + scarti dell'agente unificati (12/12/2026)

**Richiesta utente.** «Duplica il database/filesystem su cloudflare creando un
ambiente di staging e la versione localhost deve sempre essere collegata a
quello eliminando disallineamenti dovuti alla gestione locale. Avremo quindi
2 ambienti: produzione e sviluppo.» Nomi confermati: `radar-flip` (produzione)
e `radar-flip-dev` (sviluppo). Segnalazione collegata: «vedo solo 9 scarti
manuali ma tra me e Francesco ne abbiamo scartati molti di più» — erano i
**17 scarti di Francesco nelle valutazioni** (`answers.esito='scarta'`), mai
riversati nel registro marks. Scelta utente: integrazione **automatica**,
preservando la nota come motivo e l'attribuzione all'agente immobiliare.

### Ambiente di sviluppo

- **D1 `radar-crm-dev`** (`ec919642-0940-4e88-8ff2-8322036c33e7`, EEUR):
  clone completo della produzione via `wrangler d1 export` + import
  (6 requests, 86 items, 24 answers, 6 invites, 3 sessioni, 13 marks).
- **Pages `radar-flip-dev`** (production branch `main`):
  https://radar-flip-dev.pages.dev — stesso bundle `dist-cf`, secrets
  CHAT_PASSWORD/AI_API_KEY impostati da `.dev.vars` (mai in chat/repo).
- **Localhost sempre remoto**: `npm run dev` (`scripts/dev.mjs`) avvia
  `wrangler pages dev dist-cf` col binding `CRM_DB → radar-crm-dev` e
  **`remote = true`** (sondato: wrangler 4.168 mostra «D1 Database remote»
  e stabilisce la connessione remota). Il D1 locale non si usa più: PC,
  telefono e `radar-flip-dev.pages.dev` vedono tutti lo stesso registro.
- **Swap del toml**: `wrangler pages dev` non accetta `--env` né `--config`
  custom (verificato nel bundle wrangler). `scripts/dev.mjs` e
  `scripts/deploy.mjs --dev` scambiano `wrangler.toml` con
  `wrangler.dev.toml` solo per la durata del processo, con backup
  `wrangler.prod.toml` (gitignored), ripristino su exit/SIGINT/SIGTERM/
  uncaughtException e **guardia anti-doppio-swap** (se il toml è già dev si
  recupera dal backup o ci si ferma: un deploy prod col toml dev finirebbe
  sul progetto sbagliato). La guardia guarda la riga `database_name`, non i
    commenti, e vale **anche sul backup**: uno swap partito dal toml già dev
    scriveva il dev in `wrangler.prod.toml` e il deploy di produzione
    successivo pubblicava su `radar-flip-dev` (incidente 13/12, collaudo in
    `test-deploy-guard.mjs`).
- **Comandi**: `npm run dev` (build + server 8789), `npm run deploy`
  (produzione), `npm run deploy:dev` (sviluppo, forza `--branch main`),
  `node scripts/d1-migrate.mjs [--dev]` (migrazioni 0001…0004, riconosce le
  ALTER già applicate), `node scripts/import-agent-scarti.mjs [--dev] [--dry]`.
- I test UI (`test-sito-*`) ora fanno **snapshot → azzeramento → ripristino**
  dei registri: il D1 dev è condiviso e i dati reali non vanno distrutti.

### Ponte valutazione → scarti (origine)

- **Migrazione 0004**: `marks.origine TEXT NOT NULL DEFAULT 'manuale'`
  (`'manuale'` = 🗑 dal sito, `'agente'` = esito scarta di una valutazione).
- **Automatico**: `saveAnswer` (core/crm-db.mjs) dopo ogni risposta chiama
  `syncAgentScarto`: esito `scarta` → upsert marks `origine='agente'` con
  **la nota dell'agente come motivo** (senza nota: «Scartato dall'agente
  <destinatario> (valutazione senza nota)»), categorie dalle note_tags
  (fallback `altro`), data della risposta, url/titolo dell'item congelato.
  Cambio esito (accetta/null) → `deleteMark(..., origine='agente')`: rimuove
  solo le righe agente, **mai i manuali**. Chiave = `portale:id` dell'item
  (le sources congelate non riportano gli id delle altre fonti).
- **Backfill**: i 17 scarti esistenti di Francesco importati su produzione e
  dev con `scripts/import-agent-scarti.mjs` (salta le chiavi già manuali).
- **API**: `deleteMark` accetta `origine` opzionale; `/api/marks` op delete
  la inoltra. `normalizeMark`/`toEntry`/`normalizeScarti` (ESM+UMD)
  preservano il campo.
- **UI**: vista rinominata «Scarti» (non più «manuali»); badge **🤝 agente**
  nella colonna Motivo e nell'editor del dettaglio, 🗑🤝 sulla riga con
  tooltip dedicato; conteggio = annunci (D36). Le note di Francesco sono
  ora visibili come motivi («piano terra con soffitti bassi…», «torretta su
  3 piani, scomodissima», …).

**Effetto misurato.** Produzione: vista Scarti **9 → 26 righe** (9 manuali +
17 dell'agente), badge 26, 17 righe col badge 🤝. Dev identico (26/17).
Localhost: 30 chiavi di registro (13 manuali + 17 agente) lette dal D1 dev
remoto.

**Collaudo.** `test-crm.mjs` 28 → **32** (ponte: scarta→marks con nota e
categorie, senza nota cita l'agente, cambio esito rimuove solo l'agente,
ripristino manuale vince). `test-marks.mjs` 12 → **14** (origine default/
preservata/ignota→manuale; delete filtrato per origine). `test-marks-e2e.mjs`
5 → **6** sul dev remoto (origine round-trip + delete selettivo). Nuovo
`test-sito-scarti-agente.mjs` **14 ok** (UI: riga esce dalle liste, badge e
nota in vista Scarti, editor, ripristino, delete selettivo, snapshot
ripristinato). Invariate: selezione 73, visitati 38, scarti 24, motivi 18+8.
Deploy produzione `a0570df6` e dev `9b95dafa` verificati via browser.

## D38 — Registri macchina su D1 dev + ponte marks ↔ raccolta (12/12/2026)

**Decisione PO**: niente più basi di dati JSON locali per lo stato macchina;
i registri vivono su **D1 dev** (`radar-crm-dev`), come i marks/CRM. Gli
output di raccolta dei portali (annunci JSON, run-summary, report) restano
file: sono prodotti del run, non stato condiviso.

### Migrazione 0007 — tre tabelle

- **`registry`**: KV `(store, k) → v JSON`. Store: `vision`, `decision`,
  `dedup_ai`, `ai_cache`, `residui`, `lead_verifiche`, `affitti_vision`,
  `prezzi_storico`, `settings`, `run_reports`. Scritture differite a batch
  (`core/registry-store.mjs`: chunk 48 KB, ≤10 stmt/batch), letture paginate.
- **`blobs`**: valori troppo grandi per una riga (ledger ~4 MB): chunk
  ~512 KB con `seq`, riassemblati in ordine (`core/ledger-store.mjs`).
- **`sync_jobs`**: stato del job «Aggiorna dev da prod» della sezione Admin,
  sul DB di destinazione (dev), letto in polling dalla UI.

### Trasporto e prestazioni (vincoli misurati, non scelti)

- Senza `CLOUDFLARE_API_TOKEN` il trasporto è la CLI wrangler
  (`core/d1-api.mjs`): una chiamata ~4-5 s. Le SELECT via `--file` non
  restituiscono righe in modo affidabile → **`selectPaginata`**
  (LIMIT/OFFSET; page size per store: blobs 1, registry 60, altre 200).
- **D40 — Token REST via `.env`**: `core/d1-api.mjs` carica al primo import
  un `.env` nella root (gitignored) in formato `KEY=VALUE`; le variabili già
  in ambiente vincono. Per crearlo: Cloudflare Dashboard → My Profile →
  API Tokens → *Create Token* → permesso **Account / D1 / Edit** (account
  del progetto) → copiare il token in `.env` come
  `CLOUDFLARE_API_TOKEN=…`. Con REST ogni chiamata è ~100 ms invece di
  ~4-5 s: build, import e sync diventano ~50× più veloci. Il token non è
  mai loggato né committato; senza `.env` il fallback CLI resta identico.
- Scritture massive: **`core/d1-bulk.mjs`** (fino a 500 stmt / 4 MB per file
  SQL, una chiamata wrangler). Upsert idempotenti → retry del blocco innocuo.
- Lo storico prezzi si legge **una volta per processo**:
  `loadAllPriceHistoriesD1` (`core/history-store.mjs`) e cache in-process nel
  runner (`core/price-cache.mjs`, flush ogni 15 save + flush finale in
  `finally`/REAPPLY/VERIFY). Le 38 letture per-portale rendevano la build
  inutilizzabile (>35 min); con la lettura unica la build torna a minuti.
- Import una tantum: `npm run registri:import` (bulk; dry-run senza
  scritture). Eseguito su dev: vision 1857, decision 1820, dedup 32,
  ai_cache 4792, residui 39, lead 3, ledger 1904, affitti 22, prezzi ~3300
  serie su 38 portali. I 23 JSON legacy rinominati `*.bak-d1` (gitignored),
  riletti **in sola lettura** come fallback se lo store D1 è vuoto — nessun
  import implicito durante build/dry-run.

### Ponte marks → runner/vision/decision (il radar conosce i giudizi umani)

- **`core/marks-snapshot.mjs`**: snapshot dei marks via API
  (`fetchMarksSnapshot`, fail-open: se l'API non risponde il run prosegue
  senza filtro). Env di default **prod** (`RADAR_MARKS_ENV` per
  vision/decision, `--marks-env` per il runner): i giudizi umani del PO
  stanno in produzione; i registri macchina in dev (`RADAR_REGISTRY_ENV`).
- **`decisioneCard`** per ogni card in listing: `skip` se scartato/visitato
  (mai riscaricare un dettaglio già giudicato), `riapri` se scarto con
  categoria `prezzo` e ribasso osservato **≥ soglia** (default 10%,
  `settings.riaperturaRibassoPct`), altrimenti `scarica`. `riapri` =
  download + rimozione del mark scarto + voce nel ledger dei ribassati con
  `deltaOggi {da,a,pct}`. Interruttore generale `settings.skipMarcatiAttivo`.
- `vision-run.mjs` filtra i candidates, `decision-pilot.mjs` filtra il pool
  prima di stateKey/todo: gli annunci già giudicati non consumano budget AI.
  Dry-run reale: 30 marcati esclusi dal pool decision.

### Migrazione 0005 — `marks.prezzo` + kind `accettato`

- Ogni scarto congela il **prezzo al momento dello scarto** (`prezzo`
  INTEGER): è il riferimento della riapertura automatica. Il sito lo passa
  in `scartaAd`; i marks legacy senza prezzo non riaprono mai da soli
  (riattivazione manuale sempre possibile).
- Kind **`accettato`**: ponte simmetrico a D37. Esito `accetta` dell'agente
  → `syncAgentAccettato` upsert marks `origine='agente'`, `kind='accettato'`
  con prezzo; cambio esito rimuove solo le righe agente. Nel sito gli
  accettati **non spariscono**: badge 🤝 approvato, registro dedicato e
  box «Accettato dall'agente» nel dettaglio. Backfill:
  `scripts/import-agent-accettati.mjs` (7 chiavi prod + 7 dev).
- **Riattivazione manuale** (punto 7 PO): pulsante «Riattiva» nella vista
  Scarti per gli scarti d'agente — il mark si rimuove, l'annuncio rientra.

### Settings globali (`core/settings.mjs`)

Store `settings` su D1, lettura fail-open coi DEFAULT nel codice:
`riaperturaRibassoPct` 10, `visionMaxMinutes`/`visionMaxAds`/`decisionMaxAds`
0 (nessun limite extra), `portaliDisabilitati` [], `snapshotRetention` 7,
`skipMarcatiAttivo` true. `run-all.mjs` passa i budget alle fasi AI. Sono
parametrizzazioni operative, mai criteri immobiliari (D28 invariata).

## D39 — Pipeline post-selezione + sezione Admin + vista «Oggi prima» (12/12/2026)

### Migrazione 0006 — tabella `pipeline`

Una riga per immobile (`k = portale:id`, espansa sul cluster come i marks).
Fasi: **contattato → appuntamento → visitato → offerta → risposta →
chiuso**. `storico` JSON append-only `[{fase,data,note}]`: ogni passaggio
conserva la sua nota (scheda visita con esito/note, punto 10 PO). L'offerta
ha `offerta_importo`/`offerta_data`/`offerta_esito` dedicati (confronto col
tetto V3-Zone). API `functions/api/pipeline.js` (GET lista, POST upsert/
delete, gate password come marks); logica e validazione in
`core/pipeline-db.mjs`.

### UI (site-src/app.js)

- **Pannello pipeline nel dettaglio**: avanzamento fase con data+nota,
  campi offerta, storico consultabile. `segnaVisitato` sincronizza la fase
  `visitato` (il vecchio registro visitati resta per la UI).
- **Vista «Pipeline»**: tutte le righe per fase, incluse le **righe orfane**
  (immobili usciti dal radar ma ancora in trattativa).
- **Vista «Oggi prima»**: coda giornaliera ordinata per priorità —
  riaperti per ribasso (con delta %), novità ad alto punteggio, pipeline in
  scadenza. È il «ti avvisa lui» senza notifiche push (punto C parcheggiato).
- **Registro accettati** + badge 🤝 in lista (D38).

### Sezione Admin (`#/admin`, solo UI autenticata)

API `functions/api/admin/index.js` + `core/admin-db.mjs`, tutto dietro il
gate password esistente:

- **Cruscotto**: ultimi run (`run_reports`), conteggi marks/pipeline,
  marks per kind, pipeline per fase.
- **Backup**: dump SQL / JSON del D1; **snapshot** delle tabelle vive in
  copie `*_snapshot` con retention configurabile; **bundle zip** del sito
  pubblicato: la Function `api/admin-local/bundle.js` legge gli asset via
  `env.ASSETS` (elenco dal manifest `__bundle-manifest.json` scritto da
  `build-cf.mjs`) e costruisce lo zip con `core/zip.mjs` (ZIP STORE, puro,
  gira in Node e Worker). Funziona in locale e sul progetto remoto; niente
  plugin wrangler (la 4.168 non supporta `--plugin`: verificato, rimosso).
- **Sync prod → dev**: `scripts/sync-dev.mjs` copia marks/pipeline/registry/
  blobs dal D1 prod al dev; la UI mostra il job in polling (3 s) e il
  comando CLI copiabile. Il job vive in `sync_jobs` sul dev.
- **Settings**: form sulle chiavi di `core/settings.mjs`, patch delle sole
  chiavi cambiate.

### Qualità (gap E, senza CI — scelta PO)

`npm test` (`scripts/test-all.mjs`) lancia tutte le suite unit in serie
(esclusi i test che richiedono server vivo: `test-sito-*`, `*-e2e`,
`test-font-mobile`); `npm run probe` (`probe-all.mjs`) verifica gli adapter
da archivio. **44/44 suite verdi** al collaudo; `test-font-mobile` 15/15
(fetch API disattivati su `file://` per non sporcare la console).

### Collaudo e deploy (12/12)

- Worker locale su D1 dev: `test-marks-e2e` **6/6**, `test-crm-e2e` **25/25**,
  `test-sito-selezione` **73 ok**, `test-sito-visitati` **38 ok**,
  `test-sito-scarti-agente` **14 ok**. Round-trip pipeline via API
  (save→avanzamento fase con storico→delete) verificato; cruscotto/settings/
  sync/bundle zip (13,3 MB, magic PK) rispondono JSON/zip corretti.
- Browser headless su **dev remoto** e **produzione**: viste `#/global/oggi`
  (5 righe di coda), `#/global/pipeline`, `#/global/admin` (cruscotto con
  37 marks prod / 38 dev, accettati 7) senza errori JS.
- Deploy: dev `b9094e15.radar-flip-dev.pages.dev`, produzione
  `85dce847.radar-flip.pages.dev` (branch main).
- **Fix emersi dal collaudo**: (1) `functions/api/admin` importava
  `core/settings.mjs` → `d1-api.mjs` (CLI wrangler, `fileURLToPath` a top
  level): il Worker esplodeva al publish → DEFAULT spostati nel modulo puro
  `core/settings-defaults.mjs`. (2) Il bundle zip via plugin wrangler non è
  supportato dalla 4.168 (`--plugin` ignoto) → riscritto su `env.ASSETS` +
  manifest. (3) `scripts/deploy.mjs` senza `--branch` su checkout `develop`
  pubblicava in **Preview** (alias `develop.*`, il dominio restava vecchio):
  ora forza `--branch main` come il dev. (4) Un `npm run dev` orfano di
  mattina occupava la 8789 e serviva il worker vecchio: i collaudi API
  fallivano in modo fuorviante (index.html al posto del JSON) — ucciso,
  lezioni: verificare sempre CHI ascolta sulla porta prima di diagnosticare
  il routing.

## D40 — Operatività sul campo: accetta→pipeline, offline, retry orchestrato (12/12/2026)

Decisioni PO (secondo giro di gap post-D39): A1+app-6 l'approvazione
dell'agente È l'ok a contattare l'agenzia → deve aprire da sola la trattativa;
A2 (scheduler) e A3 (rev ottimistico) esplicitamente fuori scope; A4 outbox
offline, A5 REST D1, A6 snapshot automatico, app-1 retry ≥3, app-2 probe
pre-cooldown, app-3 Oggi con pendenti, app-8 esito visita, app-9 .ics:
implementare. app-5 coperto dal pannello pendenti (niente promemoria inviti).

- **accetta→pipeline**: migration `0008_pipeline_origine_visita.sql`
  (`origine` default 'manuale', `visita_esito` default ''). `saveAnswer` con
  esito 'accetta' → `syncAgentPipeline` apre la fase 'contattato' con
  origine 'agente' SOLO se la chiave non ha già una riga (una trattativa in
  corso non si sovrascrive mai). Ripensamento dell'agente (esito 'scarta')
  → `removeAgentPipeline` cancella SOLO righe origine='agente' AND
  fase='contattato'. Salvataggio manuale promuove sempre origine='manuale'
  (l'agente non può più rimuoverla). `visitaEsito` ∈ {'', interessato,
  da_rivedere, scartare}, conservato tra le fasi. Backfill:
  `import-agent-accettati.mjs` esteso (7 chiavi prod, 8 dev).
- **Retry falliti ≥3 orchestrato**: la coda `falliti-*.json` porta
  `tentativi` per card (primo giro fallito = 2: iniziale + ritento inline;
  ogni passaggio `--retry-failed` consuma 1). `run-all` a fine raccolta
  lancia in serie `scrape.mjs --retry-failed --resume <ultimo json>` per i
  portali con card sotto il tetto (`settings.retryMaxTentativi`, default 3).
  A tetto raggiunto: `abbandonato:true`, resta in coda per il bilancio,
  mai ritentata di default. BlockedError mai contato (D4). `--no-retry`.
  Contatori `retryFalliti` nel report; il summary del retry (che gira con
  --resume) riallinea ads/big/sma del run principale.
- **Probe pre-cooldown**: un portale con blocco recente (≤48h) riceve prima
  UN probe di 1 pagina di listing (`probeListingOnly` in probe-verify.mjs,
  profilo del portale). 403/challenge → cooldown rinnovato, run saltato
  (niente 40 pagine bruciate); errore non-blocco → inconcludente, si procede
  (fail-open). `settings.probePreCooldown`, `--no-probe`.
- **Snapshot automatico**: a fine run-all, dopo l'upload del report,
  `snapshot(D1 dev, settings.snapshotRetention)` fail-open; esito nel
  report (`snapshot:{ok,suffisso,elementi,rimossi}`).
- **REST D1 via .env**: `core/d1-api.mjs` carica al primo import un `.env`
  nella root (gitignored); variabili d'ambiente già presenti vincono.
  Token creato dal PO (Dashboard → API Tokens → Account/D1/Edit); senza
  `.env` il fallback CLI wrangler resta identico.
- **UI (worker fusion-standard, judge in main)**: Oggi prima con trattative
  pendenti (VISITA OGGI/SCADUTA, SOLLECITO OFFERTA ≥3gg, DA RICONTATTARE
  ≥7gg; badge combinati, righe orfane fuori radar); pannello «Attività
  pendenti» con chip-filtro; outbox offline `radar-outbox` (FIFO, dedup per
  api+op+keys, replay su online/Riprova/avvio, 404/405 esclusi) + cache
  pipeline `radar-pipeline-cache` (ultimo stato noto, scrivibile offline);
  esito visita tipizzato nel pannello pipeline con proposta di scarto
  confermata su 'scartare'; export .ics (`core/ics.mjs` puro + gemello
  client, RFC 5545, folding a 75 ottetti) del singolo appuntamento e di
  tutti gli appuntamenti futuri dalla vista Pipeline.

## D41 — Auto-affinamento dei filtri dai motivi di scarto (12/12/2026)

Il punto B (report motivi → regola) diventa un ciclo chiuso, ad ogni run.
Scelta PO confermata via form: attivazione AUTOMATICA se la non-regressione
passa, tolleranza ZERO (nessun selezionato attuale può essere toccato).

- **Strato additivo, mai modifiche al codice**: le regole deterministiche
  (D28) restano sovrane. `core/filters-learned.mjs` (puro): regex ≤200
  char, flag 'i', campo testo|titolo, stati attiva|quarantena|revocata,
  id stabile `rl-<fnv1a(pattern|campo)>` (una riproposta non duplica).
  Validazione statica: compilabile, no quantificatori annidati (ReDoS).
- **Ciclo** (`scripts/filtri-affina.mjs`, fase di run-all dopo dedup-AI,
  budget `settings.affinaMaxCalls` default 5): motivi affinabili (marks
  scarto prod + answers agente, logica D28) → cluster per categoria con
  ≥3 scarti NUOVI nel corpus → `aiJson` (token-plan, max_tokens 2048,
  timeout 3 min: i modelli thinking troncano a 220) propone ≤2 regex →
  copertura VERIFICATA sui testi reali ≥3 → NON-REGRESSIONE ZERO su tutti
  i Selezionati BIG/SMA/MIC degli ultimi JSON → passa: 'attiva'; anche una
  sola vittima: 'quarantena' (attivabile a mano dall'Admin). Registro su
  D1 **prod** store `filters_learned` (D54: dati umani, revocabili dall'Admin che
  scrive su prod); bilancio in `run_reports/affina-ultimo` (dev).
  `--dry-run` (non scrive), `--list`, `--max-calls N`. `--no-affina` in run-all.
- **Applicazione**: `applyFilters`/`applyProfiles`/`valuta` accettano
  `{regoleImparate}` opzionale; runner e build le caricano UNA volta per
  processo (`core/filters-learned-load.mjs`, fail-open: store vuoto o D1
  muto = comportamento identico a pre-D41). Esclusione tracciabile:
  «Regola imparata #id (categoria): /pattern/».
- **Admin**: card «Regole imparate» (pattern, categoria, stato, evidenze,
  nota) con revoca/attiva-da-quarantena/riattiva; API
  `GET ?view=filters-learned`, `POST {op:'filters-learned', id, azione}`.
- **Primo ciclo reale (12/12)**: 38 motivi, 9 affinabili, 2 cluster, 3
  proposte → 2 scartate per copertura <3, 1 in quarantena (23 selezionati
  colpiti). Zero attivate: il fail-closed ha funzionato come previsto.
- Test: `test-filters-learned.mjs` 26 ok (validazione, applicazione,
  non-regressione, copertura, transizioni); suite completa 46/46 verdi.

## D42 — Supporter (non «agente immobiliare»), fase «Selezionato», schede espanse in Valutazioni (12/12/2026)

Tre ambiguità emerse usando l'app, risolte su un unico fronte. Chiarimento PO:
l'approvazione è l'ok a **contattare l'agenzia immobiliare che gestisce
l'annuncio**; il valutatore non è l'agenzia, quindi cambia nome.

- **Terminologia: «supporter»**. Chi riceve la richiesta di valutazione, apre
  l'invito e sceglie accetta/scarta è il **supporter** (nel DB: `recipient`
  di `requests`, campo che resta invariato). L'**agenzia immobiliare** è
  l'interlocutore commerciale che pubblica l'annuncio: sono due soggetti
  diversi e il sito ora li nomina sempre in modo distinto (`site-src/app.js`,
  `core/crm-db.mjs` header, tooltip di `#btn-crm`).
- **Nuova fase d'ingresso `selezionato`** (migrazione 0009, nessun CHECK lato
  SQL: la validazione resta `isFase`/`normalizeFase`). Ordine:
  **Selezionato → Contattato → Appuntamento → Visitato → Offerta → Risposta →
  Chiuso**. Significato: «Selezionato» = il supporter ha approvato,
  l'agenzia non è ancora stata chiamata; «Contattato» lo registra l'utente
  dopo la telefonata. `syncAgentPipeline` scrive `selezionato` (non più
  `contattato`), con nota esplicita «Contattare l'agenzia che gestisce
  l'annuncio…». Nuova costante `FASI_AGENTE = ['selezionato','contattato']`
  in `core/pipeline-db.mjs`: oltre queste fasi la trattativa è dell'utente e
  un cambio di esito del supporter non la tocca (era la sola 'contattato' in
  D40/D41).
- **Coda «Oggi prima»**: nuovo tipo *Da contattare* (classe 2, prima di
  solleciti e ricontatti; soglie di chiaro/scuro portate a 5/6/7/8) con badge
  «🤝 DA CONTATTARE» e chip dedicato in *Attività pendenti*. Il badge
  «🤝 SELEZIONATO» (info) resta per gli approvati **senza** riga pipeline.
- **Valutazioni espandibili**: nella vista Valutazioni ogni immobile è una
  scheda `.crm-item-exp` con intestazione compatta (titolo, zona, prezzo,
  nota, categorie preimpostate) e corpo espandibile che rende la **scheda
  completa dell'annuncio** riusando `detailBody` — nessuna duplicazione di
  markup, azioni del dettaglio incluse (`bindDetailActions`). L'annuncio si
  ritrova per `portale:id`, poi per id, poi tra le fonti, infine per URL
  confrontabile (`crmAdFor`); se non esiste più, avviso `.crm-exp-missing`.
  Render **lazy** (solo alla prima apertura), `aria-expanded`, caret ▸/▾,
  toggle anche con Invio/Spazio; i click sui link del titolo non chiudono.
- **Correzione dati** (migrazione 0009, una volta sola, idempotente): le righe
  pipeline `origine='agente'` rimaste in `contattato` tornano a `selezionato`
  e la nota passa da «Approvato dall'agente X» a «Selezionato dal supporter
  X …». Dopo la 0009 nessun nuovo accetta scrive 'contattato', quindi
  riapplicarla è innocuo.
- **Ripristino dagli Scarti**: gli scarti (manuali e del supporter) si
  ripristinano con ↩ **Ripristina**; il badge «selezionato/accettato» è un
  registro indipendente e resta. Nessuna modifica di codice: chiarimento
  d'uso, ora esplicito anche nel manuale utente.
- **Guardia anti-ricostruzione**: `render()` è richiamato da `loadPipeline()` e
  dai registri marks a ogni giro (boot, replay offline, sync). Senza guardia la
  vista Valutazioni rifaceva la `GET /requests` e riscriveva `#crm-section`,
  cancellando il dettaglio aperto e le schede espanse. Il flag `crmLoaded` fa
  uscire `renderValutazioni()` senza ricostruire; il reset è esplicito in
  ↻ Aggiorna, nuovo invito, revoca/riemissione. Il primo render resta pieno.
- Test: `test-pipeline.mjs` 11 ok (fasi + `FASI_AGENTE` + sync/rimozione),
  `test-crm.mjs` 37 ok, `test-sito-scarti-agente.mjs` aggiornato; suite pura
  completa **47/47**.

## D43 — Rimozione del modello V3-ZONE da radar e sito (12/12/2026)

**Richiesta utente**: «Eliminiamo dal radar e site la logica e le sezioni del V3-zone.
Non mi sembrano di grande utilità». Il modello economico a zone (D18, 10/12/2026) è
rimosso integralmente; RENO/STALE e i profili BIG/SMA/MIC restano invariati.

- **Moduli eliminati** (`git rm`): `core/flip-zone-config.mjs` (48 zone, parametri,
  mapping portale→zona, `resolveZona`), `core/flip-zone.mjs` (`segmentaAd`,
  `calcoloVZone`, `analyzeVZone`, `comparabiliPer`, `topVZone`),
  `core/flip-zone-hook.mjs` (`attachVZone`), `test-flip-zone.mjs` (28 casi).
- **Pipeline**: `build-site.mjs` non importa più l'hook, non ricalcola il pool
  GLOBAL e non espone `payload.vzone`; `core/runner.mjs` non aggancia più
  `ad.flip.vzone` dopo `analyzeFlip`. Il campo sparisce dai JSON al primo run
  (i dati già raccolti restano inerti: nessun lettore li consulta).
- **Catalogo criteri**: voce `vzone` rimossa da `core/criteri.mjs` (il controllo
  anti-disallineamento di `test-catalogo.mjs` avrebbe fallito altrimenti); le
  note di `camere-min-max` e `bilocale-convertibile` non citano più il taglio
  economico di zona. In `test-catalogo.mjs` cadono i due check su `segmentaAd`.
- **Sito** (`site-src/app.js`, `style.css`): rimosse le viste `vzone` e
  `vzoneDV`, il gruppo di navigazione «🔍 DA VERIFICARE» (alimentato solo da
  `D.vzone.daVerificare`), le colonne *Tetto V3* / *Δ offerta/tetto* nella
  Pipeline e *Tetto V3-Zone* in «Oggi prima», il confronto offerta-vs-tetto nel
  pannello pipeline (`.pipe-vs`), il blocco V3-ZONE della scheda annuncio, i due
  KPI della dashboard e il pannello «per criterio non pervenuto» (inclusa la
  card «Match completi», duplicato dei KPI già presenti sopra). Helper dedicati
  (`vz`, `vzoneTopCount`, `MANCANZE`, `mancanzeDi`, `mancanzaLabel`) eliminati.
- **Geocode**: `comuneRisolto`/`_comuneRisolto` in `core/enrich.mjs` erano
  usati solo da `resolveZona` per sciogliere i confini (Rastignano PI vs BO);
  l'assegnazione è rimossa. Le coordinate e `geocodeFonte` restano.
- **Cosa NON cambia**: profilo MIC e regole camere di D18, tetti di prezzo
  160k/150k/130k (`PROFILES`), RENO/STALE (`core/flip.mjs`), `sottoPrezzoSospetto`
  (chip «prezzo da verificare»), Colli, pipeline D39/D40/D42, ledger, dedup.
  La migration `0006_pipeline.sql` è già applicata: lasciata intatta.

## D44 — Selettore dimensione testo: tacche compatte 75% e 90% (12/12/2026)

Il selettore `#f-font` (site-src/font.js) scendeva solo da 100% a 150%: su
telefono le tabelle larghe restavano faticose da leggere per intero. Aggiunte due
tacche **sotto** il 100%: **75%** (molto piccolo) e **90%** (piccolo), con i passi
del 10% da 100 a 150 invariati. `LEVELS = [75, 90, 100, 110, 120, 130, 140, 150]`;
`DEFAULT = 100` sostituisce il vecchio `MIN` come valore di ripristino.

- **`normalizza`**: un valore fuori scala si aggancia al livello **più vicino**
  (prima si arrotondava al multiplo di 10 e si tagliava a 100). `null`, `undefined`,
  stringa vuota o valore non numerico tornano a `100`: `Number(null)` e `Number('')`
  valgono 0, quindi il vuoto va escluso **prima** della conversione, altrimenti il
  primo avvio partirebbe dal minimo invece che dalla scala normale.
- **Etichette**: `75% (molto piccolo)`, `90% (piccolo)`, `100% (normale)`,
  `120% (grande)`, `150% (molto grande)`. La scala resta uno 'zoom' sul solo testo
  (variabile `--fs` sul `:root`), non lo zoom del browser: nessun nuovo scroll
  orizzontale, verificato a 75%.
- **Test**: `test-font-mobile.mjs` 19/19 (8 opzioni, default 100%, body 10.5px a
  75% e 12.6px a 90%, `--fs` 0.75, nessuno scroll orizzontale, clamp a 150% per
  valori manomessi, non numerico → 100%).

## D45 — Chat: azione `lookup` per individuare l'annuncio di un URL (12/12/2026)

**Richiesta utente**: «vorrei che la chat IA funzionasse anche su localhost. Una
domanda che potrei fare è di individuare un annuncio relativo ad un certo url».
La ricognizione ha dimostrato che la chat su localhost **già funzionava** (due
canali: `npm run chat` su 127.0.0.1:8787 e `npm run dev` su 8789, stesso nucleo
`core/chat-core.mjs`); a fallire era la **domanda**, che tornava `totale: 0`.
Tre concause, tutte nel nucleo condiviso:

1. nessuna azione né parametro prevedeva un URL → il modello degradava a
   `{"action":"filter","testo":"37361246"}`;
2. `matchFilter` con `f.testo` cerca solo titolo/descrizione/zona/indirizzo/
   agenzia: **mai** `url` né `fonti[].url`;
3. `chatPool()` limita ai 3 comuni radar escludendo affitti e stati senza
   margine, quindi un annuncio fuori lista non era comunque raggiungibile.

**Scelte (confermate dal Product Owner)**: azione **nuova e dedicata** `lookup`
(non un'estensione di `filter`); perimetro **tutti gli annunci** del dataset con
nota esplicita quando l'annuncio è fuori dalla lista operativa del flip; campi
confrontati `url`, `urlOrigine` e **`fonti[].url`** (esclusi `fonti[].id` e
`id_coda`: il match per id resta la via di `compare`/`answer`); **nessuna**
modalità offline/Ollama dedicata (la chat resta quella configurata).

- **Regola di confronto = D36** (`urlConfrontabile` in `core/scarti.mjs`,
  riusata senza duplicarla): niente `new URL`, query/hash e slash finale tagliati,
  path ≥2 segmenti → confrontabile, 1 segmento → solo con ≥6 cifre, redirect di
  tracciamento → `''`. `urlChiavi()` aggiunge una chiave sola: se l'URL è un
  redirect, estrae `detailPageUrl|url|u|redirect|redirectUrl|link` con
  `decodeURIComponent` in `try/catch` — così il link tracker di mitula
  (`clk.thribee.com/click?…`) risolve lo stesso annuncio.
- **`urlLookupCandidates(raw)`**: regex `https?://…` sul testo, max 3 URL, dedup.
  Il modello può mandare l'URL pulito **o** la frase intera dell'utente; nessun
  URL confrontabile → array vuoto → `clarify` (fail-closed, mai un match a caso).
- **Prompt**: azione 5 `lookup` con la regola dura «se nel messaggio c'è un link
  e l'utente chiede a quale annuncio corrisponde, la risposta è SEMPRE `lookup`:
  non usare `filter` con l'id estratto dall'URL (gli URL delle fonti non sono
  cercati da `filter`)». `clarify` scala a 6.
- **Perimetro tutti gli annunci**: `executeAction` esegue il lookup su
  `data.global.ads` e allega `fuoriListaInfo(a)` → `fuoriLista` +
  `motivoFuoriLista` (fuori dai comuni radar / affitto, non vendita / stato senza
  margine di flip). Il client **non** naviga la tabella per un annuncio fuori
  lista: le liste operative (`rawAds`→`targetAds`→`flipAds`) non lo contengono,
  quindi apre solo la scheda `chatLookupCard()` con la nota.
- **`compare`/`answer`**: `resolve(id)` = pool → tutti gli annunci → `fonti[].id`.
  Serve perché il lookup può consegnare un id fuori pool; gli id inventati
  restano non risolti e finiscono in `missing`.
- **Zero match → commento deterministico del server**, non del modello: cita
  numero annunci, `generatedAt` e i campi confrontati. Il modello non commenta
  risultati vuoti (`commentOnResult` gira solo con `rows.length > 0`), quindi
  nessun rischio di annunci inventati.
- **Contratto HTTP** (identico locale/Worker, 5 campi nuovi): `url`, `matched`
  `{portale,id,url,tipo:'annuncio'|'fonte',fonti[]}`, `card` (dettaglio reale),
  `fuoriLista`, `motivoFuoriLista`. `resultContext` propaga `url`/`matched`/nota
  perché i follow-up («confrontalo con…») usino l'id giusto.
- **Verifica end-to-end su 8787** con il dataset reale (490 annunci,
  1257 fonti con URL, 12 senza; 1 solo annuncio con `urlOrigine`; l'id
  `37361246` **non** è l'id di alcun annuncio → `fonti[].url` è indispensabile):
  `https://www.idealista.it/immobile/37361246/` → `action=lookup`, `totale=1`,
  `matched.tipo='fonte'`, `portale='idealista'`, annuncio `134849411`
  (immobiliare, 157.000 €); link tracker mitula → stesso annuncio via fonte;
  affitto → `fuoriLista=true` («affitto, non vendita; stato senza margine»);
  Casalecchio di Reno → `fuoriLista=true` («fuori dai comuni radar»); URL
  inesistente → `totale=0` con la spiegazione deterministica.
- **Test**: `test-chat.mjs` 30 casi (+10: candidati URL, match su
  url/urlOrigine/fonti, perimetro tutti, no-match, `normalizeAction`, `executeAction`
  con nota fuori lista, `compare`/`answer` su id fuori pool e id di fonte),
  `test-chat-core.mjs` 13 (+5: turno lookup 200 con `matched`/`card`, fuori
  lista, zero match, testo senza URL → clarify, `resultContext`). Suite 46/46.

## D46 — Semplificazione dell'interfaccia: ridondanze, spazi, riordino (12/12/2026)

**Richiesta utente**: «quali sono gli interventi che possono semplificare
l'interfaccia, eliminando anche gli elementi ridondanti ed organizzando in
maniera più compatta gli spazi?». L'analisi ha prodotto tre famiglie —
**A** ridondanze, **B** compattazioni, **C** riorganizzazioni — ordinate per
beneficio/costo; il Product Owner ha confermato **tutto il perimetro**
(`quick-win`, `css-spazi`, `topbar`, `azioni`, `nav`, `colonne`) con verifica
finale tramite test. I tre file toccati (`site-src/index.html`,
`site-src/app.js`, `site-src/style.css`) non sono disgiunti: lavoro **seriale**,
nessun fork.

**Principio guida**: nessuna informazione duplicata, un solo posto per ogni
azione, e il contenuto decide lo spazio (non il contrario). Le etichette di
vista restano una sola volta (`VIEW_LABELS`/`VIEW_HINTS` + `viewLabel()`,
`viewHint()`, `setViewTitle()`): titolo della vista con hint d'uso, niente
ripetizione nel corpo.

### Ridondanze rimosse (A)

- **A1** `#btn-crm`: via il suffisso `(N)` dall'etichetta, il conteggio resta
  nel `title` (il dato era già nel badge della sidebar).
- **A4** `#f-extra` (filtri avanzati) nascosto nella vista `oggi`, dove non ha
  effetto.
- **A6** uscita dalla mappa: `#map-exit` spostato nella `.title-row` e **Esc**
  chiude il map-mode. Non è stato toccato il contenitore `.mapview`
  (`position:fixed; inset:0; z-index:500`): spostarlo avrebbe rotto il
  fullscreen, quindi si è agita solo sull'uscita.
- **A7** rimosse le colonne `motivazione*` dalla tabella (il motivo vive nella
  scheda e nei filtri).
- **A8** `.sidebar-footer` su una riga sola.
- **A9** `VIEW_HINTS` come unica fonte degli hint di vista.
- **A2 non applicabile**: la voce «Match completi» non esiste più nel codice
  corrente; l'intervento è confluito in **B2** (dashboard).

### Compattazioni (B)

- **B1** `#count` in forma corta + spiegazione in `#count-help-body`
  (apribile), invece di una frase lunga sempre visibile.
- **B2** `renderDashboard` riscritto: **6 tile** + una card «Copertura dati»;
  eliminati i KPI ripetuti tra tile e tabelle.
- **B3 cella di servizio unica**: i controlli ★ / 🏠 / 🗑 / ✔ non occupano più
  quattro colonne. `svcCells()` emette **un solo** `<td class="svc">` con i
  quattro controlli dentro un wrapper `<span class="svc-in">`; nell'intestazione
  un solo `<th class="svc svc-grp" data-key="__sel"
  data-keys="__sel __pref __vis __scarta">` conserva l'ordinamento multiplo.
- **B4/B5** compattazione generale di padding/gap e utility di layout
  (`.stack`, `.stack-sm`, `.stack-lg`, `.full-w`) al posto di CSS ripetuto.
- **B6** barra delle azioni in `.azioni` con `.toggle-grp` per gli interruttori.
- **B7** filtri in popover `<details id="f-pop">` con `updateFilterBadge()` che
  riassume i filtri attivi sul pulsante (chiuso = un bottone, non un pannello).
- **B8** topbar e pannello chat più compatti.

### Riorganizzazioni (C)

- **C1 viste per-portale solo se sensate**: nel ciclo sui portali le viste di
  analisi (`big`, `sma`, `mic`, `reno`, `stale`, `lead`, `affitto`) compaiono
  solo se hanno righe — `keep(id, n) = n || on(id)`, così la vista **attiva**
  non sparisce quando è a zero risultati. Le viste global-only (`multi`,
  `valutazioni`, `admin`, `pipeline`, `scarti`, `preferiti`, `visitati`) non
  sono duplicate dentro i portali.
- **C2 sidebar GLOBAL a sezioni**: nuova `navSec(label)` →
  `<div class="nav-sec" aria-hidden="true">` (non interattiva, senza listener).
  Sei sezioni: **Operatività** (dashboard/oggi/novita/mappa), **Selezione**
  (big/sma/mic/tutti/multi), **Flip** (reno/stale), **Contatti manuali**
  (lead/affitto), **Memoria** (preferiti/visitati/pipeline/scarti), **Sistema**
  (valutazioni/admin).
- **C3 slot unico `#view-toolbar`**: le toolbar specifiche di vista
  (`renderScartiToolbar`, `ensureOggiPendSection`, `ensurePipeToolsSection`)
  sono ancorate allo slot dichiarato in `index.html`, con fallback al
  comportamento precedente se lo slot manca. Una sola posizione per gli
  strumenti di vista, invece di inserimenti sparsi nel DOM.
- **C5 dettaglio**: chip e diagnostica separati in `chips[]` e `diag[]` →
  griglia compatta `.chip-grid` + `<details class="diag-fold">` per la
  diagnostica (apribile, non sempre in vista).
- **A5 dettaglio**: barra `.detail-actions` unica con `.acc-inline`; l'editor di
  scarto è collassato in `.scarto-fold` **restando nel DOM** (vincolo dei test
  visitati: `.scarto-editor` presente, `.scarto-testo[required]` falso).
- **C4 decaduta**: la voce `vzone` non esiste nel codice corrente (rimossa da
  D43).

### Fix obbligato: cliccabilità della cella di servizio

`tbody td { overflow:hidden; text-overflow:ellipsis }` si applica anche a
`td.svc`: con una `max-width` fissa i quattro controlli inline superavano il
bordo della cella e l'ultimo pulsante risultava **non cliccabile** (Playwright:
«`<td class="svc">` intercepts pointer events»). Soluzione: la cella aderisce al
contenuto (`width:1%; max-width:none; min-width:84px; padding:5px 4px`), i
controlli stanno in `.svc-in { display:inline-flex; gap:3px }`, i bottoni
perdono padding interno (`padding:0; font-size:13px`); su mobile
(`max-width:760px`) `min-width:70px` e `gap:2px`. **`display:grid` su un `<td>`
resta vietato**: annulla `table-cell`. Diagnosi riproducibile con
`document.elementFromPoint()` sul centro del bottone + `getBoundingClientRect()`.

### Vincoli preservati

Nessun selettore usato dai test è stato rinominato: `#portal-nav .nav-item`
(con `data-portal`/`data-view`), badge `.n` su `[data-view="visitati" |
"preferiti" | "scarti"]`, `.scarta-btn[data-scarta|data-ripristina]`,
`.da-agente`, `.agente-mark`, `.visita-btn`. `refreshVisitatiCounts()` e
`refreshPrefCounts()` creano/rimuovono `.n` in-place sui selettori
`[data-view=…]`, quindi funzionano anche con le sezioni nuove. `test-sito-
selezione.mjs` è stato aggiornato dove l'asserzione descriveva la struttura
vecchia (cella di servizio unica, indice colonna `nth(5)`→`nth(2)`, tre
asserzioni su `#btn-crm` spostate sul `title`).

### Ambiente di verifica

Il D1 **locale** era fermo a `0003`: `/api/pipeline` rispondeva 500
(`no such table: pipeline`) e `POST /api/marks` 400
(`table marks has no column named origine`). Applicate `migrations/0004` …
`0009` con `wrangler d1 execute radar-crm --local --file …`. Il worker di test
va avviato sulla porta **8789** (`wrangler pages dev dist-cf --port 8789`):
`npm run cf:dev` usa 8788 e `crmShowError()` riconosce il worker locale solo su
`127.0.0.1:8789`, altrimenti il sito mostra il link «Apri questa vista sul
worker locale» e l'asserzione «nessun link ridondante» fallisce.

**Test**: `node --check site-src/app.js` OK; suite pura
`scripts/test-all.mjs` **46/46**; `test-font-mobile.mjs` **19/19**;
`test-sito-selezione.mjs` **73 ok / 0 ko**; `test-sito-visitati.mjs`
**38 ok / 0 ko**; `test-sito-scarti-agente.mjs` **14 ok / 0 ko**.

## D47 — Localhost come produzione sul DB dev + import valutazioni/scarti (12/12/2026)

**Richiesta PO.** «Vorrei che il sito `http://127.0.0.1:5500/` funzionasse
esattamente come produzione ma collegato al DB di sviluppo. In più importa i
dati di produzione, anche le valutazioni e gli scarti.»

**5500 diventa produzione tramite il reverse proxy di Live Server (risolto).**
In prima analisi la porta 5500 sembrava un vicolo cieco: è del **Live Server di
VS Code** (PID `Code.exe`), che serve solo file statici, senza Functions né
binding D1, quindi ogni `/api/*` rispondeva 404/405 — lo stesso sintomo già
documentato in D31 e in D36 («vista Scarti vuota in locale»). L'estensione però
ha un **reverse proxy nativo** (`liveServer.settings.proxy`, schema
`{ enable, baseUri, proxyUri }`): in `node_modules/live-server/index.js`
(righe ~274-280) ogni regola diventa
`app.use(baseUri, require('proxy-middleware')(proxyOpts))` con
`via = true` e `preserveHost = true`. Puntandolo al worker, **5500 inoltra
tutto a 8789** e diventa un ingresso equivalente alla produzione. Configurata
in [.vscode/settings.json](../.vscode/settings.json) (scope workspace, scelta
PO) con `baseUri "/"`, `proxyUri "http://127.0.0.1:8789"` e
`liveServer.settings.root "/site"`: è la combinazione collaudata.
Scelta PO: il worker resta su 8789 (nessuna migrazione di porta); 5500 non è
più «solo statico» ma il suo proxy. Per evitare
nuova confusione, `crmErrorText()` ora indica **`npm run dev`** invece di
`npm run cf:dev`: `cf:dev` binda il D1 **locale** vuoto, `dev` il D1 remoto
`radar-crm-dev` (verificato: wrangler stampa `env.CRM_DB (radar-crm-dev) …
remote`). Collaudo sul worker vivo: `/api/marks` **401 senza cookie** (gate
dell'intero sito identico a produzione, `_middleware.js` + `_routes.json`
`include ["/*"]`), **200** con `X-Chat-Auth`, `POST /__login` **303** con
cookie firmato, `GET /` 200 col titolo del sito, `/data.js` 200.

**Bug bloccante trovato e corretto (`core/d1-api.mjs`).** Senza
`CLOUDFLARE_API_TOKEN` il trasporto è la CLI wrangler e `selectPaginata`
aggiungeva `LIMIT/OFFSET` a una SELECT che poteva già averli: la guardia di
`scripts/sync-dev.mjs` (`… ORDER BY started_at DESC LIMIT 1`) diventava
`… LIMIT 1 LIMIT 200 OFFSET 0` → `near "LIMIT": syntax error` (codice 7500) e
**il sync era inutilizzabile** via CLI. La pagina ora wrappa la query in una
subquery: `SELECT * FROM (<query>) LIMIT n OFFSET k`. Nessuna query del repo
usa CTE, quindi il wrapping è sicuro; via REST (che non pagina) il
comportamento è invariato.

**Ambito dell'import, deciso sui dati reali.** Conteggio prima di scrivere:
prod ha 6/86/24/6/3/40/7 righe (requests, request_items, answers, invites,
agent_sessions, marks, pipeline) e dev ne aveva 15/101/39/21/15/39/9 — **dev
aveva più stato umano di prod**, e soprattutto `registry`/`blobs` sono
**vuoti su prod (0 righe)** mentre su dev hanno 11420 chiavi e 29 blob
(D38: i registri macchina vivono su dev). Un sync «completo» avrebbe quindi
**cancellato** i registri macchina senza importare nulla. Scelta PO: copia le
sole 7 tabelle umane, registri preservati. Migrazione 0009 applicata su
**entrambi** gli ambienti (prod prima, così il sync propaga già la fase
corretta): schema `pipeline` identico sui due DB con `origine` e
`visita_esito`, 7 righe prod tutte in `agente/selezionato`.

**Sync eseguito** (`node scripts/sync-dev.mjs --only <7 tabelle> --yes`):
snapshot preventivo `_snap_20261213` (9 oggetti), poi **172 righe** copiate —
requests 6, request_items 86, answers 24, invites 6, agent_sessions 3, marks
40, pipeline 7. Verifica post-sync: tutte le 7 tabelle **uguali a prod**;
marks su dev = 13 scarti manuali + 3 preferiti + **17 scarti del supporter + 7
accettati** (i 24 `answers` = 17 `scarta` + 7 `accetta`, quindi valutazioni e
scarti d'agente sono entrambi presenti); registri macchina **intatti**
(11420 chiavi e 29 blob esclusi gli snapshot: il raddoppio apparente dei
conteggi grezzi era la copia di sicurezza `_snap_`, non una duplicazione).

**Cosa NON cambia.** Nessuna route, nessuna migrazione nuova, nessuna modifica
al gate, nessun dato di portale. Il deploy di produzione non è toccato: lo
swap del toml vive solo nel processo dev (D37) e `wrangler.toml` è tornato
produzione all'uscita.

**Collaudo del proxy (evidenza).** Istanza `live-server` con le opzioni di
`getProxySetup()`/`Config.js` dell'estensione (`Helper.js:144-153`) avviata in
process su porta di prova **5599** (`root = <repo>/site`, `proxy [['/','http://
127.0.0.1:8789']]`): `/` senza cookie **401** (pagina login «Radar Flip —
accesso»), `/api/marks` senza cookie **401** e con header **200** (11.709 b),
`POST /__login` **303** + `Set-Cookie: radar_site=…`, `/` con cookie **200**
(titolo «Radar Immobiliare — Multi-portale»), tutte le **8 risorse** della home
200 (`data.js` 10.229.653 b, `app.js` 279.375 b, `style.css` 62.135 b, …), e su
`/api/marks`, `/api/pipeline`, `/api/crm/requests`, `/api/admin?view=sync` e
`/data.js` risposte **identiche byte-per-byte** tra 5599 e 8789. Il gate non
controlla `Host`/`Origin`/`Referer` (`functions/_middleware.js`), quindi
`preserveHost = true` (che lascia `Host: 127.0.0.1:5500`) è ininfluente; il
WebSocket di live-reload è gestito a parte dall'estensione (`upgrade`, righe
~381-395) e solo gli altri path vengono proxati. Suite e2e rieseguita completa
attraverso il proxy (`SITE_TEST_BASE` sull'istanza di prova, porta **5598**
per non occupare la 5500 di VS Code): `test-sito-visitati.mjs` **38 ok / 0 ko**;
`test-sito-selezione.mjs` **72 ok / 1 ko**, dove il ko è un artefatto
dell'harness e non del proxy: l'unica asserzione fallita è «nessun link
ridondante» (riga 415) e scatta perché la pagina gira su porta 5598, che
`onWorker` non riconosce come worker-backed (accetta 8789 e 5500), quindi il
link «Apri questa vista sul worker locale» compare — comportamento corretto per
un'origine estranea. Sul target reale 5500 (o direttamente su 8789: **73 ok /
0 ko** verificato) il link viene soppresso come atteso.

**Vincoli operativi del proxy.** (1) Serve `npm run dev` in esecuzione: a worker
spento 5500 risponde con errore di proxy (**fail-closed**) invece di servire un
sito statico con le API morte — comportamento preferito. (2) Live Server NON ha
un listener `onDidChangeConfiguration`: dopo ogni modifica dei settings serve
**«Live Server: Restart»** (o reload della finestra). (3) Con il proxy attivo la
porta 5500 smette di essere un'anteprima statica della cartella `site/`: tutto
passa dal worker.

**Fix cosmetico conseguente (`site-src/app.js`).** `crmShowError()` riconosceva
il worker locale solo su `location.port === '8789'`: attraverso il proxy la
pagina è servita da 5500, quindi in caso di 404/405/netError sarebbe comparso
il link «Apri questa vista sul worker locale →» pur essendoci già. Il controllo
`onWorker` (riga ~3400) ora accetta anche la porta **5500**. Propagato a
`site/app.js` e `dist-cf/app.js` (copia identica a quella di `build-site.mjs`
riga 504-505, senza rigenerare `data.js` da 10 MB); `test-sito-selezione.mjs`
**73 ok / 0 ko** dopo il fix. Resta noto e invariato il flag `online` di
`site-src/app.js:~4819` (`location.hostname.endsWith('.pages.dev') ||
protocol === 'https:'`): su `http://127.0.0.1:5500` resta `false`, quindi i
messaggi della chat dicono «server locale non attivo» — solo cosmetico, le API
funzionano; non modificato perché cambierebbe il comportamento anche in
produzione.

**Refactor di testabilità (`core/d1-api.mjs`).** La costruzione della pagina di
`selectPaginata` è stata estratta nella funzione pura esportata
`paginaSelect(sql, params, pageRows, offset)` →
`SELECT * FROM (<base>) LIMIT n OFFSET k;`; `selectPaginata` la usa nel ciclo.
Comportamento invariato (dry-run `scripts/sync-dev.mjs --dry`: stessi conteggi
6/86/24/6/3/40/7 = 172). Coperta da **2 test nuovi** in
`test-registry-store.mjs` (sezione «d1-api (parti pure)»): forma della stringa
(2 `LIMIT`, subquery esatta) ed esecuzione reale su SQLite in-memory con
`migrations/0007_registry.sql`, inclusa la controprova che
`… LIMIT 2 LIMIT 200 OFFSET 0` viene rifiutato. Suite da 12 a **14 test OK**.
Nota: il fix originale del wrapping era già stato committato dal PO in `83a2409`
(«D42/D43/D44/D45: supporter e fase Selezionato…», che cita
«d1-api selectPaginata con subquery per SELECT che hanno gia' LIMIT»): il
`git diff` vuoto sul file non era un'anomalia.

**Collaudo.** `test-sito-selezione.mjs` **73 ok / 0 ko** sul worker vivo
(l'asserzione del messaggio d'errore accetta ora `npm run dev`); dry-run e
sync reali con verifica dei conteggi su entrambi i DB.

## D48 — FLIP STALE eliminato, negoziazione dentro il flip, etichetta unica (13/12/2026)

**Richiesta PO.** «Il flip STALE fondamentalmente non mi interessa se non è
finalizzato al RENO. Io sono interessato al flip RENO. Elimina la parte STALE e se
qualche informazione è funzionale alla migliore selezione RENO incorporala qui.
Aggiorna l'applicativo-database-dati dev e prod rimuovendo questa funzionalità»,
seguita dal secondo messaggio: «trattando solo flip RENO toglierei anche la
dicitura RENO: flip RENO → flip».

**Cinque scelte PO (vincolanti).**

1. **Storico prezzi: rimosso del tutto.** Lo store D1 `prezzi_storico` serviva solo
   ai ribassi osservati del vecchio punteggio STALE e al grafico prezzi del
   dettaglio: nessuna delle due cose ha più un consumatore. Eliminati
   `core/history-store.mjs` e `core/price-cache.mjs`; la migrazione
   `0010_remove_prezzi_storico.sql` cancella le righe (`DELETE FROM registry WHERE
      store = 'prezzi_storico'`, più le copie `prezzi_storico_snap_*` lasciate dagli
      snapshot Admin del 13/12) su dev **e** prod. Il ledger (`blobs`) resta: serve a
   `nuovo`/`ribassatoOggi`/timeline e agli affitti.
2. **Segnali incorporati: solo due.** Keyword di venditore motivato e giorni
   dall'ultimo aggiornamento dell'annuncio. Esclusi i giorni online osservati dal
   radar e i ribassi, che per la negoziazione non aggiungono nulla (il radar li
   vede solo dal proprio firstSeen).
3. **Uso: offerta, non ordinamento.** I due segnali sono **informativi** e abbassano
   la sola offerta massima; **nessun** effetto sull'ordinamento delle viste, che
   resta per ROI netto.
4. **Rinomina: completa.** `ad.flip` è un oggetto **piatto** (nessun sotto-oggetto
   `.reno`), `analyzeReno` → `analyzeMargine`, `CFG.reno` → `CFG.flip`, etichette UI
   «FLIP». Il token `flip.reno.candidato` diventa `flip.candidato`.
5. **Applicazione: dev e prod**, con deploy del sito su entrambi.

**Architettura risultante.** `core/flip.mjs` espone `analyzeFlip`, che compone
`analyzeMargine` (invariato: ARV, lavori, costi accessori, plusvalenza, ROI,
`maxOffer`) e `analyzeNegoziazione` (nuovo). `ad.flip = { ...margine,
...negoziazione }`.

**Formula della negoziazione** (`flip.negoziazione` in `core/flip-config.mjs`):

```
scontoKeyword = min(keywordMax 0.05, n_keyword × keywordPasso 0.02)
scontoGiorni  = 0.05 se giorni ≥ 180; 0.03 se giorni ≥ 90; altrimenti 0
scontoNegoziazione = min(scontoMax 0.08, scontoKeyword + scontoGiorni)
scontoEur = round(maxOfferBase × scontoNegoziazione / 1000) × 1000
maxOffer  = max(0, maxOfferBase − scontoEur)
```

`maxOfferBase` è l'offerta del margine (ROI ≥ 20%). Per i **non candidati**
`maxOfferBase` e `maxOffer` restano `null`: non c'è un'offerta da correggere.
Campi esposti: `giorniDaAggiornamento`, `keyword` (array delle trovate),
`scontoNegoziazionePct`, `maxOfferBase`, `maxOffer`.

**Cosa è sparito dal codice.** `analyzeStale`, `loadPriceHistory`,
`updatePriceHistory`, la sezione `stale` di `flip-config.mjs`, lo store
`prezzi_storico`, il grafico prezzi del dettaglio e le viste `reno`/`stale` (ora
un'unica vista `flip`). Puliti: `core/runner.mjs`, `core/poi.mjs`,
`build-site.mjs`, `decision-pilot.mjs`, `geocode-deep.mjs`,
`idealista/seed-from-browser.mjs`, `scripts/registri-import.mjs`,
`core/admin-db.mjs`, `core/decision.mjs`, `core/chat-actions.mjs`,
`core/chat-core.mjs`, `site-src/app.js` e la copia legacy `immobiliare.it/`.

**Criteri e policy.** In `core/criteri.mjs` il criterio `reno-pool` diventa
`flip-margine` (nota aggiornata con la regola «la negoziazione abbassa solo
l'offerta») e `POLICY_VERSION` passa a `2026-12-13.1`, così un cambio di policy
resta distinguibile da un nuovo annuncio (D2); `test-catalogo.mjs` lo verifica.

**Cosa resta di STALE, deliberatamente.** Non è la funzionalità flip:
`core/affitto.mjs`/`affitto-config.mjs` (`staleGiorniSoglia`, `tipo:'stale'` per gli
affitti), `core/crm-db.mjs` (`reason:'stale'`), i messaggi «stale lock»/«stale
media» di `json-store`/`run-lock`/`media`, il «prezzo stale» del dedup e il token
`'reno'` di `core/dedup.mjs`/`core/microzone.mjs`, che è una **zona di Bologna**.

**Collaudo.** `npm test` 47/47 suite verdi (aggiornate `test-chat.mjs`,
`test-decision.mjs`, `test-flip-pool.mjs`, `test-chat-core.mjs`, `test-ledger.mjs`
— sezione 10 riscritta sulla negoziazione — e `validate-site.mjs`); poi
`npm run build` e `node validate-site.mjs` (BIG 8, SMA 17, MIC 25, flip
candidati 21, di cui 1 verde). Migrazione 0010 applicata su **dev** e **prod** e
verificata: nessuno store `prezzi_storico*` residuo in `registry`. Deploy
`deploy:dev` e `deploy` completati.

**Incidente trovato durante il deploy (corretto).** Il primo `npm run deploy`
pubblicò su `radar-flip-dev`: `wrangler.prod.toml` conteneva a sua volta la
configurazione DEV, perché uno swap partito dal `wrangler.toml` già dev ci aveva
scritto dentro il dev, e la guardia anti-doppio-swap di `scripts/deploy.mjs`
lo «ripristinava» come se fosse la produzione. Ora sia `scripts/deploy.mjs` sia
`scripts/dev.mjs` accettano il backup **solo se non è dev**, altrimenti si
fermano con exit 1; `scripts/deploy.mjs --dev` non sovrascrive più un backup di
produzione valido. Il collaudo è in `test-deploy-guard.mjs` (19 asserzioni,
offline, cartella temporanea con stub di build e wrangler).

## D49 — «Visitato» diventa uno stadio della Pipeline, non una vista (13/12/2026)

**Richiesta utente.** «Anche i Visitati dovrebbero far parte della Pipeline
(visitato è uno stadio della pipeline). Allora perché ho 2 voci separate? Non è
meglio avere solo Pipeline con la possibilità di filtrare per stato visitato?»
Risposta: sì. La vista «Visitati» di D30 sparisce; la Pipeline è l'unico posto
dove si guardano le trattative, e «Visitato» è una delle sue fasi.

**Perché non erano davvero due viste sullo stesso dato.** Il registro marks
(`radar-cache-visitati`, D30) e la tabella `pipeline` (D39) nascevano da
esigenze diverse — il runner legge i marks per saltare i dettagli già visti, la
pipeline è il mini-CRM della trattativa — ma in UI mostravano lo stesso immobile
due volte. Quattro incoerenze misurate:

1. **Regressione di fase.** Il 🏠 scriveva `visitato` anche su una trattativa
   già in `offerta`/`chiuso`: cliccare 🏠 su un annuncio che aveva una pipeline
   avanti lo faceva tornare indietro.
2. **Riga non creata.** La sincronizzazione 🏠 → pipeline avveniva solo se
   `PIPE.loaded` era vero e senza errore: con la pipeline non ancora caricata
   il mark restava orfano.
3. **Fase orfana dopo «Rimetti in gioco».** Il pulsante ↩ toglieva il mark ma
   lasciava la riga in pipeline nella fase `visitato`, che restava visibile
   senza un annuncio nella lista operativa.
4. **Perimetro diverso.** La vista Visitati mostrava solo i marks; la Pipeline
   solo le righe pipeline: due elenchi che potevano divergere.

**Cosa fa il client.** La vista `visitati` è rimossa da `VIEWS`,
`VIEW_LABELS`, `VIEW_HINTS`, dalla sidebar (globale e Colli) e da
`COLLI_VIEWS`. I link legacy `#/global/visitati` non si rompono: `applyHash` li
degrada su `pipeline` con il filtro Fase già impostato su «Visitato»
(`state.extra`); `#/colli/visitati` non è più ammesso e ricade sulla dashboard
come ogni altra vista fuori perimetro. La vista Pipeline somma alle righe
pipeline anche gli annunci marcati 🏠 senza riga (sync persa, altro
dispositivo): il mark È lo stato. La colonna finale mostra «↩ Rimetti in gioco»
sulle righe reali visitate, accanto a «↩ rimuovi» della pipeline.

**Fix 1 — la scrittura non regredisce (server).** `saveFase` accetta
`nonRegredire: true` e, se la fase corrente della riga è più avanti nella scala
`FASI`, salta la chiave invece di sovrascriverla (a parità di fase passa, così
data e note si aggiornano). La decisione sta nel server, non nel client: così
vale anche per l'outbox offline, il replay e due dispositivi che scrivono
insieme, ed è verificabile nella suite pura.

**Fix 3 — il bivio di «Rimetti in gioco».** Il pulsante ↩ faceva una cosa sola
(toglieva il mark) ma l'utente poteva intendere tre cose diverse. Ora chiede:
«✋ Segnato per sbaglio» → toglie il 🏠 e, se la trattativa non è andata oltre
la visita, elimina la riga di pipeline; «🔒 Trattativa chiusa» → toglie il 🏠 e
porta la pipeline in fase `chiuso` conservando l'offerta. Annullare non cambia
niente. In entrambi i casi l'annuncio torna nelle liste operative.

**Conferma «sei sicuro?» (perimetro `solo_stato`).** Ogni azione che toglie o
aggiunge una riga dalle liste operative chiede conferma in una modale dedicata
(`#conf-modal`, stesso markup `.crm-*` della modale motivo): 🏠 segna visitato,
🗑 scarta, ↩ ripristina, ↩ rimetti in gioco (bivio), 💾 salva fase (solo se la
fase cambia: risalvare le note non chiede nulla, e un avviso segnala il ritorno
indietro), 🗑 rimuovi pipeline. Restano immediati ★ preferito e ☑ selezione
export (reversibili e senza effetto sulle liste) e l'autosave del motivo di
scarto, che scriverebbe una conferma a ogni battitura.

**Un solo punto per il bivio e per la conferma.** `apriConferma({titolo,
testo, scelte, annulla})` risolve una Promise con l'id della scelta o `null` su
Esc, ✕ o click sullo sfondo; `confermaStato(o)` la riduce a un boolean.
`ripristinaConConferma` e `scartaDaBottone` evitano di duplicare la stessa
logica nei tre punti che le chiamano (riga, pannello Mappa, dettaglio): il
dettaglio usa `data-ripristina-scelta`, riservando `data-ripristina` alla
delegation del tbody.

**Cosa NON cambia.** I marks restano: il runner (`core/runner.mjs`) li legge
dallo snapshot per non riaprire i dettagli già visti e la regola di riapertura
per ribasso (`riaperturaRibassoPct`) è intatta. Nessuna migrazione, nessuna
route nuova: la sincronizzazione usa la `/api/pipeline` di D39.

**Collaudo.** `node scripts/test-all.mjs` 47/47 suite verdi;
`test-pipeline.mjs` 14 test OK (sezioni «Fix 1 — scrittura non regressiva» e
«Fix 3 — sbagliato vs chiusa»); `test-sito-visitati.mjs` riscritto (41
asserzioni: unificazione nav, conferma con annullamento, sync 🏠 → pipeline via
API, filtro Fase «Visitato», bivio con annullamento, «Trattativa chiusa» con
pipeline in «Chiuso», «Segnato per sbaglio» con riga rimossa, persistenza dopo
reload, link legacy, zero errori JS); `test-sito-selezione.mjs` 73 OK;
`test-sito-scarti-agente.mjs` 14 OK.

---

## D50 — La vista FLIP sparisce: resta la colonna in «Tutti» (13/12/2026)

**Richiesta utente.** «FLIP in alto 20 e a sinistra 21: discrepanza. Mi chiedo
però, a cosa serve questa vista? Per me tutti i BIG + SMA + MIC sono dei FLIP,
perché è quello l'obiettivo del motore. La voce FLIP separata a cosa serve
veramente?» Due decisioni prese: (1) la differenza 20/21 si **lascia** — i due
numeri misurano pool diversi — ma il KPI va etichettato per quello che è;
(2) la vista FLIP si **elimina**.

**La discrepanza 20 vs 21, spiegata.** Erano due definizioni di pool, non due
bug di conteggio:

- dashboard: `flipAds().filter(a => a.flip?.candidato)` → **20**, dove
  `flipAds()` = `targetAds()` meno gli stati senza margine (`statoFlipInutile`);
- vista FLIP: `targetAds().filter(a => a.flip?.candidato)` → **21**, sul pool
  nudo.

Il ventunesimo è un 60 m² a 159.000 € in Borgo Panigale, stato «Buono /
Abitabile», ROI −13,1%: la descrizione dice «ristrutturato nel 2006», quindi il
flip lo scarta come stato non più ristrutturabile. Il KPI contava il **pool
operativo** (stati senza margine già esclusi), la vista il pool **nudo**. **La
differenza è corretta e resta:** il numero grande ora si chiama «FLIP
analizzati» e il tooltip dichiara il perimetro (pool operativo, cioè senza gli
stati che annullano la ristrutturazione: ottimo, ristrutturato, nuovo).

**Perché la vista non aggiungeva informazione.** BIG/SMA/MIC rispondono a «è
idoneo al mio acquisto?» (budget, camere, POI, distanza); il flip risponde a
«quanto ci guadagno?» (ARV, lavori, registro, plusvalenza, ROI netto, offerta
massima, negoziazione). Sono due domande, ma **la seconda ha già casa**:

- la colonna `FLIP` della vista «Tutti» mostra ROI e semaforo di ogni candidato;
- le card «Migliori FLIP» e «Margine di negoziazione» della dashboard mostrano
  gli stessi annunci con offerta massima e sconto;
- il dettaglio di ogni annuncio ha il blocco `FLIP — verde/rosso`, con ARV,
  lavori, margine netto e motivo di esclusione dal pool.

Misura sul dataset del 13/12/2026 15:06: 490 annunci → 448 target → 341 nel pool
flip → 49 selezionati → 21 candidati. BIG 8 (5 candidati), SMA 17 (7), MIC 25
(0). Nove candidati flip non erano selezionati da nessun profilo: la vista
mostrava quindi annunci che nessuna lista operativa avrebbe trattato. Il
rovescio — 26 selezionati senza flip per stato «n/d» — era già visibile in
«Tutti». Una terza vista sullo stesso dato non cambiava la decisione
dell'utente: la colonna sì, perché affianca ROI e profilo nella stessa riga.

**Cosa fa il client.** `VIEWS.flip` è rimossa, con `VIEW_LABELS.flip`,
`VIEW_HINTS.flip`, il conteggio `gc.flip`/`c.flip`, la sezione sidebar «Flip»
(restava con una sola voce) e il `keep('flip', …)` dei gruppi portale. I link
legacy non si rompono: `applyHash` degrada `#/<portale>/flip` su `tutti`
(stessa politica di D49 per «visitati») e imposta `sort=roi:-1`, così il
preferito che apriva la classifica per ROI continua a mostrare la stessa
graduatoria nella colonna FLIP. La colonna esiste già in «Tutti» e il
comparatore di ordinamento gestisce i `null` (le righe senza flip finiscono in
coda, mai in testa).

**Cosa NON cambia.** Il blocco FLIP del dettaglio, il pin e il tooltip della
mappa, il profilo `FLIP` della chat (`core/chat-actions.mjs`), il motore
(`core/flip.mjs`) e le sue soglie (`core/flip-config.mjs`). Nessuna migrazione,
nessuna route: si toglie solo una voce di navigazione.

**Collaudo.** `node build-site.mjs` rigenera `site/`; `node scripts/test-all.mjs`
per la suite pura; verifica manuale della sidebar (GLOBAL senza sezione «Flip»,
nessun `data-view="flip"` nel DOM) e del link `#/global/flip` che apre «Tutti»
ordinato per ROI.

## D51 — Vista «Esclusi auto»: la faccia nascosta del pool operativo (13/12/2026)

**Il dubbio da cui nasce.** Nella sidebar i quattro numeri della sezione
«Selezione» sembrano non tornare: BIG 340, SMA 332, MIC 316, «Tutti» 340. Se
«Tutti» è il totale, perché è uguale a BIG? La risposta è che «Tutti» **non è
il totale**: è lo stesso insieme di BIG (`rows: () => flipAds()`), e SMA/MIC
sono i passi successivi della stessa scala di priorità —

- BIG = pool operativo (comune ammesso, niente affitti, niente stati senza
  margine) → 341 annunci;
- SMA = BIG meno i BIG selezionati → 333;
- MIC = SMA meno gli SMA selezionati → 317;
- Tutti = BIG → 341.

I «selezionati» veri (8 BIG + 16 SMA + 25 MIC = **49**) sono la parte
interessante, ma nella sidebar si vedevano solo per sottrazione. La vista
esclusi rende esplicito l'altro addendo: **341 − 49 = 292**.

**Cosa fa la vista.** `VIEWS.esclusi` = `flipAds()` filtrato su chi ha
`esito`, `esitoSma` **e** `esitoMic` diversi da «Selezionato». È la faccia
complementare di «Tutti»: nessuna scelta manuale, nessuno scarto, nessuna
modifica di stato — solo gli annunci che il valutatore ha respinto da tutti e
tre i profili. Colonna «Perché è escluso» con il motivo originale (troncato a
120 caratteri, testo integrale nel `title`) preceduto dai **badge dei codici**
letti da `reasonCodes` (`core/reason-codes.mjs` → `core/criteri.mjs`), e
filtro `extra` «Motivo» le cui opzioni sono ricavate **dai dati correnti**
(ordinate per frequenza, etichetta tradotta), non da un elenco cablato da
tenere allineato al catalogo.

**Perché una vista e non un badge.** Il numero da solo non dice nulla di
azionabile; la vista invece risponde a «perché non li prendo?» con un filtro
che aggrega. Sul dataset del 13/12/2026: 209 annunci hanno `distanza-o-area`
(coordinate assenti o fuori area), 168 `camere-min-max`, 154
`min-superficie`, 75 `bilocale-convertibile`, 71 `non-residenziale`, 35
`min-locali`, poi la coda lunga (piano senza ascensore, locato, seminterrato,
prezzo non verificabile, asta, nuda proprietà…). Un criterio che cambia si
misura subito: quante righe sparirebbero dal filtro corrispondente.

**Cosa NON è.** Non è la vista Scarti: gli scarti sono una **decisione
manuale** (tua o del supporter) registrata su D1 e reversibile col 🗑; gli
esclusi auto sono **aritmetica del valutatore** su dati nel pool, e spariscono
da soli se un criterio cambia. Non include i 107 «senza margine»
(`statoFlipInutile`: ottimo/ristrutturato/nuovo) né gli affitti: restano fuori
dal pool operativo a monte, come per «Tutti».

**Conseguenze tecniche.** La vista è aggiunta alla sezione «Selezione» subito
dopo MIC (dove l'utente la cerca, il numero è la differenza con «Tutti»), è
presente anche nei gruppi portale con la stessa regola `keep` delle altre
viste di analisi (compare solo se ha righe), è linkabile
(`#/global/esclusi?extra=…`) perché `applyHash` accetta ogni chiave di
`VIEWS`, e i motivi sono tradotti da una mappa locale
(`MOTIVI_AUTO`) che **non** duplica le regole di classificazione: quelle
restano in `core/reason-codes.mjs`, il client legge solo gli ID già emessi.

**Invariante collaudata.** `#/global/tutti` = badge «Mappa» (unione dei
selezionati) + badge «Esclusi auto». Se un giorno i tre numeri non tornano,
il test `test-sito-selezione.mjs` (§14) lo dice subito invece di lasciarlo
scoprire a occhio nella sidebar.


## D52 — Supervisione del run: quarantena da resa zero, battito, watchdog (13/12/2026)

**Contesto.** L'audit a 3 vie sul radar (11-13/12) ha mostrato che la raccolta
era *non sorvegliata*: `run-all.mjs` lanciava 8 worker e aspettava
`child.on('close')` senza limiti. Tre conseguenze osservate nei log reali:

1. **kapitalre** (run 11/12 e 10/12): processo ucciso dall'esterno sul primo
   dettaglio, `exit 4294967295`, `finally` mai eseguito, lock residuo. La E16
   ipotizzava un OOM ma dichiarava l'ipotesi **indimostrabile**: nessuna misura
   di memoria esisteva.
2. **12 portali su 32** hanno prodotto 0 annunci con **exit 0**: nel report
   erano indistinguibili da un successo. Un portale con selettori cambiati o
   target esaurito poteva restare invisibile per settimane.
3. `portal-health.json` copriva **9 portali su 33**: `recordSuccess` usciva
   subito se la chiave non esisteva, quindi i portali mai bloccati non
   registravano né successi né rese zero.

**Decisione 1 — La resa zero è uno stato, non un successo.** Tre run
consecutivi a 0 annunci (`resaZeroRunSoglia`, default 3) mettono il portale in
**quarantena** 24h (`quarantineUntil` + `quarantineReason` in
`portal-health.json`). La quarantena è **distinta dal cooldown**: il cooldown è
la risposta D4 a un blocco anti-bot, la quarantena è la risposta a un portale
che risponde ma non produce. Entrambe fanno uscire con **exit 3** (portale
saltato, non errore) ed entrambe sono ignorate da `--force`. Un blocco
registrato azzera `zeroStreak`: un portale bloccato non è un portale che "non
produce".

**Whitelist `minCards: 0`.** Gli adapter la cui listing vuota è **legittima**
(`probeChecks.minCards === 0`, es. remax Bologna nel target) non vanno in
quarantena: la loro resa zero è un dato, non un guasto. Verifica sul run 11/12:
11 dei 12 portali a resa zero sono in whitelist, quindi **la quarantena
scatterà di rado**. Per questo il segnale operativo principale resta la riga
esplicita `⚠ resa zero` nel report e nel blocco `totals`, presente per TUTTI i
portali a 0 annunci, whitelist inclusa.

**Decisione 2 — Il worker deve poter essere osservato mentre lavora.** Ogni
scraper scrive `<portale>/output/.run.heartbeat.json` ogni 15 s (scrittura
atomica tmp+rename) con `{pid, at, rssMB, heapMB, uptimeMin, fase, ads, failed,
scartati, blocked}`. La `fase` è quella reale del run: `avvio`, `listing`,
`dettagli N/M`, `arricchimento`, `verify`, `salvataggio`, `redetail`. Il battito
serve a tre consumatori: il watchdog (stall), il post-mortem (ultimo stato
noto) e il lock (secondo testimone di vita oltre al PID).

**Decisione 3 — Timeout, stall e UN solo re-spawn.** Il watchdog di
`run-all.mjs` controlla ogni worker ogni 15 s e lo termina se: (a) supera
`workerTimeoutMinuti` (default 45, `0` disattiva) oppure (b) il battito è fermo
da più di 20 minuti (**stall** — distingue un worker *appeso* da uno *lento*
senza aspettare il timeout complessivo). Terminazione SIGINT, poi SIGKILL dopo
5 s. Su interruzione del watchdog o uscita anomala non di blocco: **1 solo
re-spawn** (`workerRespawnMax`, default 1, mai un loop) con `--resume` sul JSON
parziale, così recupera invece di ricominciare. Nessun dato perso: il runner
chiama `save()` dopo ogni dettaglio.

**Decisione 4 — Post-mortem sempre, anche quando il processo non può scrivere.**
Su kill del watchdog o uscita anomala, `run-all.mjs` scrive
`logs/run-<stamp>/<portale>.postmortem.json` con: motivo (`timeout`/`stall`/
`exit-anomalo`/`spawn`), ultimo battito (fase, annunci, RSS, heap, PID), età del
battito, exit code e signal, tail del log (40 righe), memoria di sistema
(totale/libera), i file scritti durante il run, e se ci sarà un respawn. Un
battito senza campo `ended` dimostra che il processo è morto brutalmente.
**La E16 diventa così verificabile**: al prossimo kapitalre il post-mortem dirà
se il RSS era vicino alla memoria libera di sistema.

**Decisione 5 — Il lock non si fida solo del PID.** Un processo ucciso
brutalmente può vedere il proprio PID riusato dal sistema: il check `pidAlive`
da solo bloccherebbe il portale per sempre. `LOCK_MAX_AGE_MS` (6h, ben oltre
ogni run reale col tetto D4) rende residuo un lock più vecchio, sovrascrivendolo
anche a PID vivo. `startedAt` assente o corrotto → `false`: decide solo il PID
(comportamento storico conservato).

**Decisione 6 — Il report sopravvive alla build.** L'upload del report su D1
(`run_reports`, dev come da D38) avveniva DOPO `build-site.mjs`, che su errore fa
`process.exit(1)`: un run con raccolta buona e build fallita non lasciava traccia
sul cruscotto. Ora `uploadReportD1` è richiamato **anche prima** della build
(idempotente sulla chiave `run-<stamp>`, l'ultima scrittura vince). Lo snapshot
automatico di D1 a fine run è esteso da solo-dev a **dev+prod**, fail-open per
env, con esito per-env nel report.

**Policy D4 invariata.** La quarantena non è una tecnica di aggiramento e non
modifica i volumi personali: è un gate di *salto* del portale, come il cooldown.
Il watchdog non ritenta su blocco (`blocked` non è `recuperabile`): un 403 resta
fail-closed, cooldown 24h fisso. Il re-spawn limitato serve solo a worker
appesi o morti per cause locali, mai a insistere su un portale ostile.

**Test.** Decisioni pure separate dal side-effect e collaudate:
`core/watchdog.mjs` `decideWorkerAction`/`readLogTail`/`filesDopo`/
`buildPostMortem` (34 test, incl. integrazione che uccide un processo reale che
ignora SIGINT), `core/heartbeat.mjs` (26 test, incl. regressione TDZ
sull'ordine delle righe nel runner), `core/health.mjs` quarantena/resa zero (21
test), `core/run-lock.mjs` aging (16 test).


## D53 — Identità dell'operatore e gate separato per l'admin (13/12/2026)

**Contesto.** Tutto il sito stava dietro UNA sola password (`CHAT_PASSWORD`) e
ogni scrittura era anonima: `marks` e `pipeline` non dicevano **chi** aveva
scartato un annuncio, segnato una visita o cambiato fase. Due conseguenze
osservate:

1. con più persone sul radar (proprietario + collaboratore) era impossibile
   distinguere i giudizi, e quindi impossibile usare il funnel come segnale di
   auto-affinamento (D41) senza mescolare mani diverse;
2. la sezione **Admin** — dump SQL dell'intero D1, snapshot, impostazioni
   globali — era accessibile a chiunque conoscesse la password del sito: un
   collaboratore poteva scaricare tutto il database o cambiare le soglie del
   radar.

**Decisione 1 — L'operatore si sceglie al login e viaggia nel cookie firmato.**
Il cookie passa da 2 a **3 segmenti**: `radar_site=<exp>.<operatore>.<sig>` con
`sig = HMAC-SHA256(exp + '.' + operatore)`. L'etichetta è dentro la firma,
quindi non è modificabile dal client: cambiare `proprietario` in `collaboratore`
invalida la firma. Le etichette sono una **whitelist chiusa**
(`OPERATORI = ['proprietario','collaboratore','ospite']`, default
`proprietario`); qualunque valore fuori lista diventa `sconosciuto`.

**Compatibilità: nessun re-login forzato.** `verifySiteCookie` accetta anche il
vecchio formato a 2 segmenti e lo interpreta come operatore di default
(`legacy: true`). Un cookie esistente continua a funzionare fino a scadenza.

**Decisione 2 — `chi` è scritto dal server, mai accettato dal client.**
`functions/api/marks.js` e `functions/api/pipeline.js` ricavano l'operatore dal
cookie con `operatorFromRequest(request, env.CHAT_PASSWORD)` e lo iniettano
nella entry **prima** di `saveMark`/`saveFase`, sovrascrivendo l'eventuale `chi`
inviato dal client. La colonna è nullable
(`migrations/0011_operatore.sql`): le righe storiche restano `NULL` e il lettore
le espone come `sconosciuto`, quindi nessuna riscrittura del passato.
In `saveFase` il `chi` precedente si **conserva** quando il nuovo passaggio
arriva senza identità riconoscibile (stesso pattern già usato per `offerta` e
`visitaEsito`): un aggiornamento automatico non cancella l'autore umano.

**Decisione 3 — L'admin ha un gate proprio, più stretto, su tre livelli
fail-closed.**

| Livello | Regola | Esito se manca |
|---|---|---|
| 1 | cookie di sito valido | `401` |
| 2 | operatore nella whitelist admin (`ADMIN_OPERATORI`, default solo `proprietario`) | `403` **anche con la password giusta** |
| 3 | se `env.ADMIN_PASSWORD` è configurato: header `X-Admin-Auth` (script/CLI) **oppure** cookie dedicato firmato `radar_admin` | `403` |

Il secondo fattore usa un **cookie dedicato firmato con `ADMIN_PASSWORD`**, non
il riuso di `CHAT_PASSWORD`: sono secret distinti e la firma del cookie admin
non deve poter aprire nient'altro. Se `ADMIN_PASSWORD` non è configurato valgono
solo i livelli 1+2 — comportamento attuale, ristretto per operatore. Ogni
rifiuto è JSON con header `X-Radar-Operatore` per il debug del client. Il gate
copre GET e POST in testa, quindi tutte le viste (cruscotto, dump-sql,
dump-json, settings, sync, filters-learned, snapshot).

**Decisione 4 — Il client scopre i propri diritti invece di provarli.**
Vista nuova `GET /api/admin?view=accesso`: risponde **senza toccare D1** con
`{operatore, ammessi, secondoFattore}`. Serve a nascondere la sezione invece di
mostrare bottoni che danno 403, e funziona anche senza binding (debug).

**Ordine di deploy (vincolante).** `0011_operatore.sql` va applicato **prima**
di pubblicare le Functions: gli INSERT elencano `chi` tra le colonne, quindi
senza la migrazione ogni scrittura di marks/pipeline darebbe errore.

**Cosa resta aperto.** `core/crm-db.mjs` (`syncAgentScarto`/`syncAgentAccettato`
/`syncAgentPipeline`) non passa `chi`: le scritture dell'agente finiscono a
`sconosciuto`. È corretto (l'agente non ha il cookie di sito), ma se si vorrà
distinguere il supporter umano che ha guidato l'agente servirà una riga lì.
`functions/api/admin-local/bundle.js` (download del bundle zip) **non** è sotto
`functions/api/admin/`, quindi resta dietro il solo gate del sito: restringerlo
è una decisione separata.

**Test.** `test-site-auth.mjs` 11 → **27** (roundtrip del nuovo formato per tutte
le etichette, legacy a 2 segmenti accettato, etichetta manomessa → firma
invalida, normalizzazione, select nel login, gate admin 401/403,
`ADMIN_PASSWORD` via header e via cookie, `/api/admin` GET+POST bloccati per
`ospite`, `view=accesso`); `test-marks.mjs` 14 → **18** e `test-pipeline.mjs`
14 → **18** (`chi` persistito/default/conservato, più le API con cookie finto).
Le liste MIGRAZIONI dei test db includono `0011_operatore.sql` (e
`test-pipeline.mjs` carica anche `0003_marks.sql`, perché la 0011 altera
`marks`).

## D54 — Un'unica `RADAR_ENV` per i dati umani (default prod) (13/12/2026)

**Contesto.** L'audit a 3 vie (12/2026) ha certificato lo split-brain degli
ambienti: il sito (Cloudflare Pages) legge e scrive marks, pipeline e settings
sul D1 **prod**, mentre `run-all.mjs`, `core/runner.mjs` e
`scripts/filtri-affina.mjs` caricavano `settings` e `filters_learned` dal D1
**dev**. Conseguenza reale: le soglie cambiate dall'Admin sul telefono non
arrivavano al run successivo (il run leggeva un altro database), e le regole
imparate revocate dall'Admin restavano attive per il radar. I marks erano già
su prod di default (`--marks-env prod`), ma con una variabile separata
(`RADAR_MARKS_ENV`) che poteva divergere dalle settings.

**Decisione (PO, vincolante).** Una sola variabile governa i DATI UMANI:
`RADAR_ENV`, default **`prod`**. Dati umani = `marks`, `pipeline`, `settings`,
`filters_learned`. I REGISTRI MACCHINA restano su **dev** (D38 invariata):
`vision`, `decision`, `dedup_ai`, `ai_cache`, `residui`, `lead_verifiche`,
`affitti_vision`, `run_reports`, tabella `sync_jobs`.

**Risoluzione dell'ambiente** — `settingsEnv(explicit)` in `core/settings.mjs`,
funzione pura (nessun I/O, collaudata in `test-settings.mjs`):
1. `explicit` valido (`'prod'`/`'dev'`, con trim) vince sempre — i chiamanti
   storici `loadSettings('dev')` continuano a funzionare;
2. altrimenti `process.env.RADAR_ENV` se vale `'prod'` o `'dev'` esatti
   (case-sensitive: un valore assurdo non rompe nulla, ricade sul default);
3. altrimenti **`prod`**.

**Punti di applicazione.**
- `loadSettings(env)` / `saveSettings(env, patch)`: default risolto da
  `settingsEnv(env)` — ciò che l'Admin salva è ciò che il run legge.
- `loadLearnedRules({ env })` (`core/filters-learned-load.mjs`): idem.
- `core/runner.mjs`: `MARKS_ENV = getOpt('--marks-env', settingsEnv())` —
  l'override CLI resta, il default segue la variabile unica; le settings del
  ponte marks si caricano dallo stesso ambiente.
- `decision-pilot.mjs` / `vision-run.mjs`: `settingsEnv(process.env.RADAR_MARKS_ENV)`
  (override esplicito mantenuto, default unificato).
- `scripts/filtri-affina.mjs`: `--env` / `RADAR_ENV` per settings +
  `filters_learned`; i motivi (marks scarto + answers agente) restano letti da
  prod, dove operano PO e agente.

**Migrazione.** `scripts/env-migrate.mjs` (una tantum, dev→prod per
`settings`+`filters_learned`): `--dry-run` è il comportamento di default,
`--yes` per scrivere, merge non distruttivo (chiave già presente a
destinazione conservata senza `--force-key`), snapshot di sicurezza della
destinazione PRIMA di ogni scrittura e fail-closed se lo snapshot fallisce.
Exit: 0 ok / 1 errore / 2 niente da fare. Ricognizione del 13/12: `settings`
su dev è vuoto (le impostazioni erano già solo su prod) e `filters_learned`
ha 1 regola (`rl-f68b1598`) da portare su prod.

**Effetti visibili.**
- Il run legge le settings dell'Admin senza più riavvii o copie manuali.
- `RADAR_ENV=dev` è la via per provare l'intera catena dati umani contro il D1
  di sviluppo (test locali, collaudi).
- `scripts/sync-dev.mjs` (prod→dev) continua a copiare anche `settings`/
  `filters_learned` su dev: la copia resta utile solo con `RADAR_ENV=dev`.

**Ordine operativo.** Eseguire `node scripts/env-migrate.mjs --yes` prima del
primo run post-onda-2, così la regola imparata su dev non resta orfana.

**Test.** `test-settings.mjs` (37): `settingsEnv` (esplicito/env/default,
valori assurdi, precedenza), ambiente realmente interrogato da
`loadSettings`/`saveSettings`/`loadLearnedRules` (trasporto REST intercettato,
nessuna rete), fail-open invariato, `parseArgv`/`pianoMigrazione`/`totalePiano`
di env-migrate. Suite completa 52/52 verde.

### D55 — Macchina a stati delle fasi + 409 esplicito (13/12/2026)

**Contesto.** La fase di una trattativa (`selezionato → contattato →
appuntamento → visitato → offerta → risposta → chiuso`) era un campo libero:
qualsiasi salto era accettato e la correzione di un clic sbagliato era
indistinguibile da un errore di stato. In più lo stato "visitato" aveva DUE
fonti (la fase e il mark 🏠), che potevano divergere: un annuncio marcato
visitato ma in fase `contattato` risultava visitato o no a seconda di chi
leggeva.

**Decisione (PO).** Le fasi diventano una macchina a stati esplicita con
transizioni ammesse, e lo stato "visitato" ha UNA sola fonte.

**Transizioni ammesse** (`TRANSIZIONI` in `core/pipeline-db.mjs`):

```javascript
selezionato  → contattato
contattato   → selezionato | appuntamento
appuntamento → contattato | visitato
visitato     → appuntamento | offerta
offerta      → visitato | risposta
risposta     → offerta | chiuso
chiuso       → risposta | selezionato   // riapertura ("rimetti in gioco")
```

Regole: **+1 avanti**, **−1 indietro** (clic sbagliato), `chiuso →
selezionato` per riaprire. La stessa fase è ammessa a priori (correzione della
nota, non avanzamento). Una riga nuova o una fase `da` non riconosciuta
(dati legacy) passano: la validazione non blocca mai dati preesistenti.

**Contratto d'errore.** `ERR_TRANSIZIONE = 'TRANSIZIONE_NON_VALIDA'`,
`fasiAmmesse(da)`, `transizioneValida(da, a)`, `motivoTransizione(da, a)`,
`class TransizioneNonValida extends Error` con `code`/`da`/`a`/`ammesse`/
`chiave`. `functions/api/pipeline.js` la traduce in **409** con
`{error, code, da, a, ammesse}`; il client (`site-src/app.js`) riconosce il
409 in `pipeRifiuto`, NON lo mette nell'outbox di replay, mostra un toast di
12 s con le fasi raggiungibili e **ripristina lo stato ottimistico**.

**Atomicità di `saveFase`.** Riscritta a due passi: il primo ciclo legge `prev`
per tutte le chiavi e valida PRIMA di qualsiasi scrittura (su chiavi multiple o
passano tutte o non si scrive nulla), il secondo costruisce gli statement; un
solo `db.batch`, e solo se ci sono statement. `nonRegredire` è valutato prima
del controllo di transizione. `allowAnyPhase` è un'opzione interna:
`syncAgentPipeline` la usa (l'agente importa valutazioni, non transizioni),
`functions/api/pipeline.js` la STRIPPA dal body del client.

**Singola verità "visitato".** `SOGLIA_VISITATO = FASI.indexOf('visitato')`;
`dettaglioVisitato(db, chiavi)` → `Map` chiave → `{visitato, fonte, fase}` con
fonte primaria la FASE e fallback il mark `visitato`; `isVisitato(db, chiavi)`
→ `Map` chiave → booleano. Entrambe esportate; il consumatore
(`core/marks-snapshot.mjs` + runner) è previsto in onda 3.

**Effetti visibili voluti.** 🏠 da una fase precedente ad `appuntamento` salva
il mark ma non avanza più la fase; «Rimetti in gioco → Trattativa chiusa» è
accettato solo da `risposta`.

**Test.** `test-pipeline-transizioni.mjs` nuovo (15): transizioni ammesse/vietate
per esaurimento (13 ammesse, 29 vietate), 409 dell'API, strip di
`allowAnyPhase`, atomicità su chiavi multiple, `dettaglioVisitato`/`isVisitato`,
rollback del client. Suite completa 53/53 verde.

### D56 — Coda di revisione degli scarti automatici + funnel persistito (13/12/2026)

**Contesto.** Il radar scarta automaticamente molti annunci (filtri
deterministici D28 + regole imparate D41) e lo scarto automatico era
DEFINITIVO e INVISIBILE: se una regola imparata sbaglia, nessuno se ne accorge
e l'annuncio è perso. Al run 11/12: 1.060 esclusioni su 1.289 annunci, di cui
231 "incerte" (nessun fatto provato nel testo).

**Decisione (PO).** Lo scarto diventa FALSIFICABILE: una coda «Da verificare»
su D1, alimentata con un campione casuale per run, con esito tipizzato che
rientra nel funnel e alimenta D41.

**Schema** (`migrations/0012_revisione_scarti.sql`): tabella
`revisione_scarti` (chiave PK, portale, id, url, titolo, prezzo, motivo,
regola, categoria, data_scarto, stamp, stato default `da_verificare`, esito,
nota, chi, created_at, updated_at) + 2 indici. Nessun `CHECK` SQL: il
vocabolario chiuso vive nel codice, come nel resto del progetto.

**Vocabolari chiusi** (`core/scarti-revisione.mjs`):
`ESITI_REVISIONE = [confermato, regola_sbagliata, da_rivalutare,
non_piu_disponibile]`; `ESITI_RIENTRO = [regola_sbagliata, da_rivalutare]`;
`STATI_REVISIONE = [da_verificare, verificata]`; `CAMPIONE_MAX = 20`,
`CAMPIONE_DEFAULT = 8` (policy D4: controllo umano a campione su volumi
personali, MAI riesame di massa).

**Un annuncio entra in coda UNA volta sola**: `campionaRevisione` esclude le
chiavi già presenti, quindi un esito umano non è mai sovrascritto da un run
successivo. Un solo `db.batch` = o entra tutto il campione o niente.

**`applicaEsitoRevisione` NON esegue scritture fuori `revisione_scarti`**
(testato): restituisce un SEGNALE puro
`{ok, chiave, esito, stato, rientraNelFunnel, segnalaRegola,
azioneRegola:'quarantena'|null, confermaRegola, azioni}` con
`azioni ⊆ [cancella_scarto, apri_pipeline, quarantena_regola,
conferma_regola]`. Toccare marks e regole imparate significa scrivere su moduli
di altri: il consumatore (API admin/sito, onda 3) decide. La scelta è
conservativa: quarantena della regola, non revoca.

**Funnel.** `funnel(db)` aggrega solo fonti ESISTENTI (`marks`, `pipeline`,
`revisione_scarti`; UNION deduplica per chiave): visti, scartati, selezionati,
per fase, vinti (`offerta_esito='accettata'`), rientrati (coda verificata con
esito in `ESITI_RIENTRO`), più i tassi (`null` a denominatore 0).
`persistiFunnel` scrive nello store registry `funnel` con la STESSA forma riga
di `kvStore` (chiavi `ultimo` + `<stamp>`, storico potato a 60) usando SQL
diretto: `core/registry-store.mjs` importa `node:fs` a top level e
`wrangler.toml` non ha `nodejs_compat`, quindi nel Worker esploderebbe.
Interoperabile: `kvStore(db,'funnel').load()` rilegge ciò che scrive.

**API.** GET `?view=revisione` → `{ok, operatore, stati, esiti, coda, funnel,
funnelPersistito}` (i vocabolari chiusi sono serviti, così la UI non li
riscrive); POST `op:'revisione'` valida chiave ed esito (400), `chiave_non_
trovata` → 404, `chi` imposto dall'operatore del gate e MAI dal body (D53).
`cruscotto()` aggiunge `revisione`, `funnel` live e `funnelPersistito` in
try/catch fail-open.

**Ambiente.** Coda e funnel vivono sui dati umani (`settingsEnv()`, D54),
insieme a marks e pipeline: altrimenti il funnel conterebbe metà delle fonti.

**Ordine di deploy VINCOLANTE.** `revisione_scarti` è ora in `TABELLE_DATI`,
quindi `snapshot()`, `restoreDaSnapshot/Dump` e `scripts/sync-dev.mjs` la
iterano: applicare la 0012 su ENTRAMBI i D1 (`node scripts/d1-migrate.mjs` e
`node scripts/d1-migrate.mjs --dev`) PRIMA del primo run post-onda-2 e prima di
pubblicare le Functions, altrimenti snapshot e sync si fermano (fail-closed
deliberato). Il cruscotto invece è fail-open.

**Test.** `test-scarti-revisione.mjs` nuovo (45): campionamento riproducibile a
parità di seme, dedup delle chiavi già in coda, esito tipizzato SENZA effetti
collaterali, funnel sui seed reali, persistenza e rilettura dello store,
snapshot/restore della coda. Suite completa 54/54 verde.

### D57 — Ponte run → coda di revisione: due fonti e campione prioritario (13/12/2026)

**Contesto.** D56 sa campionare la coda ma non sa DOVE stanno gli scarti di un
run. La ricognizione sui dati reali ha ribaltato l'assunzione iniziale:
`<portale>/output/scarti-<stamp>.json` è quasi sempre VUOTO (al run 11/12: 60
voci su 6 portali, i file restanti erano `[]`), mentre la fonte vera degli
scarti automatici è il JSON degli annunci (`esito`/`esitoSma`/`esitoMic` =
`Escluso`, 1.060 voci). Inoltre negli annunci di `immobiliare.it` il campo
`portale` è `null`, quindi la chiave va costruita dall'id della directory
(stesso mapping di `scripts/filtri-affina.mjs`).

**Decisione.** `core/revisione-run.mjs` (nuovo, lato Node: importa `node:fs`,
quindi NON importabile dal Worker, a differenza del modulo D56 che resta puro)
raccoglie i candidati da ENTRAMBE le fonti e deduplica per chiave:

1. annunci esclusi su tutti i profili valutati — `esitoMic` mancante conta come
   escluso (fail-open sul campo assente, altrimenti 29 annunci resterebbero
   fuori per un campo non prodotto dall'adapter);
2. `scarti-<stamp>.json` del runner (superficie < 20 m² verificata sul
   dettaglio, annuncio senza testo leggibile), con `categoria:'dati'`.

La chiave è SEMPRE `portale:id` con l'id della directory
(`immobiliare.it → immobiliare`): costruita diversamente non combacerebbe con
marks/pipeline e la revisione non potrebbe rientrare nel funnel.

**Campione prioritario.** `campionamentoRun` fa DUE passate: prima le
esclusioni INCERTE (`!uscitaCertaVendita(a).certa`, 231 su 1.060: i casi in cui
una regola può avere sbagliato), poi le certe SOLO a riempimento se il campione
non è pieno. Una passata con lista vuota non chiama il campionatore (nessuna
SELECT su D1 a vuoto).

**Fail-open.** L'intero blocco nel run è in try/catch: se la 0012 non è
applicata, logga e prosegue (il run resta valido). Sta PRIMA dello snapshot D40
perché la coda appena creata è un dato umano e deve finire nel backup di fine
run; dopo il campionamento il funnel viene ricalcolato e persistito, e
`report.json` + lo store `run_reports` sono riscritti con i blocchi
`revisione` (esiti + conteggi delle fonti) e `funnel`.

**Test.** `test-revisione-run.mjs` nuovo (11): id da directory, criterio di
esclusione con `esitoMic` mancante, scelta della motivazione, dedup tra le due
fonti, portali bloccati esclusi, ordine per mtime, priorità incerte/certe e
assenza di chiamate a vuoto. Suite completa 55/55 verde.
## D58 — Check duplicati nel sito: badge BIG/SMA/MIC e ricerca su tutti i titoli (14/12/2026)

**Contesto.** Il dedup di `core/dedup.mjs` fonde a 0.75 e in `global.ads`
sopravvive solo `pickWinner(cluster)`: i gemelli sconfitti NON sono
interrogabili dal payload. L'operatore, guardando una card, non poteva quindi
sapere se lo stesso immobile fosse già stato raccolto altrove, né da un altro
portale né fra gli scarti.

Misura sul corpus reale: `global.ads` 444, `portals[].ads` 1444 su 36 portali.
Confrontando i soli vincitori fra loro: 11.274 coppie candidate, 36 coppie
≥ 0.65 (tutte a 0.70 esatto, nessuna sopra 0.75 — coerente: quelle sono già
state fuse).

**Decisione.** Il confronto si RICALCOLA nel browser con un gemello UMD del
motore, `core/dup-core.js` (`window.RADAR_DUP`), sul corpus completo che il
payload porta già con sé. L'alternativa — esportare i sospetti dal build —
avrebbe gonfiato `site/data.js` e congelato il risultato: il badge deve poter
seguire i filtri della vista.

Due livelli, per non pagare il costo dove non serve:
- **badge in tabella** → `sospetti()` sui soli 444 vincitori, ~0,5 s una volta
  (cache per `generatedAt`);
- **pannello del dettaglio** → `candidatiDi()` sul corpus intero, ~0,15 s per
  annuncio, solo quando l'operatore apre davvero la scheda.

Soglie: `SOGLIA_BUILD` 0.75 (fuso dal build), `SOGLIA_SOSPETTO` 0.65 (si
segnala), `SOGLIA_BADGE` 0.70 (compare il badge ⚠). Il 0.70 è il cap
anti-megacluster: senza prova forte (`sameAddress || realAgency ||
overlap>=0.6 || descJaccard>=0.5`) il punteggio non sale mai sopra 0.65-0.70,
quindi una soglia di visualizzazione a 0.70 separa i dubbi veri dal rumore.

**Filtro `giaFuso`.** Senza, 1.241 annunci su 1.444 risultavano «sospetti», di
cui 1.125 a 1.00: erano i cluster che il build ha già deciso. `normalizzaAd`
espone `fontiChiavi` (da `payload.fonti`) e `giaFuso()` scarta quelle coppie:
il pannello mostra solo i dubbi APERTI. Risultato: 60 annunci con sospetti
reali (55 a 0.70, 5 a 0.65).

**Ricerca su tutti i titoli.** Pulsante dedicato accanto alla casella di
ricerca: `cercaTitoli()` attraversa il corpus intero, non la vista corrente,
e riporta per ogni hit il campo che ha fatto match (titolo / indirizzo / zona /
URL) e se l'annuncio è «in vista» o «fuori vista». Risponde letteralmente alla
domanda «questo immobile l'abbiamo già preso?», perché include scartati e
gemelli fusi. Costo: ~10 ms su 1.444 annunci.

**Ricerca LIKE sull'URL originale.** Oltre a titolo/indirizzo/zona, `cercaTitoli()`
ricerca in LIKE case-insensitive (sottostringa, non parole intere, perché gli URL
contengono punteggiatura e numeri) su `url`, `urlOrigine` e sugli URL delle fonti
gemelle esposti in `normalizzaAd` come `fontiUrls`. L'hit riporta `campo: 'url'`
con l'URL che ha fatto match; il punteggio è 0.9 per l'URL esatto e 0.85 per il
match parziale. Anche il filtro della tabella (`currentRows()`) include
`url`, `urlOrigine` e `fonti[].url`.

**Fedeltà del gemello — il punto critico.** `similarity()` è ~200 righe con
molti rami e la parità NON si può assumere. `test-dup-core.mjs` la prova su
98.346 coppie reali (ESM vs UMD, 0 divergenze) più 44 asserzioni dedicate.
Ha già trovato un bug reale: le voci multi-parola di STOPWORDS (`'san vitale'`,
`'centro storico'`…) erano state spezzate in parole singole nel gemello,
rendendole ATTIVE, mentre nell'originale sono inerti (`titleTokens` spezza
sugli spazi e non le incontra mai). Un errore che una rilettura non coglie.

Divergenze dichiarate: nessuna. Comportamenti del motore che restano
sorprendenti ma sono pre-esistenti, non divergenze: `pianoConflictOf` non
azzera il punteggio (entra solo in R1/R2 e nella regola «copia sostanziale»);
`addrConflictOf` non considera conflitto due civici diversi sulla stessa via;
`originKeyFromUrl` non riconosce `trovacasa.it/annunci/<id>`.

**Prestazioni — due correzioni necessarie.** `sospetti()` sul corpus completo
costava 32,7 s (inaccettabile): la cache `WeakMap` su `descShingles` lo ha
portato a 505 ms (−83%), perché i 3-grammi di descrizione erano ricalcolati a
ogni confronto. La seconda è il filtro `giaFuso` descritto sopra.

**UI.** Colonna «Dup» nelle viste BIG/SMA/MIC (badge ⚠ con il punteggio, click
che apre il dettaglio); pannello «Possibili duplicati» nella scheda con i
motivi come badge (verde = prova forte, info = indizio, rosso = indizio
contrario) e un «Mostra i dati» che espande indirizzo/zona/piano/agenzia/
descrizione — serve a decidere senza cambiare vista, perché il candidato può
essere un annuncio scartato e quindi assente da ogni tabella.

**Fail-open.** Se `dup-core.js` manca dal build, `DUP` è `undefined`, la
colonna e il pulsante spariscono e il resto del sito resta identico: nessuna
eccezione che rompe `render()`.

**Collaudo.** 44 test verdi; badge reali 40 (BIG), 40 (SMA), 37 (MIC); casi
veri ritrovati: idealista Via Emilia Ponente 209 (1.00 con flatsearch),
wikicasa↔subito Via Torricelli, trovacasa Via Lodovico Varthema; suite sito
81/81 e 41/43 (i 2 ko di `test-sito-visitati.mjs` sono PRE-ESISTENTI: il test
si aspetta `visitato → chiuso`, passaggio che D55 vieta con 409).
## D59 - Vista "Selezionati": i tre profili in un unico elenco (14/12/2026)

**Contesto.** I selezionati esistevano solo come tre KPI in dashboard
(BIG/SMA/MIC) e come pin sulla vista `mappa`, che e' full screen e non
tabulare: per confrontare gli annunci presi dai tre profili l'operatore
doveva aprire tre viste diverse, oppure leggere i pin sulla mappa senza
poter ordinare, filtrare o leggere i numeri in colonna.

**Decisione.** Nuova vista `selezionati` (etichetta "Selezionati", icona
mano nella sidebar) nella sezione "Selezione" della sidebar GLOBAL, subito
prima delle tre viste di profilo. Contenuto: esattamente lo stesso insieme
della Mappa, con la stessa regola di priorita' gia' usata dai pin -
`profiloDi(a)` = BIG se `esito === 'Selezionato'`, altrimenti SMA se
`esitoSma === 'Selezionato'`, altrimenti MIC. Gli insiemi sono disgiunti per
costruzione, quindi `rows()` e' la semplice concatenazione
`[...selBigAds(), ...selSmaAds(), ...selMicAds()]` e nessun annuncio compare
due volte.

**Colonne e filtri.** Colonna "Profilo" con badge colorato coerente con i pin
della Mappa (verde BIG, info SMA, giallo MIC), poi `fonteCol()` solo in
GLOBAL, `dupCol()` quando il check duplicati (D58) e' attivo, quindi le
colonne base e `rankPoi`. Filtro "Profilo" nel popover Filtri, con le opzioni
`PROFILI`. Ordinamento predefinito `pmq` crescente come la Mappa.

**KPI consolidati.** Le tre tile "Selezionati BIG/SMA/MIC" della dashboard
diventano una sola: `🤝 Selezionati * N BIG * M SMA * K MIC`, cliccabile, che
apre la nuova vista. La fascia torna a quattro tile. Nessun test legge la
classe `.kpi`, quindi il consolidamento non tocca la suite.

**Invariante da non rompere.** `test-sito-selezione.mjs` (sezione 14) verifica
`Tutti = Selezionati (mappa) + Esclusi auto` leggendo il badge
`[data-view="mappa"] .n`: il badge della Mappa NON e' stato toccato. La nuova
vista ha un badge proprio, che per costruzione vale lo stesso numero.

**Perche' non filtra gli scarti.** La vista usa i tre helper nudi, come la
Mappa, e non `notNascosto`: e' una scelta di coerenza dichiarata nel codice.
Se in futuro si volesse filtrare anche qui, va cambiata prima la Mappa,
altrimenti i due conteggi divergono e l'invariante sopra salta.

**Sola lettura.** La vista non offre azioni di stato: per scartare, segnare
visitato o cambiare fase si passa alla vista del profilo o al dettaglio, come
per la Mappa (D46: nessuna informazione duplicata, una sola cella di
servizio).

## D60 � Provider AI di esecuzione: ChatGPT headless, fallback Ollama (14/12/2026)

**Contesto.** I termini d'uso dell'abbonamento Alibaba Token Plan distinguono
esplicitamente l'uso "applicazione" (sviluppo interattivo, IDE, CLI) dall'uso
"script/batch": solo il primo � coperto dal piano. Il radar per� lo usava
proprio per l'esecuzione non interattiva (analisi annunci, vision, residui,
lead privati), cio� per la fattispecie vietata, con il rischio di sospensione.
Il Token Plan ha per� gi� una quota dedicata alla CLI Codex: lo stesso
abbonamento include Codex, che � pensato per girare in modalit� non
interattiva (`codex exec --json`), ed � quindi il modo conforme di usare la
quota per gli script. Ollama locale era gi� supportato come terzo provider ed
� a costo marginale zero.

**Decisione.** Il provider di **esecuzione** predefinito diventa `chatgpt`, che
passa da `codex exec` in headless: nessuna API key, nessuna fatturazione a
consumo, autenticazione dell'abbonamento in `~/.codex/auth.json`
(`auth_mode = "chatgpt"`). Catena di fallback automatica `chatgpt ? ollama`:
un errore, un timeout o un binario assente non ferma la raccolta e non torna
mai sul Token Plan, il cui traffico batch resta escluso per contratto. Il Token
Plan resta selezionabile esplicitamente (`--provider token-plan`) per confronti
e sviluppo interattivo; la produzione Cloudflare � invariata (`AI_PROVIDER =
"token-plan"` nel `wrangler.toml` di prod, nessuna dipendenza da
`node:child_process` nel bundle: `core/chat-*.mjs` non importa `ai.mjs`).

**Perch� `codex exec` e non l'API OpenAI.** L'API a consumo � fatturazione
separata dall'abbonamento: usarla vanificherebbe lo scopo (spostare il costo
fuori dal Token Plan senza pagare al token). `codex exec` consuma il plafond
del piano, con allowance a finestre di 5 ore.

**Costi e tetti.** Ogni esecuzione di `codex exec` costa ~20-22k token di
input per il contorno della CLI (config, AGENTS, skills: misurato, e
`--ignore-user-config` non li riduce), quindi il tetto per run � dedicato:
`chatgptMaxCallsPerRun = 25` (invece di `maxCallsPerRun = 60`) e due timeout
distinti, `chatgptTimeoutMs = 180000` e `chatgptVisionTimeoutMs = 240000`.
Una chiamata reale di estrazione misura ~13 s con 22k token in e ~120 out.

**Contratto invariato.** `aiJson`/`aiChat`/`aiBatch`/`aiVisionJson` mantengono
firma, forma di ritorno e fail-closed (sotto `minConfidence` il campo non si
tocca). Ci� che cambia � interno: `TRANSPORTS` mappa `chatgpt` su `codexJson`/
`codexVision`, `withFallback(cfg, log, attempt)` scorre `providerChain(cfg)`
saltando i provider non `enabled` con log esplicito, e ogni risposta salvata in
cache/registro porta il **provider e il modello effettivi** (una risposta
degradata su Ollama non va attribuita a ChatGPT). La chiave di cache resta
quella del provider primario: cambiare modello primario invalida, un fallback
no (non deve ripagare il lavoro gi� fatto).

**Vision.** `codex exec` accetta solo file locali: le foto vengono scaricate
come oggi, poi `materializeImages` le scrive in una directory temporanea e le
passa con `-i`, con pulizia garantita. Il download � condiviso fra i due
trasporti, quindi il fallback su Ollama riusa le stesse immagini.

**Perch� non `--output-schema`.** Lo schema strutturato di Codex rifiuta gli
schemi generici usati dagli script (`{"type":"object"}` o
`additionalProperties: true`) con exit 1: si usa quindi un prompt che chiede
solo JSON, con parsing tollerante (`parseJsonLoose` accetta markdown attorno)
e fallimento dichiarato se il JSON non c'�.

**Verifica.** `test-ai.mjs` copre 48 asserzioni offline (provider, catena,
parser, materializzazione immagini, nessun segreto esposto: `codexAuthInfo`
restituisce solo `authMode`/`hasTokens`/`hasApiKey`). Live verificato: `aiJson`
con `chatgpt` risponde in ~13 s; con `RADAR_CODEX_BIN` forzato a un percorso
inesistente il primario viene saltato con log e la risposta arriva da Ollama in
~7 s, con provider effettivo `ollama`.

**Come si cambia idea.** `ai-config.json` (locale, gitignored):
`provider` a `token-plan` riporta tutto sul piano Alibaba, `fallback.chatgpt`
a `[]` disattiva il degrado su Ollama, `chatgptModel` diverso da `default`
passa `-m` alla CLI. Documentazione d'uso nei header di `vision-run.mjs`,
`run-all.mjs`, `ai-residui.mjs`, `ai-lead-privati.mjs`, `ai-affitto-vision.mjs`.

**Aggiornamento D50 (15/12/2026):** rimosso anche il KPI "FLIP analizzati"
dalla dashboard, su richiesta utente. Restano ROI in tabella, analisi
economica nel dettaglio e card Migliori FLIP/Margine di negoziazione.
Questa scelta supera il mantenimento del contatore previsto in D50.


**Feedback salvataggi (15/12/2026):** anello di caricamento e aria-busy sui
pulsanti durante le scritture; conferme scarto/ripristino attendono il
backend, doppio invio bloccato, motivo e outbox conservati su errore.
Il ridisegno ripeteva i confronti di identita degli scarti: cache debole
su snapshot immutabili e uscita anticipata sugli stessi conflitti fisici
del verificatore. Benchmark: 7728 confronti da 8749 ms a 213 ms, stessi
15 riscontri. Regressione browser con API simulate lente e in errore:
test-sito-backend-progress.mjs, nessuna scrittura sui database reali.


**Progress su tutti i comandi backend (15/12/2026):**
Esteso a refresh e navigazione con dati remoti, duplicati e job AI,
valutazioni e gestione inviti, amministrazione (snapshot, impostazioni,
regole e sync), download fino alla ricezione del file, login e pagina
del valutatore (scelte, categorie, navigazione con salvataggio, chiusura).
La chat mantiene Stop azionabile durante il progress. Le operazioni
puramente locali non accendono l'indicatore. Browser regression con API
simulate: test-sito-backend-controls.mjs e test-sito-backend-progress.mjs.


## D61 - Filtro «Selezione incompleta» negli Esclusi auto (15/12/2026)

**Contesto.** La vista «Esclusi auto» contiene 318 annunci (payload
15/12/2026: pool operativo 357 = 39 selezionati + 318 esclusi). Molti sono
respinti solo perché manca un dato per decidere, non perché violino un
criterio: sono i candidati da verificare a mano. I `reasonCodes` stabili non
distinguono «assente» da «violato» in 4 famiglie (distanza-o-area,
camere-min-max, piano-alto-no-ascensore, prezzo-nota), quindi non bastano da
soli a dire «qui manca il dato».

**Decisione.** Nuova voce **«Selezione incompleta (dati mancanti)»** come prima
opzione del filtro Motivo della vista Esclusi auto (sentinella
`__incompleta__`, nessuna voce nuova in sidebar). Criterio **per profilo**:
un annuncio entra se BIG, SMA o MIC hanno tutti i motivi di esclusione di
tipo «dato mancante» — nessun motivo certo. Un profilo misto (dato mancante
+ violazione certa sullo stesso profilo) non conta; un annuncio con un misto
su BIG e motivi solo mancanti su MIC resta dentro per MIC.

Le famiglie riconosciute come «dato mancante» (regex sui singoli pezzi della
motivazione, `MOTIVI_DATO_MANCANTE`): Coordinate non disponibili, Camere non
documentate, Camere discordanti, Descrizione assente, Prezzo non dichiarato,
Prezzo non verificabile, Piano N° con ascensore non dichiarato, Camere da
letto «?» con soglia. Nessuna modifica a `core/filters.mjs`,
`core/reason-codes.mjs` o `POLICY_VERSION`: la classificazione vive solo in
`site-src/app.js`.

**Risultato sul payload corrente.** 60 annunci incompleti su 318 esclusi
(BIG 21, SMA 8, MIC 9, BIG+SMA 4, BIG+SMA+MIC 18). L'hash condivisibile
conserva il filtro: `#/global/esclusi?extra=__incompleta__`.

**Verifica.** `test-sito-selezione.mjs` §14: voce nel filtro, righe > 0 e
< esclusi, hash con `extra=__incompleta__`, nessuna riga «Selezionato».


## D62 - Reattività mobile e indicatori di caricamento backend (16/12/2026)

**Contesto.** Da smartphone (Chrome su Android) il sito risultava poco
reattivo: nessun segnale durante l'attesa del payload `data.js` (~13 MB raw)
né durante le chiamate API di salvataggio/chat, ridisegni completi della
sidebar e della tabella a ogni interazione (listener per riga, più
`innerHTML` consecutivi, doppio `render()` dopo l'hash), nessun accorgimento
touch/viewport per il browser mobile.

**Decisione.**
- Loader di avvio statico `#boot-loader` (spinner + "Caricamento dati…"),
  rimosso da `hideBootLoader()` al primo `render()` o quando i dati mancano.
- HUD globale `#backend-hud` (pill fissa in basso a destra, `pointer-events:
  none`, `role=status`, `aria-live=polite`): `backendHud.begin()/end()` con
  contatore di chiamate pendenti e anti-flicker (mostra dopo 140 ms, resta
  visibile almeno 320 ms, nasconde con 180 ms di ritardo). Instrumentati
  `apiFetch`, `backendDownload`, `sendChat` e `initChat`; le operazioni solo
  locali non lo accendono.
- Spinner inline nella bolla chat in attesa (`.chat-msg.wait.busy::before`),
  con `animation` disattivata sotto `prefers-reduced-motion`.
- CSS mobile: `100dvh` per sidebar/chat e altezza tabella, `touch-action:
  manipulation`, `-webkit-overflow-scrolling: touch` + `overscroll-behavior:
  contain`, touch target ≥ 24-26 px nella cella servizi, campi con
  `font-size: max(16px, …)` per evitare lo zoom automatico di Chrome Android.
- Ottimizzazioni di render (nessuna modifica al payload né al formato
  `data.js`): cache dell'HTML di `renderNav` (con delega click unica),
  dashboard, `fillSelect`, `#f-extra`, `#count-help-body`, `thead`, toolbar
  scarti/Oggi/Pipeline; tabella costruita in un unico `innerHTML` con
  delegazione degli eventi su `#tbl tbody` e `thead`; `applyHash` a un solo
  `render()` (i `pendingSelects` vengono applicati dentro il render);
  `applyRegistri`/`loadMarks`/`loadPipeline` confrontano i dati prima di
  ridisegnare e riprendono l'outbox solo se non è vuota.
- Invariati i progress ring esistenti dei bottoni backend (`is-busy` +
  `::before` `button-progress`), che ora convivono con l'HUD.

**Risolto.** Attesa percepibile e visibile su ogni chiamata al backend;
nessun lampo dell'HUD per risposte veloci; meno lavoro di layout/DOM e
listener su ogni interazione; niente zoom/overflow involontario su Android.

**Verifica.** Nuovo `test-sito-mobile-progress.mjs` (Chromium Android
emulato, Pixel 7): loader su `/data.js` lento e rimozione dopo il render,
HUD durante API lenta e anti-flicker, progress ring del pulsante preferito
preservato, nessuno scroll orizzontale e touch target ≥ 24 px, spinner chat
con Stop. Rieseguiti con esito positivo `test-sito-backend-controls.mjs`,
`test-sito-backend-progress.mjs`, `test-font-mobile.mjs`; suite `npm test`
68/68 verde. Deploy produzione Cloudflare Pages `radar-flip` (branch `main`):
versione `5a000fad`.

## D63 - Appuntamento con orario e notifica mail al supporter (17/12/2026)

**Contesto.** Nella scheda dell'immobile la pipeline registrava solo la fase e
la data (giorno) dell'appuntamento: mancava l'orario della visita e non c'era
modo di mandare al supporter (Francesco) i dati dell'incontro e il link
dell'annuncio senza copiarli a mano. Il sito è statico: non esiste un provider
email lato server.

**Decisione.**
- Nuovo campo `ora` in `pipeline` (migration `0014_pipeline_appuntamento_ora.sql`,
  `TEXT NOT NULL DEFAULT ''`), formato `HH:MM` 24h validato sia in
  `normalizeFase` (omesso = conserva, vuoto/invalido = azzera) sia in
  `saveFase`/`toEntry`. Storico: l'ora compare nel passaggio solo se valorizzata.
- `core/ics.mjs`: `parseIcsTime` + `icsTimedRange` (wall-clock, durata default
  60'); con `time` valido l'export produce `DTSTART/DTEND;TZID=Europe/Rome`,
  senza (o con ora invalida) resta l'evento di un giorno intero. Gemello client
  `icsTimedRangeClient` in `site-src/app.js`.
- Form pipeline: campo `Ora` (mostrato in fase `appuntamento`), pulsante
  **«📅 Inserisci appuntamento»** solo nelle fasi `contattato`/`appuntamento`/
  `visitato`, pulsante **«✉️ Invia mail al supporter»** solo con fase
  `appuntamento` e data valorizzata. L'ora è mostrata anche nelle viste
  Pipeline e Oggi e nella timeline.
- Mail: solo `mailto:` lato client (nessun segreto, nessun provider), composta
  da `pipeMailto` con destinatario fisso `francescobrunopianoro@gmail.com`,
  mittente informativo `dalpozzo.business@gmail.com` nel corpo (limitazione
  `mailto:`: l'header `From` non è impostabile), dati dell'appuntamento, note
  e link dell'annuncio. Nessun invio automatico: solo sul click esplicito.
- Modale `#app-modal` (data, ora, note) per raccogliere i dati, con
  precompilazione e validazione; la conferma aggiorna la pipeline e chiede
  conferma se la fase passa da diversa a `appuntamento`.

**Risolto.** Data e ora dell'appuntamento gestite nella scheda, visibili in
tutte le viste; notifica al supporter con un clic. Fail-closed: senza data/ora
valide niente export con orario; l'email parte solo su azione esplicita.

**Verifica.** `node test-pipeline.mjs` (ora: normalize, conservazione,
azzeramento, storico, default), `node test-ics.mjs` (evento con orario, durata,
overflow, fallback all-day), `node test-pipeline-form.mjs` (campo ora, pulsanti
per fase, escaping, integrità sintattica), `node test-sito-appuntamento.mjs`
(Playwright: pulsante → modale → ora salvata → mailto al supporter, `/api/*`
intercettato senza D1), poi suite `node scripts/test-all.mjs` 68/68 verde. La
migration `0014` va applicata PRIMA del deploy delle Functions aggiornate.

## D64 - Prestazioni: catalogo compatto e paginazione (18/12/2026)

- Stack invariato (Node/Playwright, UI statica, Pages/Workers e D1).
- `core/catalog-codec.mjs`: trasporto JSON con dizionario dei valori ripetuti e
  delle strutture. La decodifica ricostruisce tutti i campi e oggetti indipendenti;
  i criteri immobiliari, le identita e lo schema consumato dalla UI non cambiano.
- `core/catalog-assets.mjs`: genera `catalog-<hash>.js` per il browser (anche
  `file://`), il corrispondente JSON e `catalog-manifest.json`. Gli hash includono
  dati e decoder; le versioni di JS/CSS dipendono dal contenuto. `data.js` e
  `data.mjs` restano disponibili per validazione, strumenti locali ed export.
- Il Worker non incorpora piu `data.mjs`. `core/published-data.mjs` legge dal
  binding ASSETS quando una API necessita del catalogo, deduplica i caricamenti
  concorrenti e aggiorna il manifest ogni 30 secondi. Lo stato chat legge solo il
  manifest. Marks e risposte agente ricevono esplicitamente il loader per
  conservare il riferimento identitario degli scarti; l'autenticazione resta
  applicata a tutti gli asset, inclusi quelli del catalogo.
- Tabella: massimo 100 righe per pagina. Filtri, ordinamenti, contatori, seleziona
  tutti, CSV e invio al CRM continuano a usare l'intero risultato. Un link con
  `open=` apre automaticamente la pagina che contiene l'annuncio.
- Runner: ogni dettaglio viene ancora salvato immediatamente (file temporaneo e
  rename), ma i checkpoint profilano solo gli annunci cambiati. I salvataggi di
  fine fase/interruzione ricalcolano filtri e flip su tutto il pool.
- Build: una SELECT raggruppa i sei registri macchina; store vuoti conservano
  l'import legacy e gli errori D1 restano bloccanti. I blob identici non vengono
  riscritti nel database.

Misure sul dataset locale: catalogo da 14.223.214 a 7.065.894 byte, gzip da
2.191.351 a 1.424.332 byte; Worker da circa 15,5 MB a circa 273 KB non compressi.
Sono misure degli artefatti, non una promessa sui tempi in produzione.

Verifica: `node scripts/test-all.mjs`, `node test-performance-e2e.mjs`,
`node test-sito-backend-controls.mjs`, `node test-sito-mobile-progress.mjs` e
`node test-dup-review-e2e.mjs`. API simulate nei test browser: nessuna modifica a
D1 remoto. Build locale con `node scripts/build-cf.mjs --skip-build`; nessun deploy.

## D65 - Profili di selezione come astrazione: aree sito, parametri da D1, run per profilo (18/12/2026)

- Un **profilo** e una configurazione di selezione + raccolta, non una cartella:
  archivio unico `<portale>/output` con suffisso `-<profileId>`. Nessun file
  dedicato per profilo.
- Default: 4 profili `builtIn` (`big` Split BIG, `sma` Split SMA, `mic` Split MIC,
  `colline` Colline BO/MO). La selezione resta quella dei motori esistenti
  (`core/filters.mjs`, `core/colli-filters.mjs`): il profilo produce un esito
  parallelo per annuncio (`profiles.items[id].ads.esiti[i] = [esito, motivo]`).
- Persistenza in D1 (`selection_profiles`, `profile_audit`, migration 0015/0016):
  creazione/modifica/eliminazione/`restore-default`. L'eliminazione e soft delete
  sul server; i file locali del profilo si rimuovono con
  `npm run profile:purge -- --id <id>` (Worker non vede il filesystem della
  macchina del radar). Creazione ed eliminazione richiedono il gate admin.
- I filtri di RACCOLTA (`collect.maxPrice`, `collect.minAreaSqm`) vengono
  iniettati negli adapter: la raccolta non puo essere piu stretta della selezione.
- Il run resta locale con comando manuale (`npm run profile -- --id <id>`,
  `npm run profile:recalc -- --id <id>`): il sito mostra il comando pronto da
  copiare e l'esito dell'ultimo run (`profile_runs` in D1 dev, esposto dal
  payload `profileRuns`). Parsing headed ma la finestra parte minimizzata.
- Effetti al prossimo ricalcolo/run: i parametri salvati che differiscono da
  quelli pubblicati (hash per profilo) mostrano il badge �parametri modificati �
  da applicare�.
