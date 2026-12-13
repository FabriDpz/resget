# Strategia di scraping — Idealista (ATTIVO)

## Aggiornamento 11/12/2026 — soglia mq per MIC (D18/D27)
- Token `dimensione_40` → **`dimensione_20`** (minimo MIC 20 m²; BIG/SMA 45 m²
  filtrati a valle). ⚠️ `dimensione_20` NON è un preset verificato dal dropdown:
  la semantica `dimensione_N`=min lo prevede, ma al primo run live va confermata
  l'accettazione (un 404 fa saltare la zona fail-closed, D4 — non è un bypass).
  I riferimenti a `dimensione_40` sotto sono storici (probe 22/11, live 09/12).

## Stato
- **ATTIVO**: slug col TRATTINO provincia-comune (`bologna-bologna`, `bologna-pianoro`,
  `bologna-san-lazzaro-di-savena`). Il vecchio `/vendita-case/bologna/` dà 404
  ("l'indirizzo non corrisponde a nessuna pagina").

## Filtri nativi (verificati browser reale 22/11)
- **Prezzo**: token path `con-prezzo_160000` (=max; `con-prezzo-massimo_` → 404).
  142 case ≤160k a Bologna.
- **Superficie**: token **`dimensione_40` = MINIMO mq** (dai link preset del dropdown
  Dimensione: `dimensione_N`=min, `dimensione-max_N`=max; `dimensione-da_40` → 404).
  Combinato: `con-prezzo_160000,dimensione_40/` → 142→81.
- **URL usata**: `/vendita-case/{slug}/con-prezzo_160000,dimensione_40/`,
  paginazione `{base}lista-N.htm` (token preservati).
- Rete client-side su `.item-price` sempre attiva.
- `probeChecks` dichiarate; verify `--live` headed 22/11: **2/2 OK**.

## Accesso
- WAF (DataDome/PerimeterX): **SEMPRE headed**, profilo persistente, pause, backoff.
  Nessun aggiramento; CAPTCHA/403 → STOP D4 + cooldown 24h.

## Dati
- Card `article.item[data-element-id]` → `a.item-link` (/immobile/{id}/), `.item-price`.
- Dettaglio: `.details-property-feature` (mq, locali, bagni, stato, piano, ascensore,
  APE…). No JSON-LD. Camere esplicite dove esposte, altrimenti `bedroomsFromText`.
- **Planimetria**: criterio §2 verificato a valle dove disponibile.

## BIG / SMA / FLIP / Dedup
- Profili lato script. **Flip**: stato strutturato. **Negoziazione**: `dateModified` per i giorni dall'ultimo aggiornamento (lo storico prezzi non è più usato).
- Fonte primaria, priorità alta (subito dopo immobiliare.it).

## Backend XHR — ricognizione 08/12/2026
Probe passivo (`core/response-capture.mjs`, pattern `/api|graphql|search|json/i`,
profilo persistente headed, 1 listing URL `con-prezzo_160000,dimensione_40`, HTTP 200,
nessun blocco). Endpoint JSON che la pagina chiama naturalmente:

| Endpoint | Tipo | Contenuto |
|---|---|---|
| `st4.idealista.it/datalayers/idealista/portal/adResults/viewAdResults.json` | fetch | **Template** datalayer analytics: valori sono placeholder letterali `${resultsAdId}`, `${resultsAdPrice}`… NON dati reali. |
| `st4.idealista.it/datalayers/idealista/portal/adResults/moduleAgency/viewModuleAgencyExpertZone.json` | fetch | Idem: template datalayer, placeholder. |
| `www.idealista.it/menu-api?language=it&u=…` | fetch | Menu utente loggato (nome, avatar, link account/logout, voci menu). Nessun dato annuncio. |

**Decisione: NON integrare.** Nessun endpoint listing con dati strutturati
(prezzo/mq/id reali): il listing è server-rendered nel DOM; gli unici JSON sono
template di telemetria e il menu utente. L'adapter resta DOM-based invariato.
Il helper `core/response-capture.mjs` è disponibile per future ricognizioni.

## Query di listing — passata per microzona (10/12/2026)
L'area designata veniva interrogata solo con 3 query comunali. Ora c'è una
**seconda passata per microzona/quartiere**, costruita su `core/microzone.mjs`
(fonte nomi: `FRAZIONI_NOTE`; escluse le frazioni nelle `ZONE_ESCLUSE`).

- **MICROZONA SUPPORTATA.** Verifica browser reale 09/12: idealista espone
  `/vendita-case/bologna-bologna/{zona}/` e **i filtri si compongono nel path**
  (`/vendita-case/bologna-bologna/zona-barca/con-prezzo_160000,dimensione_40/`):
  la pagina resta filtrata, a differenza di wikicasa. 14 zone di Bologna
  riconosciute come microzone interrogabili.
- **Scoperta a costo zero**: i link di zona sono già nella pagina 1 del listing
  comunale filtrato (nessuna richiesta in più). Vengono passati a
  `microzonaDaSlug()` di core/microzone.mjs, che accetta solo slug contenenti una
  microzona intera di `FRAZIONI_NOTE` e scarta: zone escluse dall'utente
  (`zona-colli`, colli bolognesi), macro-aree di provincia e link "allarga la
  ricerca" (`bologna-provincia`, `appennino-bolognese`, `circondario-imolese`,
  `valle-del-reno`, `terre-di-pianura`…), link di agenzia/SEO (`…-immobiliare-…`).
  Passano nel probe: `barca`, `borgo-panigale-aeroporto`, `centro`,
  `costa-saragozza`, `mazzini-fossolo`, `murri`, `navile`, `pilastro`, `roveri`,
  `san-donato-fiera`, `san-ruffillo-zona-toscana`, `san-vitale-massarenti`,
  `santa-viola`, `savena`.
- **Volume**: ≤2 pagine per zona (`MAX_PAGINE_PER_ZONA`), ≤12 pagine totali di
  passata (`MAX_PAGINE_MICROZONE`), stop appena `cards.length >= maxAds` (tetto
  200/run, D4), `humanPause(2500,4500)` tra una zona e l'altra. Pagine per run:
  6 comunali (misurate il 09/12) + ≤12 = **≤18**, sotto le 40 di D4.
- **Dedup**: stesso `seen` Set per passata comunale e microzone (l'annuncio
  ricompare in entrambe): niente duplicati, niente dettagli ripetuti.
- **Risultati ampliati**: la guardia esistente (`abbiamo ampliato` / `allargato la
  ricerca` / `nessuna corrispondenza esatta`) vale anche sulle zone → area saltata
  con log, mai annunci fuori whitelist.
- **Fail-closed (D4)**: `checkBlocked` invariato (403/429/CAPTCHA → `BlockedError`,
  stop dell'adapter). Solo l'**HTTP 404** sulla zona (slug inesistente) è trattato
  come skip con log, non come blocco.
- **Provenienza**: `card.area` resta il **nome del comune** (idealista lo usa come
  fallback di `comune` in `scrapeDetail`); la zona interrogata va nel campo nuovo
  `card.microzona`, usato solo per log/diagnostica.
