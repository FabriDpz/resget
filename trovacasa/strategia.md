# Strategia — Trovacasa.it (ATTIVO)

## Stato
- **ATTIVO**: nonostante il gruppo Immobiliare.it S.p.A. (footer), il DB è distinto
  (annunci con agenzie locali non presenti su immobiliare.it) → adapter dedicato.
- Filtri server-side verificati browser reale **22/11** leggendo i `name=` degli input
  nel pannello "+ Altre opzioni".

## Listing filtrata
- `/case-in-vendita/{comune}?PrezzoMax=160000&MqMin=40` (SSR), paginazione `&page=N`.
- **PrezzoMax** (P maiuscola): 3371→196. **MqMin**: 196→118, tutte le card ≥40 m².
- IGNORATI: `SuperficieMinima`, `superficieMinima`, `prezzoMassimo`, `Locali` (client-side).
- ⚠️ Il path senza query redirige alla home al primo accesso su profilo fresco:
  partire sempre dalla URL con query.
- Card `.card.js_card_immobile`: prezzo `.card__price`, `.card__info` ("73 m²", "3 locali").

## Dettaglio
- DOM (no JSON-LD): `.immobileInfo.info`, `.immobileInfo.price`, tag, descrizione dopo
  "Descrizione", coordinate negli script inline (`var latitude/longitude`), foto
  `pic.trovacasa.it/image/{id}/m-c.jpg`. Camere da descrizione o locali-1.

## BIG / SMA / FLIP / Dedup
- Profili lato script. Fonte primaria (gruppo immobiliare): priorità alta in GLOBAL;
  dedup naturale con immobiliare.it per indirizzo+prezzo+mq.

## Query di listing — microzone NON supportate (10/12/2026)
Obiettivo della passata: interrogare anche frazioni/quartieri (`core/microzone.mjs`,
43 microzone su Bologna/Pianoro/San Lazzaro) perché la sola query comunale lascia
scoperta una parte dell'area designata.

- **NON SUPPORTATA.** Ricognizione browser reale 09/12 sulla listing filtrata
  `/case-in-vendita/bologna?PrezzoMax=160000&MqMin=40`: la tassonomia di luogo del
  sito arriva **solo al livello comunale** (`/case-in-vendita/{comune}`); i path
  aggiuntivi esposti in pagina sono **attributi** (tipologia, fascia di prezzo,
  stato, nuove costruzioni), **non zone o frazioni**. Nessun link di zona da
  raccogliere, quindi nessuna URL di microzona verificabile.
- **Perché non forzare uno slug inventato**: il sito redirige i path non riconosciuti
  verso la ricerca comunale/provinciale (lo stesso motivo per cui l'adapter ha già la
  guardia `if (!/case-in-vendita/i.test(atterrato)) throw new BlockedError(...)`, che
  qui resta invariata e non viene indebolita). Una query su
  `/case-in-vendita/pian-di-macina` produrrebbe o un 404 o risultati ampliati fuori
  area → volume sprecato e rischio di blocco (D4), annunci fuori whitelist (D2).
- **Comportamento adottato**: query comunali invariate; dedup per id/URL sul `seen`
  Set esistente (già attivo) e **log esplicito** una volta per run:
  `[trovacasa] microzone non supportate: tassonomia di luogo solo comunale, nessuno
  slug di zona/frazione`. Nessuna richiesta HTTP in più.
- **Copertura microzona nei dati**: nell'output del run 09/12 (161 annunci) solo 25
  card dichiarano una zona e 9 ricadono in microzone note → il buco di copertura su
  questo portale è reale ma **non è colmabile via listing**: è il candidato giusto
  per un arricchimento a valle (geocode + `core/frazione-centri.mjs`), fuori dallo
  scope di questa modifica.
