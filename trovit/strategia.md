# Strategia di scraping — Trovit

## Filtri nativi — CORREZIONE 2026-11-22 (ricognizione browser reale)
- ⚠️ La URL SEO `-160000-euro` è "**INTORNO a** 160.000 €" (confermato dal title
  "297 immobili … intorno 160.000 €"): NON è un max → abbandonata.
- **Filtro VERO: endpoint `/find`** della piattaforma Lifull (stesso DB di Mitula,
  **geoId condivisi**):
  `/find?geoId={id}&operationType=sell&propertyType=apartment&maxPrice=160000&minArea=40`
  - geoId verificati: **Bologna=R43172, Pianoro=R43050, San Lazzaro=R43173**
    (3 comuni coperti; prima solo Bologna).
  - ⚠️ Il geoId composito `mitula-IT-poblacion-…#R43173` generato dal form Mitula
    NON funziona su trovit (42797 risultati = nazionale): usare la forma semplice.
  - ⚠️ `freeText=bologna` matcha la **PROVINCIA** (annunci di Monterenzio!): mai
    usare freeText, sempre geoId.
  - Paginazione `&page=N`. Prezzi >160k visibili nelle card = **barrati pre-ribasso**
    (il primo prezzo della card è il corrente).
- Rete client-side prezzo/mq sulle card sempre attiva.
- `probeChecks` con `stripQuery: false` (link thribee nella query `detailPageUrl=`).
  Verify `--live` headed 22/11: **3/3 OK**.

## Accesso
- **URL ricerca**: `https://case.trovit.it/find?geoId={R43172|R43050|R43173}&operationType=sell&propertyType=apartment&maxPrice=160000&minArea=40`.
- **Aggregatore puro** (piattaforma Lifull/Thribee, **stesso DB di Mitula**): rimanda ad altri portali. **Nessun viaggio in dettaglio** — dati card sufficienti.
- **Anti-bot**: **SEMPRE headed**. `gotoResilient` backoff. Pause umane.

## Dati (card)
- **`data-retis-id`** (= `data-listingid` di Mitula) + attributi card: prezzo, locali, bagni, mq, zona, età, fonte.
- **JSON-LD `SearchResultsPage`** come conferma.
- **Camere**: da card → `bedroomsFromText` (dichiarate).
- **Prezzo null**: "Consultare il prezzo" → `prezzo=null` → **escluso** da BIG/SMA (fix fail-closed).

## BIG / SMA
- Profili lato script sui dati card. Esito test post-fix: 15 annunci, **0 BIG / 0 SMA** (prima del fix prezzo-null erano 9 BIG falsati da "Consultare il prezzo").

## FLIP
- **Flip**: dati card limitati → ARV da prezzo/mq e negoziazione da keyword. Valore principale: copertura + dedup cross-portale.

## Dedup
- **Trovit ≡ Mitula**: stesso DB. Dedup per prezzo/mq/zona.
- Aggregatore: in GLOBAL perde contro la fonte primaria. Molti annunci Trovit sono duplicati di immobiliare.it/agenzie.

## Query di listing — microzone NON supportate (10/12/2026)
Obiettivo della passata: interrogare anche frazioni/quartieri (`core/microzone.mjs`,
43 microzone su Bologna/Pianoro/San Lazzaro) perché la sola query comunale lascia
scoperta una parte dell'area designata.

- **NON SUPPORTATA — stesso backend Lifull di mitula.** Il luogo è espresso solo dal
  `geoId` proprietario (`R43172`/`R43050`/`R43173`): nessun geoId per frazione è
  derivabile qui, e il geoId composito `mitula-IT-poblacion-…#R43173` già provato
  NON funziona (42797 risultati = nazionale).
- **`freeText` vietato**: come documentato sopra, `freeText=bologna` matcha la
  **PROVINCIA** (annunci di Monterenzio) → una passata testuale porterebbe annunci
  fuori whitelist (D2) e volume sprecato. Non si forza.
- **Comportamento adottato**: le 3 query comunali restano invariate; dedup per
  `data-retis-id` sul `seen` Set esistente (già attivo) e **log esplicito** una
  volta per run: `[trovit] microzone non supportate: geoId numerico proprietario
  Lifull non derivabile per frazione; freeText matcha la provincia (fuori
  whitelist)`. Nessuna richiesta HTTP in più.
- **Copertura microzona già presente nei dati**: nell'output del run 09/12
  (200 annunci) 194 card dichiarano una zona, con frazioni reali come `Livergnano`
  (4 annunci) e località della valle dello Zena (`Zena`, 1 annuncio) — queste ultime
  vengono poi scartate dalle `ZONE_ESCLUSE` di core/geo.mjs. La query comunale
  Lifull restituisce quindi già il livello frazione.
- **Nessuna verifica live**: trovit è in cooldown anti-bot (`core/portal-health.json`)
  → la valutazione è fatta su documentazione precedente + output salvati, senza
  toccare il sito (D4).
- **Fail-closed invariato**: 403/429/CAPTCHA → `BlockedError` + cooldown.