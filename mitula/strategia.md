# Strategia di scraping — Mitula

## Accesso
- **URL ricerca (dal 22/11)**: endpoint **`/find?geoId={id}&operationType=sell&propertyType=apartment&maxPrice=160000&minArea=40`**, generato dal pannello Prezzo del sito e verificato browser reale.
  - geoId: **Bologna=R43172, Pianoro=R43050, San Lazzaro di Savena=R43173** (3 comuni coperti).
  - Bologna: 276→171 con minArea=40; tutti i prezzi ≤160k, mq ≥40. Paginazione `&page=N`.
  - ⚠️ La vecchia URL SEO `-160000-euro` significa "**INTORNO a** 160000" (card fino 179k+): abbandonata.
  - ⚠️ **Fallback**: con 0 risultati esatti il sito mostra "l'abbiamo ampliata" + annunci fuori filtro → guardia sul messaggio (area saltata) + rete client-side sui data-attr card.
- **Aggregatore puro** (piattaforma Lifull/Thribee): rimanda ad altri portali. **Nessun viaggio in dettaglio** — i dati card bastano.
- **Anti-bot**: **SEMPRE headed**. `gotoResilient` backoff. Pause umane.

## Dati (card)
- **`data-listingid`** + attributi card: prezzo, locali, bagni, mq, zona, età annuncio, fonte.
- **JSON-LD `SearchResultsPage`** come conferma.
- **Camere**: da card/descrizione → `bedroomsFromText` (dichiarate).
- **Prezzo null**: "Consultare il prezzo" → `prezzo=null` → **escluso** da BIG/SMA ("budget non verificabile", fix fail-closed).

## BIG / SMA
- Profili lato script sui dati card. Esito test post-fix: 15 annunci, **1 BIG / 4 SMA** (prima del fix prezzo-null erano 7 BIG falsati).

## FLIP
- **RENO/STALE**: dati card limitati (no stato strutturato, no date precise) → score prevalentemente da prezzo/mq e keyword. Valore principale: copertura + dedup.

## Link e verifica origini (dal 09/12)
- **Quirk tracker**: le URL `adclickdetail/<id>` salvate invecchiano (parametri
  `t_pvid` firmati) → 404 "non è più disponibile" **anche per annunci VIVI**.
  Il link vero è il tracker base64 in `data-clickdestination` delle card:
  `https://clk.thribee.com/click?...&timestamp=...&sign=...` (firmato, scade).
- **Refresh**: `node mitula/refresh-links.mjs --resume <json>` rilegge il listing
  `/find` dei 3 comuni e aggiorna `ad.url` col tracker fresco (`linkRefreshAt`).
  `decodeClick` nell'adapter conserva il tracker, non la detailPageUrl.
- **Percorso origine**: tracker fresco → o portale origine diretto, o scheda
  interna `immobiliare.mitula.it/adclickdetail/<id>?...&type=traffic` con link
  "Contact from <Origine>" (altro tracker thribee) → annuncio originale.
  A volte il contact tracker rimbalza su `pisos.mitula.com/botalert`: NON è
  l'origine → esito `sconosciuto`, retry con paginaViewId fresco, mai `vivo`.
- **`fonteAggregata`**: `parseFonteCard` gestisce le code lunghe
  ("in Wikicasa - Bologna - Santa Viola - Tempocasa" → fonte+agenzia).
- **Policy utente 09/12**: esito `morto` **NON esclude** da BIG/SMA — badge
  "⚠ link" nel sito, l'utente telefona comunque (annunci riattivabili).
- `ad.urlOrigine`: URL dell'annuncio originale verificato → link diretto nel sito
  e descrizione backfillata dall'origine (rivela difetti invisibili nella card,
  es. seminterrato C2 o comune reale diverso).

