# Strategia di scraping — Attico.it (ATTIVO)

## Aggiornamento 11/12/2026 — soglia mq per MIC (D18/D27)
- `MIN_MQ` 40 → **20** (minimo MIC; BIG/SMA 45 m² filtrati a valle): URL
  `dimensione-20-qualsiasi-...` e rete client-side `< 20`. Il token
  `dimensione-20` non è verificato live (il pattern accetta {mqMin} arbitrario,
  ma al primo run va confermato; un 404 si tratta fail-closed, D4).
  I riferimenti a `dimensione-40` sotto sono storici (probe 22/11).

## Stato
- **ATTIVO dal 21/11**, filtri server-side corretti il **22/11 (audit filtri)**.
- ⚠️ **TRAPPOLA SCOPERTA**: `/vendita-residenziale/in-{comune}/lista-N` è una listing **NAZIONALE**
  ( annunci di Milano sotto l'URL "bologna"). Il solo segmento location non filtra.

## Listing filtrata (verificata browser reale 22/11 via form "Imposta filtri")
- Pattern: `/vendita-residenziale/dimensione-{mqMin}-qualsiasi-per-{prezzoMin}-{prezzoMax}-in-{Luogo}/lista-N`
- Usata: `dimensione-40-qualsiasi-per-0-160000-in-Bologna/lista-1` → H1 "Immobili in vendita in Bologna",
  49 card Bologna tutte ≤160k e ≥40 m². Pianoro 1, San Lazzaro 4.
- `in-Bologna` (capitalize) = comune; `in-bo,+emilia-romagna` = provincia.
- Paginazione `lista-N`; query param prezzo (`prezzoMassimo` ecc.) IGNORATI.
- Rete client-side prezzo/mq sulle card sempre attiva (li.price, i.icon-mq).

## Accesso
- WAF proprio (gruppo Casa.it) più permissivo di casa.it. **SEMPRE headed**, profilo persistente,
  pause 2-4.5s, `gotoResilient` backoff. Cookie Didomi: "Continua senza accettare".

## Dati
- Card: a[href*="/immobile-"], .title h2 (indirizzo), .zone, .optional-zone (tipologia), li.price, mq/locali.
- Dettaglio: tabella label ("Metri quadri:", "Locali:", "Bagni:", "Condizioni:", "Piano:", …).
- Camere: `bedroomsFromText`. Coordinate: geocode Nominatim nel runner.

## BIG / SMA / FLIP / Dedup
- Profili lato script + whitelist comuni. Generalista: priorità media in GLOBAL (perde contro le fonti primarie).

## Query di listing — microzone NON supportate (10/12/2026)
Obiettivo della passata: interrogare anche frazioni/quartieri (`core/microzone.mjs`,
43 microzone su Bologna/Pianoro/San Lazzaro) perché la sola query comunale lascia
scoperta una parte dell'area designata.

- **NON SUPPORTATA.** Ricognizione browser reale 09/12 sulla listing filtrata
  `/vendita-residenziale/dimensione-40-qualsiasi-per-0-160000-in-Bologna/lista-1`:
  i soli path generati dal sito sono `lista-N` (paginazione) e `mappa-N` (vista
  mappa). **Nessun link di zona/quartiere** è esposto in pagina → nessuna URL di
  microzona verificabile da raccogliere.
- **Il segmento `in-{Luogo}` è affidabile solo a livello comunale**: la "trappola
  scoperta" documentata sopra (con il solo segmento location la listing è
  **nazionale**) vale a maggior ragione per una frazione. Comporre
  `in-Pian-di-Macina` senza verifica restituirebbe risultati ampliati fuori area →
  annunci fuori whitelist (D2) e richieste sprecate che alzano il rischio di blocco
  (D4). Non si forza.
- **Comportamento adottato**: query comunali invariate; dedup per id/URL sul `seen`
  Set esistente (già attivo) e **log esplicito** una volta per run:
  `[attico] microzone non supportate: listing indicizzato solo su slug comunali
  (lista-N/mappa-N), nessuna tassonomia di zona esposta`. Nessuna richiesta HTTP in più.
- **Copertura microzona nei dati**: nell'output del run 09/12 (57 annunci) 39 card
  dichiarano una zona, distribuite su `{bologna: 51, san-lazzaro: 5, pianoro: 1}` →
  la zona arriva dalla **card** (`.zone`), non dalla query: la copertura esiste già
  senza passare per il listing.
