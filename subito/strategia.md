# Strategia di scraping — Subito.it

## Aggiornamento 11/12/2026 — soglia mq per MIC (D18/D27)
- `szs=45` (D17, solo BIG/SMA) → **`szs=20`**: superset dei tre profili, MIC
  (monolocali) ha minimo 20 m². Anche la rete client-side in collectListings
  passa da `< 45` a `< 20`. BIG/SMA (45 m²) restano filtrati a valle da
  `core/filters.mjs`. Gli URL con `szs=40` citati sotto sono storici (probe 21/11).

## Filtri nativi — 2026-11-21 (ricognizione browser reale, D9)
- **URL filtrata**: `/annunci-emilia-romagna/vendita/appartamenti/bologna/?pe=160000&szs=40`.
- **`pe` = prezzo MASSIMO, `ps` = prezzo MINIMO (trappola!), `szs` = mq minimi.**
- 484 risultati vs 1379 senza filtri (−65%). `__NEXT_DATA__` invariato; paginazione `&o=N`.
- Probe: `probe-archive/probe-agent-subito.json`; `probeChecks` con asserzione `nextData: true`.
- Verify da archivio: OK. Live headless 21/11: 45 card ✅ (i filtri reggono lato server);
  `__NEXT_DATA__` non misurato dal probe Playwright → inconcludente (verificato nel
  browser reale; l'adapter comunque fa STOP graceful se assente).
- detectAuction client-side invariato (le aste restano filtrate a valle).

## Stato
- **ATTIVO**: URL corretta con slug regione `/annunci-emilia-romagna/vendita/appartamenti/bologna/` (il vecchio `/annunci-bologna/...` dava 404). Dati da `__NEXT_DATA__`.
- Portale P2P/generalista ad alto valore per il flip (privati, no provvigione).

## Accesso
- **URL ricerca**: `https://www.subito.it/annunci-emilia-romagna/vendita/appartamenti/bologna/?pe=160000&szs=40` (filtrata, vedi sopra).
- **Anti-bot**: **SEMPRE headed**, profilo persistente, pause lunghe, backoff. Nessun aggiramento.
- **Login (08/12/2026)**: sessione manuale attiva nel profilo (opzionale, annunci pubblici).
  Gotcha verificati col probe: `/utente/login` è **404 anche da loggato** (la loginUrl del
  registry è la home); i marcatori di sessione stanno su `areariservata.subito.it`
  (logout/annunci/messaggi) in un **dropdown chiuso** → il check sessione usa
  `waitFor attached`, non `isVisible` (fix in login-all.mjs + auth-registry.mjs).

## Dati (attesi)
- `__NEXT_DATA__` JSON: prezzo, mq, locali, descrizione, foto, venditore (privato/agenzia), data pubblicazione.
- Camere da descrizione (`bedroomsFromText`). Coordinate assenti → geocode Nominatim.

## BIG / SMA / FLIP
- Profili lato script + whitelist comuni. **Flip**: punto di forza (privati, età annuncio). **Negoziazione**: keyword e giorni dall'ultimo aggiornamento.
- **Affitti da privato (23/11)**: NON scartati in collectListings — restano esclusi da BIG/SMA (`detectAffitto`) ma alimentano la sezione **Lead privati** del sito se in scope con gli altri filtri (`leadAffittoPrivato`, regola utente: contatto manuale per interesse alla vendita). Affitti da agenzia scartati a monte come prima.

## Dedup
- Fonte P2P ma ad alta priorità (subito dopo i generalisti). In GLOBAL vince su aggregatori.