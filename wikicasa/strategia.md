# Strategia di scraping — Wikicasa

## Aggiornamento 11/12/2026 — soglia mq per MIC (D18/D27)
- Reti client-side e `fuoriTargetMq` abbassate da **40 a 20 m²** (minimo MIC):
  i monolocali 20-39 m² non sono più "fuori target", li giudica il profilo a
  valle (BIG/SMA 45 m² in `core/filters.mjs`). Il fix fail-closed del 08/12
  resta valido, con soglia 20. I riferimenti a "<40" sotto sono storici.

## Filtri nativi — CORREZIONE 2026-11-22 (seconda ricognizione browser reale)
- ⚠️ **La query `?PrezzoMassimo=160000&SuperficieMinima=40` è IGNORATA dal server**,
  ANCHE quando generata dal form "Filtri" del sito (l'URL è cosmetica: dopo reload
  completo i risultati restano non filtrati — la verifica del 21/11 aveva osservato
  solo il re-render client-side della SPA).
- **UNICO filtro server-side verificato: path SEO `/vendita-case/{comune}/prezzo-fino-a-160000/`**
  (H1 "Case fino a 160.000 euro in vendita a Bologna", prezzi correnti tutti ≤160k).
- **Paginazione `?p=N`** sul path SEO (link in pagina).
- **Superficie: nessun filtro server-side** (nessun path SEO mq; la query è ignorata)
  → rete client-side ≥40 m² sulle card in collectListings, PRIMA del dettaglio.
- **Buco trovato e fixato (08/12/2026)**: le card SENZA mq nel DOM (`r.mq null`)
  passavano la rete client-side e il dettaglio raccoglieva annunci da 15-27 m².
  Fix: `scrapeDetail` marca `fuoriTargetMq` quando `floorSize.value < 40` (dato
  JSON-LD authoritative) e il runner condiviso lo scarta in `scarti-*.json`
  (core/runner.mjs). Il dato mancante resta fail-open (D2), il dato presente
  e fuori target è fail-closed.
- ⚠️ **Prezzi barrati**: le card mostrano "€ 139.000" (corrente, € prima) e
  "142.000 €-2,1%" (pre-ribasso). Il filtro client-side usa solo il corrente.
- Il pannello Filtri espone anche lo switch "Escludi aste" — non esprimibile via URL.
- `probeChecks.listingUrl` = path SEO; verify `--live` headed 22/11: **3/3 OK**.

## Accesso
- **URL ricerca**: `https://www.wikicasa.it/vendita-case/{comune}/prezzo-fino-a-160000/` (bologna, pianoro, san-lazzaro-di-savena).
- **Anti-bot**: 403 iniziale transitorio, **superato dal backoff** di `gotoResilient` (30s) → poi scraping regolare. **SEMPRE headed**.
- **casaclick.it è un alias**: redirige a wikicasa.it (stesso gruppo). Un solo adattatore; niente scraping duplicato.

### Diagnosi 403 — 2026-11-19 (architettura ibrida D9)
- Ultimo run Playwright OK: **2026-11-18 04:11**, 75 annunci.
- Oggi il profilo Playwright riceve **403 persistente** sulla listing (2 tentativi con backoff 20s/40s, sia headless sia headed) → STOP graceful D4, nessun aggiramento.
- **Browser reale (Copilot Browser) legge le stesse pagine senza blocchi**: listing Bologna 75 card, dettaglio `/annuncio/31400037` con JSON-LD completo (`RealEstateListing` + offers + geo). Il sito è su; il blocco riguarda il profilo/fingerprint Playwright o un rate-limit per-cliente ancora attivo.
- Probe agent-driven archiviati: `probe-archive/probe-agent-wikicasa.json` (step listing + detail). Verifica adapter: `npm run probe:verify -- --id wikicasa --from-archive` → **3/3 ✅** (card, link, JSON-LD dettaglio).
- **Ipotesi più probabile**: rate-limit legato al run del 18/11 (75 annunci in una notte) non ancora scaduto, oppure challenge mirata al profilo. **Azione**: attendere ≥24-48h senza traffico dal profilo, poi ritentare `npm run probe:verify -- --id wikicasa --live`. Se il 403 persiste a freddo, valutare un profilo nuovo (`wikicasa/profile/`) con login/cookie banner rifatti a mano — MAI tecniche di aggiramento.
- Nel frattempo l'adapter è verificato contro l'evidenza del browser reale: nessun cambiamento di selettori necessario.

