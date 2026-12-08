# Strategia — Grandi Case (grandicasebologna.it)

Aggiornato: 2026-11-22 (probe live Playwright headed, DOM verificato).

## Tecnologia
- Joomla + **RealEstateManager** (com_realestatemanager). SSR completo.
- Portfolio minuscolo: **7 annunci** al 22/11 (1 commerciale 129k, 6 residenziali
  da 179k in su). La ricerca del componente è inaffidabile → **nessun filtro
  server**: si legge la listing completa in pagina unica.

## Listing
- URL unica: `https://grandicasebologna.it/tutte-le-proposte/tutte-le-proposte/785/all_houses`
- Card: `#gallery_rem` → wrapper con:
  - `.okno_R`: `.rem_listing_status` (RESIDENZIALE/COMMERCIALE), `.col_rent` ("In vendita")
  - `.texthouse`: `.titlehouse a` (titolo + href), `.row_text` con `.col_text_1`
    label / `.col_text_2` valore (Mq via `i.fa-expand`, Locali, Camere)
  - `.rem_house_viewlist`: `.price` ("EUR 440.000")
- Link dettaglio: `/tutte-le-proposte/tutte-le-proposte/785/view/<cat>-<nome>/<id>/<tipo>`
  → id numerico = penultimo segmento.
- Scarto in raccolta: non "In vendita", non RESIDENZIALE, prezzo > 160000.
  **Oggi 0 target: legittimo** (minLinks 3 sul totale, minCards 0 nel target).

## Dettaglio
- DOM puro, **nessun ld+json**.
- Prezzo `EUR 179.000` in testa; indirizzo riga
  `Italia, Emilia Romagna, Bologna, 40132, Via Emilia Ponente, 463.`
- Caratteristiche in riga unica: `Categoria: … Tipologia annuncio: … ID Proprietà: …
  Motivazione: … Totale piani: … Condizioni: … Piano Immobile: … Cucina: …
  Disponibilita': … Riscaldamento: … Planimetria: Scarica planimetria`.
- Stats: `Locali: 3  Bagni: 1  Camere: 2  Superfice: 65 Mq`
  (⚠️ typo del sito: **Superfice**, non Superficie).
- Planimetria: anchor "Scarica planimetria".
- Cookie banner Joomla: "Ok, accetto!" / "Disattiva" → dismiss dedicato
  nell'adapter (preferisce Disattiva); dismissCookies core non li matcha.

## Anti-bot / ritmo
- Nessun blocco al 22/11. Pagina unica + 1 dettaglio per annuncio target:
  volumi minimi. Fail-closed D4.

## probeChecks
- listingUrl all_houses, cardSelectors `#gallery_rem .texthouse`,
  linkPattern `/view/`, minLinks 3, minCards 0. Verifica live: exit 0 (22/11).

## Audit filtri nativi (23/11) ? SCOPERTA
- La ricerca GET esiste: `/tutte-le-proposte/tutte-le-proposte/785/search?option=com_realestatemanager&task=search&Itemid=785`
  con `listing_type=2` (acquisto), `listing_status=1` (residenziale), `catid`
  (49=Bilocale, 48=Trilocale, 50=Mono, 47=Attico, 57=Quadrilocale), `pricefrom2/priceto2`.
  HTTP 200 verificato. Contraddice in parte il vecchio commento "ricerca inaffidabile".
- Nessun filtro mq/locali server-side (Bedrooms/Bathrooms solo hidden flag).

## Verifica filtri nativi col browser (08/12/2026) — supportato ma NON adottato (listing piccola)
Probe headed (profilo persistente, 2 URL):
- Base `all_houses`: **8 annunci** (1 commerciale 129k, 7 residenziali 179k–680k;
  nuovo ingresso: trilocale 80mq a 200k). Pagina unica, SSR completo.
- `…/785/search?option=com_realestatemanager&task=search&Itemid=785&listing_type=2&listing_status=1&pricefrom2=0&priceto2=160000`:
  HTTP 200, form di ricerca renderizzata + "**Dati non trovati.**" → 0 risultati
  **legittimo** (nessun residenziale ≤160k; il commerciale 129k è escluso da
  listing_status=1, coerente). Il follow-up del 23/11 è risolto: la search GET
  risponde, ma con 0 target non è distinguibile da una search rotta senza un
  controllo con prezzo alto (non eseguito per risparmiare pagine).
- Decisione: **parametro supportato ma non usato (listing piccola: 8 annunci ≤10)**.
  La listing completa in pagina unica costa 1 GET e il filtro client-side esistente
  è sufficiente; adottare la search filtrata rischierebbe di perdere annunci se il
  componente filtra in modo inatteso. Nessuna modifica all'adapter.
