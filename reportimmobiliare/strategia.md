# Strategia — Report Immobiliare (reportimmobiliare.it)

Aggiornato: 2026-11-22 (probe live Playwright headed, DOM verificato).

## Tecnologia
- WordPress, tema **Realty** (property / property-status / property-feature CPT).
- ⚠️ **TLS legacy**: curl/fetch HTTP falliscono la handshake; Chromium funziona
  (verificato 22/11) → si usa SEMPRE il browser del runner, mai fetch Node.
- SSR completo, nessun anti-bot riscontrato.

## Listing
- URL: `https://reportimmobiliare.it/property-status/residenziale-vendita/`
  paginazione `/page/2/` … `/page/5/` (46 immobili, ~10 card/pagina al 22/11).
- **Nessun filtro server-side** (prezzo/comune): scarto client dalle card:
  - `.price-tag` "€440.000" → prezzo > 160000 scartato
  - comune da titolo/slug (`h3.title` "BOLOGNA – VIA PUNTA", "MILANO – UPTOWN"):
    whitelist bologna / san-lazzaro / pianoro; lista nera comuni limitrofi
    (Milano, Monza, Castel Maggiore, Casalecchio…) per titoli senza comune
  - badge **VENDUTO** nel markup card → scarto
- Card: `div.property-item` → `h3.title`, `h4.address`, `span.type`,
  `span.status`, `.property-meta .meta-data[data-original-title]`
  (Dimensioni "85 m2", Locali, Camere da letto, Bagni), `.price-tag`.
- id = slug `/property/<slug>/`.

## Dettaglio
- `#property-content p` → descrizione (primo p spesso il quartiere,
  es. "BORGO PANIGALE/BARGELLINO").
- `#property-features li a`: elenco accessori completo con stato:
  **`a.inactive` (fa-times) = accessorio ASSENTE**, `fa-check` = presente.
  L'innerText non distingue → si legge la classe. Riscaldamento Autonomo è
  una feature ("Riscaldamento Autonomo").
- Meta in testa come in listing (`.property-meta .meta-data`).
- ld+json solo **Yoast** (WebPage/BreadcrumbList/ImageObject): nessun dato
  immobile; `WebPage.datePublished` → pubblicatoIl.
- Prezzo "Prezzo su Richiesta" possibile → null (in valutazione nei filtri).
- Piano dal testo descrizione; comune confermato da titolo+descrizione,
  se resta ignoto → scarto fail-closed.

## Anti-bot / ritmo
- Nessun blocco al 22/11. ≤6 pagine listing + dettagli target, pause 2-4s (D4).
- Fail-closed su 403/CAPTCHA.

## probeChecks
- listingUrl residenziale-vendita, cardSelectors `.property-item`,
  linkPattern `/property/[^/]+/`, minLinks 5. Verifica live: exit 0 (22/11).

## Audit filtri nativi (23/11)
- Tema Realty: nessuna form SSR nella listing; ricerca JS via
  GET /wp-admin/admin-ajax.php?action=tt_ajax_search&min_price=&max_price=...
  (endpoint evidente nell'HTML inline, campi completaltform su altra pagina).
- Valutabile in futuro ma richiede reverse dei campi: non adottato.
- NB: TLS legacy risolvibile con curl -k --tls-max 1.2 (HTTP 200): fetch diretto possibile.

## ⚠️⚠️ MIGRAZIONE SITO VERIFICATA (08/12/2026) — ADAPTER OBSOLETO, REWRITE NECESSARIO
Probe headed (profilo persistente, 5 pagine tra diagnosi e verifica):
- **Il WordPress/Realty NON esiste più**: `/property-status/residenziale-vendita/`
  → **404 IIS** ("File or directory not found") sia senza sia con `www`. Anche
  `/search-results/` → 404. L'adapter attuale (listing, card `.property-item`,
  dettaglio `/property/<slug>/`, probeChecks minLinks 5) è interamente obsoleto.
- Nuovo sito: **ASP classico su IIS** (`www.reportimmobiliare.it/web/*.asp`).
  - Listing vendita: `/web/immobili.asp?tipo_contratto=V&language=ita&pagref=113949`
    → HTTP 200, "**Sono stati trovati 23 immobili in elenco**", paginazione 1|2|3.
  - Card SSR: titolo, zona, comune "(BO)", Rif., "150 mq 5 Vani 3 Camere 1 bagno",
    prezzo "€ 535.000". Dettaglio: `/web/immobile_dettaglio.asp?cod_annuncio=<id>&language=ita`
    (id numerico, es. 397855).
  - Form ricerca (POST su immobili.asp, ma **i parametri funzionano anche in GET**):
    `tipo_contratto` (V/A), `cod_categoria` (R/C/U), `cod_tipologia` (3=Appartamento,
    10=Villa…), `cod_provincia` (14=Bologna), `cod_comune` (1247=Bologna; Pianoro e
    San Lazzaro NON in elenco), `prezzo_min`/`prezzo_max` (preset: 200000="Fino a
    €200.000", poi fasce), **`mq_min`/`mq_max` (testo libero!)**, `vani_min`,
    `camere_min`, `cod_ordine` (O08=prezzo crescente).
  - **Filtro GET verificato 08/12**: `?tipo_contratto=V&cod_categoria=R&cod_provincia=14&prezzo_max=200000&mq_min=40&language=ita`
    → HTTP 200, titolo "Cerca case in vendita in provincia di Bologna",
    "**Nessun immobile trovato** / Spiacenti, con i filtri impostati non è stato
    possibile trovare alcun annuncio" → filtri applicati server-side; 0 risultati
    **legittimo** (residenziale BO parte da 220k nella listing base).
    ⚠️ prezzo_max è a fasce: 160000 non è un preset; il preset utile è 200000
    ("Fino a") + filtro client-side ≤160k. mq_min=40 è testo libero.
- **Nessuna modifica applicata all'adapter** in questo audit: il task era estendere
  i filtri nativi, ma qui serve un **rewrite completo** (URL, selettori, id,
  paginazione, probeChecks) — fuori scope, da pianificare come task dedicato.
  Fino ad allora il run di reportimmobiliare fallirà/0 risultati sul 404.
