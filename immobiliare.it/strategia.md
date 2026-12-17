# Strategia di scraping — Immobiliare.it (portale di riferimento)

## Stato
- **Portale legacy già validato** (34 annunci). Codice funzionante in `scrape.mjs` + `site-src/`.
- Requisiti completi in [requisiti-immobilare.md](./requisiti-immobilare.md) (§2 BIG/SMA, §2bis POI, §2quinquies flip, §5–§8 anti-bot).

## Accesso
- Ricerca server-side con tetto di raccolta ≤170k, ≥20m² e ≥1 locale; i criteri BIG/SMA restano applicati sul dettaglio per comune (Bologna, Pianoro, San Lazzaro di Savena).
- Browser Playwright headed, profilo persistente, pause umane, scroll graduale. Cookie banner gestito.
- CAPTCHA/403/429 → STOP graceful, salvataggio parziale, nessun aggiramento.
- **Cooldown D4 allineato al core (23/11/2026)**: lo scraper legacy ora usa
  `core/health.mjs` con id `immobiliare` (la cartella è `immobiliare.it`).
  Un blocco registra cooldown fisso 24h e esce con **exit 3** (prima era exit 2
  senza registrazione → run-all lo riprovava subito, contro la policy D4).
  Run pulito → `recordSuccess` azzera il cooldown. Scritto anche
  `output/run-summary-<stamp>.json` per il report di run-all. `--force` ignora
  il cooldown (solo dopo verifica manuale).
- Storico: 403 al 15° annuncio su 33 nel run del 23/11 12:45 (14 annunci parziali
  salvati, 2 BIG); blocco registrato postumo, cooldown fino al 24/11 ~14:51 UTC.

## Dati (dettaglio)
- JSON-LD + DOM: prezzo, mq, locali, **camere verificate su planimetria**, bagni, piano, stato, APE, coordinate, agenzia, foto, date pubblicazione/modifica.
- POI Overpass + geocode Nominatim (cache condivisa `core/poi-cache.json`).

## BIG / SMA
- **BIG** ≤160k, ≥2 camere reali, ≥2 locali (bilocali solo convertibili).
- **SMA** ≤150k, esattamente 1 camera (monolocale ≥55m² vale 1). Priorità BIG.
- Whitelist comuni, ≤3km dai centri, POI rank ≥25, no aste/nuda proprietà/seminterrati/non residenziale.

## FLIP
- **Flip**: lavori 600€/m², ROI verde ≥20%, ARV da mediane zona.
- **Negoziazione**: sconto da keyword + giorni dall'ultimo aggiornamento, applicato all'offerta massima.

## Dedup
- **Fonte primaria, priorità massima** in GLOBAL. Vince su tutti gli altri portali a parità di immobile.
- Il sito single-portal in `site/` resta come vista legacy; il punto d'ingresso principale è il sito unificato root.

## Backend XHR — ricognizione 08/12/2026
Probe passivi (`core/response-capture.mjs`, pattern `/api|graphql|search/i`,
profilo persistente headed, HTTP 200 su entrambe le pagine, nessun blocco).

Pagina `/vendita-case/pianoro/?{COMMON_FILTERS}` — endpoint JSON naturali:
- `api-next/geography/geography-lists/` — geografia comune (centro, macrozone).
- `api-next/listing/banners/` — banner pubblicitari.
- `api-next/market-insights/prices/stats/` — serie storica prezzi zona (labels/values).
- `api-next/listing/search-params/` — eco dei parametri di ricerca.
- `api-next/property-map/markers/` — marker mappa (lat/lng, formattedPrice, idGH): incompleto (no mq/locali/titolo).
- `api-next/property-map/agency-markers/` — marker agenzie.
- SDK terzi (braze.eu, datadome): telemetria, ignorati.
- **Nessun payload listing completo sulle pagine SEO `/vendita-case/`** (SSR).

Pagina `/search-list/?…&vrt=…` (ricerca salvata Bologna) — endpoint chiave:
- **`api-next/search-list/listings/?…&pag=N`** → `{ count, totalAds, isResultsLimitReached, results[25] }`
  con `results[].realEstate` (id, uuid, price, title, typology, properties[], advertiser)
  e `results[].seo.url` (`/annunci/{id}/`). Payload listing chiaramente mappabile.

**Decisione: INTEGRATO (additivo, policy D4).** `collectArea()` in `scrape.mjs`
attacca il capture su `/api-next/search-list/listings/i` e usa `cardsFromCapture()`
come fonte preferita per le card (id+url, stessa semantica e stesso URL canonico
del DOM); se il capture è vuoto per la pagina richiesta (tutte le pagine SEO
`/vendita-case/`) fallback ESATTO a `extractCards()` DOM. Nessuna richiesta extra,
navigazione/paging/pause invariati; dettaglio e filtri BIG/SMA invariati.