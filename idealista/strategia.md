# Strategia di scraping — Idealista (ATTIVO)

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
- Profili lato script. **RENO**: stato strutturato. **STALE**: storico prezzi esposto.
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