## Dati (dettaglio)
- **JSON-LD `mainEntity`** (NUXT): `numberOfBedrooms`=camere ✅, `geo.latitude/longitude`=coordinate native ✅, mq, locali, bagni, prezzo, indirizzo.
- Geocode nativo → nessun Nominatim necessario (più preciso).

## BIG / SMA
- Superset server-side, profili lato script. Esito test: 8 annunci, 0 BIG / 0 SMA (fascia alta).

## FLIP
- **Flip**: stato da descrizione; ARV mediane zona.
- **Negoziazione**: date limitate → sconto quasi solo da keyword.

## Dedup
- Fonte primaria. Coordinate native → matching indirizzo preciso. In GLOBAL vince su aggregatori.
- Cross-portale reale osservato: annunci Tempocasa ricomparsi su Wikicasa (stessa agenzia "Bologna - Mazzini - Tempocasa") → dedup per prezzo+mq+indirizzo.

## Query di listing — passata per microzona (10/12/2026)
L'area designata veniva interrogata solo con 3 query comunali. Ora c'è una
**seconda passata per microzona**, costruita su `core/microzone.mjs` (fonte nomi:
`FRAZIONI_NOTE`; escluse le frazioni nelle `ZONE_ESCLUSE`).

- **MICROZONA SUPPORTATA, con caveat sui filtri.** Verifica browser reale 09/12:
  1. la pagina **filtrata** `/vendita-case/{comune}/prezzo-fino-a-160000/` NON
     espone alcun link di zona;
  2. quella **non filtrata** `/vendita-case/{comune}/` ne espone **17** su Bologna
     (`/vendita-case/bologna/zona-*/`);
  3. componendo i due segmenti (`/…/zona-aeroporto/prezzo-fino-a-160000/`) il
     server **SCARTA il filtro prezzo** (`location.pathname` torna a `/…/zona-aeroporto/`).
  → La scoperta delle zone costa **1 pagina non filtrata per comune**
  (`MAX_PAGINE_SCOPERTA = 3`) e la passata di zona è **non filtrata**, appoggiata
  alla rete client-side prezzo (>160000 €) e mq (<40) sulle card **già esistente**
  in `collectListings`: stesse soglie, nessun filtro nuovo (D2).
- **Riconoscimento zone**: `microzonaDaSlug()` accetta solo gli slug che contengono
  una microzona intera di `FRAZIONI_NOTE` e scarta le zone collinari/escluse
  (`zona-colli-*`), i link di agenzia/SEO (`/pro/santo-stefano-immobiliare-bologna/`)
  e i slug ambigui non in tabella (`zona-aeroporto`, `zona-saffi`). Nel probe
  passano 13 zone su Bologna (barca, battindarno-santa-viola, bolognina-arcoveggio-navile,
  borgo-panigale-aeroporto-casteldebole, centro-storico, corticella-dozza,
  costa-saragozza, lame-zanardi-pescarola, mazzini-fossolo-savena,
  murri-cirenaica-sant-orsola-malpighi, san-donato-pilastro-fiera,
  san-vitale-massarenti, toscana-san-ruffillo).
- **Volume**: **1 pagina per zona** (`MAX_PAGINE_PER_ZONA` implicito = 1),
  ≤8 pagine totali di passata (`MAX_PAGINE_MICROZONE`), ≤3 di scoperta, stop appena
  `cards.length >= maxAds` (tetto 200/run, D4) e `humanPause` tra una zona e l'altra.
  Pagine per run: 18 comunali (misurate il 09/12) + ≤3 scoperta + ≤8 zone = **≤29**,
  sotto le 40 di D4. Se il sito rallenta o blocca, il backoff di `gotoResilient`
  vale identico anche qui.
- **Dedup**: stesso `seen` Set tra comunale e microzone → nessun annuncio doppio e
  nessun dettaglio ripetuto.
- **Fail-closed (D4)**: `checkBlocked` invariato (403/429/CAPTCHA → `BlockedError`,
  stop). L'**HTTP 404** su una zona è trattato come skip con log, non come blocco.
- **Provenienza**: `card.area` resta il nome del comune; la zona interrogata va nel
  campo nuovo `card.microzona` (`"Bologna/zona-barca"`), usato solo per log/diagnostica.