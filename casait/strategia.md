# Strategia di scraping — Casa.it (DIFFERITO: WAF DataDome)

## Stato
- **Adattatore pronto** (`adapter.mjs` + `scrape.mjs`) ma **portale non accessibile**: WAF **DataDome persistente** anche in headed (403 dopo 5 min di backoff). Diverso dal rate-limit transitorio di wikicasa/tempocasa.
- **Nessun aggiramento** del challenge (policy fail-closed). Run rimandato a quando il portale sarà accessibile (profilo utente con sessione manuale, o raffreddamento IP).
- **Verifica a freddo 09/12/2026 23:25**: una singola GET `curl`-equivalente sulla listing
  (`/vendita/residenziale/bologna/?priceMax=160000`, UA Chrome desktop, nessun cookie) →
  **HTTP 403**. Il blocco non è legato al profilo Playwright né al ritmo D4: è sull'IP/UA
  a monte. `casait` resta quindi in `OPT_IN` in `run-all.mjs` (fuori dal run automatico)
  e **non** viene riattivato: un run automatico verso un WAF che risponde 403 consumerebbe
  solo cooldown e rischierebbe di estendere il blocco (D4, fail-closed).
- **Condizione di riattivazione**: 200 sulla stessa GET a freddo, oppure sessione manuale
  completata dall'utente nel profilo persistente (`npm run login` → scelta `casait`) con
  challenge risolto a mano. Solo allora spostare `casait` da `OPT_IN` a `PORTALS`.

## Accesso (quando disponibile)
- **URL ricerca**: `https://www.casa.it/vendita/residenziale/{comune}?prezzoMax=160000` (bologna, pianoro, san-lazzaro-di-savena).
- **Anti-bot**: DataDome. Pause molto lunghe (≥30–60s tra listing, ≥15s tra dettagli), backoff esponenziale sul 403; se persiste STOP graceful.

## Dati (dettaglio) — schema ricchissimo
- **`__NEXT_DATA__.pdp`**: JSON completo con `address.lat/lon` (coordinate native ✅), mq, locali, bagni, prezzo, stato, APE, foto, **POI già integrati** nella fonte.
- **Camere**: dedotte da descrizione (`bedroomsFromText`).

## BIG / SMA / FLIP
- Profili lato script identici agli altri portali. Coordinate native + POI integrati → arricchimento minimo.
- **Flip**: stato strutturato affidabile. **Negoziazione**: date da `__NEXT_DATA__`.

## Dedup
- Fonte primaria ad alta priorità (subito dopo immobiliare.it/idealista). In GLOBAL vince su aggregatori.