# Colli BO/MO — fronte speciale di ricerca (D15)

**Separato dal radar storico.** Questa cartella è un portale sintetico
(`id: 'colli'`) che aggrega fonti già usate dal progetto, ma:

- non è registrato in `run-all.mjs` → `npm run radar` NON lo tocca;
- si lancia solo con `npm run radar:colli` (= `node colli/scrape.mjs`);
- dichiara `profile: 'colli'`: è l'unico segnale con cui `core/runner.mjs`
  passa al ramo Colli (`enrichColliAds` → `applyClimaAds` + `applyQuotaAds` →
  `applyColli`). Tutti gli altri adapter (senza `profile`) eseguono il codice
  storico invariato;
- scrive solo in `colli/output/`; le cache sono dedicate
  (`core/colli-cache.json`, `core/clima-cache.json`, `core/quota-cache.json`,
  `core/poi-cache-colli.json`);
- nel sito finisce in `payload.colli` (chiave propria): gli annunci Colli NON
  entrano in `global.ads`, né nel dedup, né nel ledger, né nei profili BIG/SMA.

## Obiettivo (dall'utente, 09/12/2026)

Casa sui colli/appennino bolognese e modenese:

| Criterio | Tipo | Soglia |
|---|---|---|
| Budget | hard | 25.000 € target, **40.000 € tetto** (D24, 10/12/2026; era 30.000 €) |
| Condizioni | hard | discrete o meglio (no ruderi/da demolire) |
| Posto camper | hard | ≥ 6,7 m (testo/dimensioni) |
| Ingresso indipendente | hard | dal testo |
| Orto / terreno | hard | dal testo |
| 2 camere, 1 bagno, cucina | hard | campi strutturati o testo |
| Comune nei 28 del fronte | hard | `core/colli-config.mjs` |
| Vendita piena residenziale | hard | no affitto/asta/nuda proprietà/locato/quota/trattativa riservata |
| Superficie ≥ 40 mq | hard (se nota) | fail-open se assente |
| **Clima luglio ≥ 5 °C sotto Savena** | **hard** | ERA5-Land, celle 0,01°, 2020-2024, media delle massime: Savena 32,0 °C → serve ≤ 27,0 °C |
| **Quota ≥ 600 m s.l.m.** | **hard** | D24 (10/12/2026): OpenTopoData `srtm30m` sulle coordinate dell'immobile, fallback `open-elevation`; cache `core/quota-cache.json` |
| Ferrovia ≤ 10 km | soft (+punti) | stazioni verificate Nominatim |
| Centri vitali vicini | soft (+punti) | rank POI ≥ 15 o capoluogo ≤ 5 km |
| Trekking / scorci | soft (+punti) | dal testo |
| Prezzo ≤ 25k | soft (+punti) | bonus target |

Esiti: `Selezionato` (13/13 hard), `Quasi idoneo` (tutti gli hard valutabili ok,
oppure ≥ max(5, tot-3-na)), `Escluso`. Clima e quota non valutabili (senza
coordinate o con API irraggiungibili) non possono mai produrre "Selezionato".

## Fonti