## Dedup
- **Mitula ≡ Trovit**: stesso DB Lifull/Thribee (`data-listingid` mitula = `data-retis-id` trovit). Dedup per prezzo/mq/zona (ID formato diverso → no regola shared-ID).
- Aggregatore: in GLOBAL perde sempre contro la fonte primaria originale.
## Backfill descrizione: selettori verificati col browser reale (09/12 pom.)
- **Wikicasa senza "Rif:"** (30975552, Cento listato Borgo Panigale): il
  contenitore descrizione è un div SENZA classi/id. Euristica in
  `extractOriginDescription`: testo dopo la riga "Salva" (toolbar), taglio a
  "Leggi tutto"/"Informazioni principali", paragrafi ≥60 char non-boilerplate.
- **Casa.it**: dopo "Descrizione" c'è il selettore lingua (Italiano/English/
  Français/Deutsch, fino a 4 righe); le schede ASTA non hanno "Caratteristiche"
  subito → delimitatori estesi ("Leggi tutto" lowercase, Dettagli, Indirizzo…).
  DEAD_RE: il 404 soft dice "questo annuncio non sembra esserci più".
- **Casi risolti** (13 origini, Flusso 1, ritmo D4): Cento (comune reale →
  escluso), nuda Algardi 55146042, nuda John Cage 54693446 (usufruttuaria 62),
  San Savino 52070079 (a reddito fino 10/2026), Milliario 55116101 (rendering IA,
  bilocale ipotizzato), 8 card asta Rosaspina 6 (esecuzione 284/2025:
  55326726/55348930/55335075/55336941/55324977/55333845 + idl/37686243 morta).
- Il tracker thribee in Playwright dà spesso 'sconosciuto' (rimbalzo scheda
  interna): il fallback su `ad.urlOrigine` già nota è la via affidabile; il
  backfill riuscito setta `descrizioneDaOrigine` (mai riaperto a ogni run) e il
  redetail notturno non lo risovrascrive.

## Query di listing — microzone NON supportate (10/12/2026)
Obiettivo della passata: interrogare anche frazioni/quartieri (`core/microzone.mjs`,
43 microzone su Bologna/Pianoro/San Lazzaro) perché la sola query comunale lascia
scoperta una parte dell'area designata.

- **NON SUPPORTATA — id proprietario non derivabile.** Il luogo su mitula è espresso
  **solo** dal `geoId` numerico/alfanumerico del gruppo Lifull (`R43172` Bologna,
  `R43050` Pianoro, `R43173` San Lazzaro): **non esiste un geoId per frazione**
  derivabile senza inventarlo, e inventare id è esplicitamente vietato (rischio di
  query fuori area e di risultati ampliati).
- **Nessun parametro testuale alternativo sicuro**: l'unico campo libero della
  piattaforma (`freeText`) matcha la **PROVINCIA**, non il comune (vedi trovit:
  `freeText=bologna` → annunci di Monterenzio). Usarlo porterebbe annunci fuori
  whitelist, violando D2 e gonfiando il volume → **non si fa**.
- **Comportamento adottato**: le 3 query comunali restano invariate; dedup per
  `data-listingid` sul `seen` Set esistente (già attivo) e **log esplicito** una
  volta per run: `[mitula] microzone non supportate: geoId numerico proprietario
  Lifull non derivabile per frazione; nessun parametro testuale alternativo
  (freeText matcha la provincia)`. Nessuna richiesta HTTP in più.
- **Copertura microzona già presente nei dati**: nell'output del run 09/12
  (200 annunci) 105 card dichiarano una zona e compaiono già frazioni reali come
  `Pian di Macina`, `Musiano`, `Rastignano` → il DB Lifull espone la frazione nel
  testo della card pur con query comunale. La copertura aggiuntiva qui sarebbe
  limitata e non vale il rischio di blocco (D4).
- **Fail-closed invariato**: la guardia "risultati ampliati"
  (`l'abbiamo ampliata` / `Non abbiamo trovato corrispondenze esatte`) continua a
  saltare l'area; 403/429/CAPTCHA → `BlockedError` + cooldown.
