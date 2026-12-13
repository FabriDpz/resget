# Strategia di scraping — Caasa

## Filtri nativi — 2026-11-21 (ricognizione browser reale, D9)
- **URL filtrata**: `/bologna/bologna/appartamento/in-vendita.html?euro-a=160000&mq-da=40`.
  L'h1 conferma: "superficie maggiore di 40mq … meno di 160000€". 13 pagine, mq min 40.
- `euro-a` = prezzo max (form: Fascia personalizzata → campo "A"); `mq-da` = mq min.
- **TRAPPOLA PAGINAZIONE**: CON i filtri query il vecchio `/page-N.html` dà **404**;
  il sito pagina con **`&page=N`** sulla URL `.html` (letto dai link reali). Adapter
  aggiornato: URL `&page=N` + hasNext su `page=N+1`.
- Il form offre anche "Escludi aste" (radio): non testato via URL, aste filtrate a valle.
- Probe: `probe-archive/probe-agent-caasa.json`; `probeChecks` aggiunti.
- **Verify LIVE headless 21/11: 3/3 ✅** (22 `.result-item`, 18 `ID_`, 141 ClickTag
  sulla listing filtrata) — caasa tollera l'headless; filtri confermati lato server.

## Accesso
- **URL ricerca**: `https://www.caasa.it/bologna/bologna/appartamento/in-vendita.html?euro-a=160000&mq-da=40` (filtrata, vedi sopra).
- **Paginazione**: `&page=N` sulla URL filtrata (il vecchio `/page-N.html` vale solo senza filtri).
- **Aggregatore puro** ("Il motore di ricerca degli immobili in vendita in Italia"): link **ClickTag** che decodificano verso i portali originali (prevalentemente immobiliare.it, qualche trovacasa.it).
- **Anti-bot**: **SEMPRE headed**. `gotoResilient` backoff. Pause umane.

## Dati (card)
- **Card `.result-item` / `[id^="ID_"]`** + **JSON-LD `ItemList`**.
- **realUrl**: decodificato dal ClickTag (`url=`) → link al portale originale.
- Parsing card: prezzo `([\d.]+)\s*€\s*\|`, mq `\|\s*m²\s*(\d+)`, bagni, piano, APE `C\.E\.\s*([A-G])`, agenzia `PROPOSTO DA:`, data (mesi italiani).
- **Camere**: da card → `bedroomsFromText` (dichiarate).
- **Coordinate**: assenti → geocode Nominatim (filtro omònimi). Geocode 18/18 nel test.

## BIG / SMA
- Profili lato script. Esito test: 18 annunci, **0 BIG / 1 SMA** (fascia alta + prezzo-su-richiesta escluso).

## FLIP
- **Flip**: dati card (stato, età) → ARV da prezzo/mq, negoziazione da keyword e giorni. POI rank ok.

## Dedup
- Aggregatore: in GLOBAL perde contro la fonte primaria (immobiliare.it). Il realUrl decodificato aiuta il matching per URL/ID.

## Query di listing — passata per microzona (10/12/2026)
L'area designata veniva interrogata solo a livello comunale: gli aggregatori non
restituiscono in modo affidabile gli annunci delle frazioni/periferie quando la
query è il capoluogo. Ora c'è una **seconda passata per microzona** costruita su
`core/microzone.mjs` (fonte nomi: `FRAZIONI_NOTE`; escluse le frazioni nelle
`ZONE_ESCLUSE` di core/geo.mjs).

- **MICROZONA SUPPORTATA — solo Bologna.** Verifica browser reale 09/12: il sito
  espone una tassonomia di zona **esclusivamente per il capoluogo**, come path
  `/bologna/bologna-zona-{slug}/appartamento/in-vendita.html`. Per Pianoro e San
  Lazzaro di Savena nessun link di zona → restano sulla query comunale.
- **Scoperta a costo zero**: i link di zona vengono letti dalla pagina del listing
  comunale **già aperta** (nessuna richiesta HTTP in più), e passati a
  `microzonaDaSlug()`, che accetta solo le zone contenenti una microzona intera di
  `FRAZIONI_NOTE` e scarta i link di navigazione verso altri comuni/macro-aree
  (es. `bologna-zona-castenaso`) e le zone escluse (colli, valle dello Zena).
  Nel probe 09/12 passano `centro-storico`, `pilastro`, `v-mazzini`, `bolognina`,
  `savena`; scartate `s-vitale` e `v-giuseppe-massarenti` (token abbreviati non
  presenti in tabella: nessun nome inventato).
- **Filtri preservati (D2)**: sui path di zona vengono ri-appesi **gli stessi**
  `?euro-a=160000&mq-da=40` della query comunale. Il fatto che il sito li onori
  anche su quel path NON è stato verificato live (budget live esaurito); se non li
  onorasse, gli annunci fuori soglia vengono comunque scartati dal runner → nessun
  annuncio sbagliato entra nel pool, al massimo pagine in più.
- **Volume**: ≤2 pagine per zona (`MAX_PAGINE_PER_ZONA`), ≤8 pagine totali di
  passata (`MAX_PAGINE_MICROZONE`), stop immediato appena `cards.length >= maxAds`
  (tetto 200/run, D4) e `humanPause` tra una zona e l'altra. Pagine per run:
  8 comunali (misurate nel run 09/12) + ≤8 di microzona = **≤16**, ben sotto le 40 di D4.
- **Dedup**: stesso `seen` Set tra passata comunale e microzone (lo stesso annuncio
  ricompare quasi sempre in entrambe) → nessun duplicato e nessun viaggio in
  dettaglio ripetuto.
- **Fail-closed (D4)**: `checkBlocked` invariato (403/429/CAPTCHA → `BlockedError`
  e stop dell'adapter). Un **HTTP 404** sulla zona (slug inesistente) NON è un
  blocco: viene saltata con log e si prosegue.
- **Provenienza**: `card.area` resta il nome del comune (`Bologna`); la zona
  interrogata finisce nel campo nuovo `card.microzona` (solo log/diagnostica, non
  entra nelle soglie).