| Fonte | Stato | Note |
|---|---|---|
| flatsearch | **ATTIVA** | 16/28 comuni (tutti i BO) con slug `municipality-*` VERIFICATI da `flatsearch/probe/recon-filtri.json` (spazi `%20`, mai trattini). `price_max` onorato dal server (verificato con 30000 il 09/12; dal 10/12 l'adapter passa `PREZZO_MAX` = 40000, stessa forma di query). `surface_min` volutamente NON imposto (rustici con mq assenti/sottostimati). **Nessun floor 15.000 €**: la fascia 1k-40k è il target del fronte (floor plausibilità: 1.000 €). Dettaglio: JSON-LD `@graph` (geo reali, mai regex su "lat") + `.meta-card__*`. |
| wikicasa | DIFFERITA | Parser dettaglio pronto (province-agnostic). Il listing storico usa il path SEO `/vendita-case/<slug>/prezzo-fino-a-160000/` (le query sono ignorate dal server): per il fronte serve verificare la forma `prezzo-fino-a-40000` e gli slug dei 28 comuni + `/vendita-case/provincia-mo/` (mai osservata). Probe HTTP 09/12: **403** (WAF anti-fetch; con Playwright il portale storico funziona). Attivare `FONTI.wikicasa` solo dopo `npm run probe:verify -- --id colli --live` o Flusso 1 su browser reale. |
| subito | DIFFERITA | LIST-ONLY da `#__NEXT_DATA__`; la ricerca storica è hard-coded su appartamenti/Bologna. Per il fronte servono i path per tipo immobile (`case-indipendenti`, `ville`, `rustici-casali`) e la provincia MO, con `pe=40000` (prezzo max) e `COMUNI_OK` esteso ai 28. Probe HTTP 09/12: **403**. Stessa procedura di sblocco di wikicasa. |
| idealista | NON TENTATA | Anti-bot più aggressivo del progetto; valutare solo se le altre fonti non bastano. |

Slancio futuro: gli slug flatsearch dei 12 comuni MO si ricavano con un probe
di `https://flatsearch.it/properties/sale/province-modena` (pagina provincia →
link `municipality-*`), stesso metodo di `recon-filtri.json`.

## Ritmo e policy (D4, invariata)

- ≤ 2 pagine per comune (16 × 2 = 32, dentro il tetto D4 di 40 pagine/run),
  pause umane 2,4-4,2 s tra pagine, 1,8-3,2 s tra comuni;
- tetto 150 card/run (sotto i 200 di D4);
- fail-closed: CAPTCHA/403/429 → `BlockedError`, cooldown 24h in
  `core/portal-health.json` (chiave `colli`), nessun aggiramento;
- un 403 dal profilo Playwright con browser reale leggibile = blocco
  per-cliente, non DOM cambiato: attendere 24-48h e ritentare a freddo.

## Verifiche fatte (09/12/2026)

- `node core/verify-colli.mjs`: 38/39 centri verificati via Nominatim
  (`stazione:Castelnuovo Rangone` assente → riga null, ignorata dai bonus);
  cache in `core/colli-cache.json`. Da ricontrollare: `stazione:Pianoro`
  (~6,5 km a nord del capoluogo, plausibile ma non confermata sul campo).
- Riferimento climatico `rif:savena` = Savena, Monte Donato, Bologna
  (suburb Nominatim, 44.4669/11.3768, quota 84 m): media massime luglio
  2020-2024 = **32,01 °C** (155 giorni) → soglia idoneità **≤ 27,01 °C**.
  Cache: `core/clima-cache.json`.

## Verifiche fatte (10/12/2026, D24 — sorgenti altimetriche)

Per il nuovo hard "quota ≥ 600 m" sono state confrontate 4 sorgenti pubbliche
senza chiave, su 8 punti noti del fronte (Savena 84 m, Monzuno ~790 m,
Rioveggio ~635 m, Zocca ~780 m…):

| Sorgente | Esito |
|---|---|
| Open-Meteo `data/elevation` | **SCARTATA**: dal 10/12 risponde 401 "Invalid API key" (richiede chiave) |
| ERA5-Land `archive-api` (campo `elevation`) | **SCARTATA**: è la quota della CELLA di griglia ~0,1° (≈11 km), non del punto — errori fino a ~250 m su threshold di 600 m |
| **OpenTopoData `srtm30m`** | **SCELTA come primaria**: batch fino a 100 punti per GET (`locations=lat,lon\|…`), status `OK`, valori puntuali (Monzuno 788 m vs 786 m ERA5 griglia fine), rate limit pubblico ~1 req/s |
| `api.open-elevation.com` | Fallback: stessa forma batch, valori float, verificata OK (Monzuno 795 m) |
| Open-Meteo `forecast` (campo `elevation`) | Non usata: griglia ~1 km, meno precisa di srtm30m puntuale |

Cross-check dataset OpenTopoData `aster30m` sugli stessi punti: scarti ≤ 11 m
→ la soglia 600 m è robusta rispetto alla scelta del DEM.

## Comandi

```bash
npm run radar:colli                     # run del fronte (headed, profilo colli/profile/)
node colli/scrape.mjs --max-ads 60      # run ridotto
node colli/scrape.mjs --retry-failed --resume colli/output/annunci-<stamp>.json
npm run build                           # rigenera il sito (payload.colli incluso)
npm run probe:verify -- --id colli --live --headless   # asserzioni adapter
```

## Modifica criteri (10/12/2026, D24)

Richiesta utente: budget alzato a **40.000 €** (tetto hard; il target soft
resta 25.000 €) e nuova **quota minima 600 m s.l.m.** come hard AGGIUNTIVO al
criterio climatico (entrambi obbligatori per "Selezionato"; ora 13 hard).
Le sezioni "Primo run" e "Verifiche 09/12" qui sotto restano come registro
storico (soglie dell'epoca: ≤30k, 12 hard). Effetti attesi: con 40k si
riaprono i comuni appenninici alti (Castiglione dei Pepoli, Camugnano,
Lizzano… e il lato MO quando gli slug saranno verificati), e la quota 600 m
rende esplicito il vincolo che il criterio climatico già implicava di fatto
(~700 m per −5 °C a luglio): i due filtri insieme selezionano l'Appennino
medio-alto.

## Primo run — esito (09/12/2026, headed)

Run completo su flatsearch (16 comuni BO, ≤2 pagine/comune, 8,9 min):

- **18 card** raccolte da 7 comuni (Sasso Marconi, Valsamoggia, Monzuno,
  Marzabotto, Monterenzio, San Benedetto V.d.S., Castiglione dei Pepoli,
  Vergato); gli altri 8 comuni BO non avevano residenziale ≤30k.
- **15 scarti motivati** dell'adapter (9 aste, 4 non residenziali/terreni,
  2 superficie <40 mq) → `scarti-*.json`.
- **3 annunci accettati** → 0 Selezionati, **2 Quasi idonei** (10/12 hard),
  1 Escluso (7/12). `failed 0`, `blocked null`.

**Il criterio climatico è il discriminante reale.** I 3 annunci geocodificati
stanno tutti tra 267 e 397 m s.l.m. (bassa/media collina): a luglio misurano
29,6-29,8 °C, cioè solo **2,2-2,4 °C sotto Savena** — sotto la soglia hard di
5 °C (serve ≤27,0 °C). Per scendere di ≥5 °C a luglio serve quota ≈700 m+
(conferma: Zocca capoluogo, 750 m → 26,44 °C, delta 5,57 ✓ nel test sintetico).
Nessun annuncio ≤30k nei comuni appenninici alti BO osservati in questo run.

Conseguenze operative (da decidere con l'utente, non applicate d'ufficio):
- il bacino realmente idoneo al clima è l'**appennino alto** (≥700 m): in BO
  restano poche frazioni alte; il grosso è nei **12 comuni MO** (Zocca,
  Montese, Fanano, Sestola, Riolunato, Frassinoro…), oggi DIFFERITI perché gli
  slug flatsearch di `province-modena` non sono ancora verificati;
- ampliare le fonti (probe wikicasa/subito, slug MO) è il passo necessario per
  trovare "Selezionati"; il clima resta hard come richiesto.

Nota POI: Overpass (overpass-api.de e overpass.kumi.systems) ha risposto 502/HTML
per tutto il run → i POI sono degradati a best-effort (bonus "centri vitali" da
coordinate, geocoding fallback capoluogo). Non blocca il run né i criteri hard.
