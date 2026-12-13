

## Stato 2026-11-28 (pomeriggio) — Facebook nel sito locale

`build-site.mjs`: il portale `facebook` non è più nella sezione *Differiti* ma in `ACTIVE`
(`{ dir: 'facebook', id: 'facebook', name: 'Facebook' }`). Il generatore aggrega l'ultimo
`output/annunci-*.json` (run #5: 17 annunci) con dedup, profili BIG/SMA correnti, flip, ledger e mappa.
Build: 933 annunci → 372 unici, 36 portali attivi, Facebook 17 (0 BIG / 0 SMA, 4 geocodati → 4 pin in mappa).
Sito servito da `node chat-server.mjs` su http://localhost:8787, che rilegge `data.js` dalla mtime:
nessun riavvio necessario dopo una build.
# Strategia — Facebook Marketplace e gruppi

## Stato 2026-11-28 — Fix G: gate sulle offerte e cromo delle card-only
Run di conferma #5 (`annunci-2026-11-26-22-45.json`, 21.4 min): **29 card → 17 annunci, 12 scarti,
geocoding 4/17, 0 BIG/SMA, 0 blocchi**. Fix F validato sul dato reale: **0/17** testi con coda commenti
e `mq 104` presente. Restavano due sorgenti di sporcizia, corrette lo stesso giorno.

1. **Gate offerte (`eOfferta`)** — un post che **cerca** casa può citare vendite di altri
   ("se conoscete qualcuno **che vende**"): `RE_OFFERTA` leggeva il verbo come offerta del poster e
   annullava il filtro domande (`P26399019719717474` tra gli annunci con `prezzo = 320000`, che nel post
   è il **budget**). `RE_OFFERTA_DI_TERZI` neutralizza i verbi attribuiti a terzi
   (`che|cui|qualcuno|chi|persone|gente|agenzie|privati|costruttori … vende/vendono/cede/offrono/propongono`)
   e il verdetto si basa sull'**apertura** (primi `LUNGHEZZA_APERTURA = 200` caratteri): chi apre con una
   richiesta sta cercando; chi apre con "Vendo trilocale … cerco solo persone serie" resta un annuncio.
   `RE_CONTRODOMANDA` ha priorità assoluta. Replay offline: respinge **solo** il falso positivo, illeso
   il resto.
2. **Cromo delle card-only** — le card listing senza `postHref` (Fix B) hanno il `hint` del feed come
   **unica** fonte, e il feed anteprime il chip autore ("Elena Ferrante 9 ore fa … · "), che finiva nel
   **titolo** (`titoloSrc = desc.split('\n')[0]`). Nuova **`tagliaChipApertura`**, applicata solo al
   `card.hint`: stacca il prefisso fino al primo `·` **solo se** contiene una traccia temporale e **non**
   dati d'annuncio (`€`/mq/locali/camere), così un titolo legittimo non viene mozzato. Il chip può essere
   incollato al tempo ("Angela Todeschinicirca un'ora fa") → si scorre a caratteri, non a parole.
   `CROMO_FB`: plurali dei tempi (`orar\w*` **non** matcha "ore"), `circa un'ora fa`,
   `\bMessaggi\w*` **più** lookbehind per la forma incollata (`BORZONASCAMessaggiob`),
   `[A-Za-z0-9]{1,8}\.com` (token dell'alt-text foto). `RE_INIZIO_COMMENTI`: `Vedi meno`,
   `Scrivi un commento`.
   **Scelta**: i chip Marketplace `+N € · Città` **restano** — su quelle card sono l'unico prezzo/luogo;
   rimuoverli lascerebbe il testo vuoto, e il filtro centrale (comune non ammesso/distanza) li scarta
   comunque.
3. **Nessun bug di scrittura**: il `descrizione` del run #5 conteneva cromo oggi rimosso perché i pattern
   sono stati scritti **dopo** quel run (verificato: la stessa stringa del JSON, passata in
   `spogliaCromo`, esce pulita). Non c'è un secondo percorso che popola il campo — l'unica scrittura resta
   `descrizione: cleanTitle(desc)`.

**Verifica**: `clean-cromo.mjs` **14/14**; replay offline sui 5 testi card-only reali:
`L1770279457374314` 944→673 char ("Vendo a Porto Garibaldi…"), `L1457496425858603` 916→397
("Si affittano due stanze…"), `L1618322076171675` 1205→969 ("NUOVA COSTRUZIONE IN VENDITA").
**Da fare**: run headed #6 (`eOfferta` + pattern cromo non ancora eseguiti dal vivo).
**Noto e accettato**: le card-only che sono **solo** chip Meta (`L1878792209963236`,
`L1443849687371928`) restano povere per natura; `extractPrezzo` prende il **max** dei candidati 15k–2M,
perciò un chip `+47000 €` batte il "7000 €" nel testo.

## Stato 2026-11-27 (sera tardi) — Fix E2: nei permalink la storia è nel dialog, non nel feed
Il terzo run headed (`fb-run-27b`: 22 card → **12 annunci**, 10 scarti, geocoding 1/12, 0 BIG/SMA, 0 blocchi)
ha lasciato un difetto che il Fix D non sfiorava: **4 annunci con titolo e dati incoerenti** (il prezzo era
giusto, il testo no). La causa, dopo tre probe sul DOM, **non erano i commenti**: era lo **scope sbagliato**.

- FB apre i permalink di gruppo in un `[role="dialog"]` sovrapposto al feed, ma `[role="main"]` **resta il
  feed**: contiene altre storie (nel caso "Vendo trilocale mq. 104 a Buccinasco €455.000" dentro `main` c'era
  "Cerco badante convivente"). Eleggere "il `div[dir="auto"]` più lungo della pagina" significava leggere
  l'annuncio **sbagliato**.
- Gli utenti del gruppo, poi, commentano con annunci loro: il marcatore strutturale è
  `el.closest('[aria-label^="Commento di"])` (i DOM FB sono più profondi di 25 livelli, una camminata di
  `parentElement` non ci arriva). I blocchi appaiono **doppiati** (2 dialog identici, 22 `role=article`
  per 11 commenti).

Misure in `facebook/adapter.mjs`:

1. **`DETAIL_FN` riscritta e autocontenuta**: raccoglie i blocchi **per contenitore** (dialog prima del
   feed), esclude strutturalmente il sottoalbero dei commenti, isola la storia bersaglio e restituisce
   `scope` (`dialog:anchored` | `dialog` | `main` | `none`) per la diagnosi. ⚠️ **Vincolo non negoziabile**:
   `page.evaluate` serializza solo il *corpo* della funzione, quindi ogni funzione/costante di modulo
   referenziata dentro `DETAIL_FN` genera un `ReferenceError` nel browser → la logica è duplicata (inline +
   `isolaStoria` esportata) e le due copie vanno tenute allineate.
2. **Ancoraggio al `<title>`**: è `<nome gruppo> | <incipit storia> | Facebook`, quindi il segmento centrale
   (scartato `Facebook`), normalizzato (lowercase, NFD, solo lettere/cifre) e tagliato a 28 caratteri,
   identifica la storia richiesta. Fallback conservativo: primo blocco non-commentato prima di una traccia
   di commento. `extra` (i commenti) **non viene mai sommata** al corpo.
3. **`extractVia` consapevole del chip autore**: `{0,3}` token maiuscoli era troppo permissivo e inglobava
   "Nome Cognome" dell'autore; `RE_CHIP_AUTORE` rimuove la coda maiuscola solo se ricompare subito dopo
   come `Nome … ·`.
4. **`tagliaCommenti` declassato a guardia**: lavora sul testo già isolato, non è più la correzione
   principale (tiene i repost, dove il corpo arriva come stringa unica).
5. **`card.hint` eliminato dalle card navigate** (Fix F, 28/11): `scrapeDetail` concatenava **sempre**
   `data.main` + `card.hint`, cioè la storia del permalink *più* il testo della card letto nel feed. Quando
   il dettaglio era leggibile, lo `hint` aggiungeva la sporcizia del feed (coda "Mi piace / Rispondi", chip
   autore, righe dell'annuncio accanto) a un testo già pulito, e gli estrattori ripescavano prezzo/via/mq
   dal blocco sbagliato (`extractPrezzo` prende il **max**: un prezzo errato più alto elimina quello vero)
   → ora `corpo = storia`, e lo `hint` è ammesso **solo** per la card listing senza `postHref` (canale
   morto, Fix B), dove non esiste pagina da aprire.
   **Non è stata tenuta una riserva "storia corta → feed"**, pur essendola scritta e poi rimossa: in
   `probe-scarti.txt` il dialog di `P2301328293982742` è `[S] Vendo garage Bologna` + `[C] Vendo posto auto
   … mq 18 … € 89.000 … Piazza San Francesco`, e quel `[C]` è il commento di un altro utente che pubblicizza
   un altro annuncio. Facebook lo mostra anche sotto la card nel feed, quindi il fallback avrebbe riportato
   in vita il difetto di Fix E2. Storia illeggibile su card navigata → **scarto** (fail-open sui campi
   mancanti, fall-closed sull'attribuzione).

6. **`extractMq` riconosce anche l'etichetta prima del numero** (28/11, scoperto dal caso di
   regressione Fix F): la storia buona scrive "Vendo trilocale **mq. 104**", ma `MQ_RE` matchava solo la
   forma "104 mq" → `superficieMq = null` anche con testo perfettamente pulito. Aggiunta
   `MQ_RE_ETICHETTA` (`mq`/`m²`/`metri quadrati` + eventuale `:` o `.` + numero), stesso range 10–2000.

Test offline `facebook/probe/clean-cromo.mjs`: **11/11 verdi** (caso 9 riscritto perché simulava una
situazione ora impossibile, caso 10 nuovo su `isolaStoria`). Verifica live end-to-end su 5 permalink
inquinati: `P10165303131334153` → "Vendo trilocale mq. 104 a Buccinasco… Euro 455.000", prezzo 455000,
privato true; `P10165294624009153` → "Vendesi piccolo appartamento… Piansano (VT)", 30000. Gli altri tre
sono **scarti corretti**, motività confermata dal dump: due sono richieste d'acquisto ("Cerco casa da 3
locali in poi, minimo 60mq. Budget 230k"; "Siamo una famiglia alla ricerca di una casa di grandi
dimensioni…", i cui "70/400 mq" sono requisiti, non dati) e uno ha come storia il solo titolo "Vendo
garage Bologna" (<40 caratteri dopo la sanificazione).

**Il geocoding residuo (1/12) non è un bug**: `core/enrich.mjs` impone `MAX_GEOCODE_KM = 12` e respinge le
coordinate fuori area, `raggioComuneKm` 30 km solo con `place:true`, e tutte le query richiedono
`comune`. I post dei gruppi raramente dichiarano un comune dell'area (Bologna e provincia), quindi la
maggior parte **deve** essere scartata dal geo-controllo. La guardia va rispettata, non aggirata (D4).

## Stato 2026-11-27 (sera) — Fix D: il testo sporco era il vero collo di bottiglia
Il secondo run headed (25 annunci, geocoding **5/25**, zona 8/25, indirizzo 8/25, 0 BIG/0 SMA, 0 blocchi)
ha validato i Fix A/B/C ma ha mostrato che il residuo non è logica mancante: è **testo lordo**. Meta
consegna i post con una cornice che inquina ogni estrazione. Quattro misure in `adapter.mjs`, tutte
verificate offline da `facebook/probe/clean-cromo.mjs` (8/8):

1. **`spogliaCromo(text, extraNomi)`** — rimuove *solo* la cornice, mai il testo dell'autore:
   `X ha pubblicato qualcosa su <gruppo>`, `risposto su Messenger`, `N giorni/ore fa`, `N foto|video`,
   `Scopri +`, `Facebook` (anche la forma collabita `FacebookFacebookFacebook…`: `\bFacebook\b` **non
   matcha mai** perché il carattere successivo è una lettera, serve `(?:Facebook\s*)+`), e i **nomi dei
   gruppi** noti (`NOME_GRUPPO_RE` da `GROUPS`, + il gruppo della card). Il nome del gruppo è il falso
   positivo più pericoloso: contiene "casa/vendita/immobiliari", quindi un repost senza testo passava il
   gate di rilevanza. I `\n` sono preservati (`derivaLuogo` e il titolo lavorano per righe).
2. **`desincolla(text)`** — Meta incolla i token: `Bologna3 camere`, `Piazza MaggiorePrivilegiamo`,
   `appartamento110`. Si spezza minuscolo→maiuscolo, parola→numero e numero→parola (≥2 lettere, per non
   rompere `3d`/`4k`). Senza questo, il match `(?:^| )bologna(?: |$)` di `derivaLuogo` non esiste e il
   comune resta vuoto → annuncio non geocodabile (era la causa dei 20/25 senza coordinate).
3. **`eOfferta()` a forma debole** — nel run 6 domande su 25 erano richieste d'acquisto scritte **a metà**
   testo ("Buon pomeriggio, cerco un appartamento…", "Siamo una famiglia alla ricerca di…"), che il vecchio
   regex ancorato a inizio stringa non vedeva. Ora: `RE_DOMANDA` è libera e `RE_OFFERTA` (prima persona:
   *vendo/vendiamo/cedo/propongo/offro*, non la parola "vendita") la vince solo se nella pagina non c'è un
   verbo di vendita → "cerco solo persone serie" resta un annuncio, "stiamo cercando una villetta in
   vendita" no. `RE_CONTRODOMANDA` copre la coda "cerco acquirente/inquilino".
4. **Estrattori puntati** — `extractMq` rigetta `0 mq` (era `superficieMq=0`, un dato falso) e ammette
   solo 10–2000; la regex **via** accetta solo token maiuscoli su una riga, max 4 parole (prima divorava la
   frase: `"via Benedetto Marcello sono disponibili 3"`); `FUORI_EXTRA` (Milano, Roma, Reggio Calabria,
   Aprilia, Arona, …) alimenta `TOPONIMI_FUORI` così le listing fuori area escono con **"Comune non
   ammesso"** invece del fuorviante "Coordinate non disponibili".
   Il gate di `collectListings` valuta il testo **spogliato** (post e listing), e `scrapeDetail` lavora su
   `full = desincolla(spogliaCromo(lordo))` prima di ogni estrazione.

**Nota operativa**: `npm run probe:verify -- --id facebook --live` lancia un browser sullo **stesso
profilo** `facebook/profile/` usato dallo scraper → non è eseguibile mentre un run è vivo (lock del
profilo). I `probeChecks` restano sul feed del gruppo iscritto, che è anche l'URL usato da `HARVEST_FN`.

## Stato 2026-11-27 — correttivi A/B/C dopo il pilota (geocoding 0/26 → `comune` derivato)
Il pilota 26/11 (26 annunci, 0 BIG / 0 SMA, **geocoding 0/26**) ha mostrato tre cause distinte, tutte
corrette in `adapter.mjs`. Regola invariata: l'adapter **deriva solo ciò che la pagina dichiara**
(fail-closed come gli altri portali); giudicano i filtri centrali.

**Fix A — geocoding strutturale (la causa dei 0/26).** `core/enrich.mjs geocodeAds` costruisce **ogni**
query Nominatim solo `if (ad.comune)`, e `frazioneCentro(zona, comune)` ritorna `null` con `comune` vuoto:
finché l'adapter lasciava `comune=''` (scelta 26/11), nessun annuncio FB era geocodabile e
`core/filters.mjs:362` li marcava tutti "Coordinate non disponibili". Ora `derivaLuogo(testo)` popola
`comune`+`zona` con quattro livelli: ① toponimi dell'area (chiavi di `FRAZIONI_NOTE` + nomi comune) nel
testo; ② `COMUNI_FUORI` **solo** con preposizione di luogo o in testa alla riga → motiva il rifiuto con un
"Comune non ammesso" veritiero invece di "non verificabile"; ③ `card.cityHint` se in whitelist;
④ nome del gruppo come ultima spiaggia (solo toponimi ≥5 char). Antifalsi-positivi: righe con
`NON_LUOGO` (agenzia/sede/confronti) ignorate; le stringhe di via vengono **anestetizzate** prima del
match (`via Andrea Costa` non deve dare il quartiere "Costa"); vince il toponimo **più vicino
all'inizio della riga** (l'etichetta del luogo apre il messaggio), non l'ordine della tabella;
`escludeToponimo()` blocca i falsi amici (`porto`, `costa`, `noce`, `savena`, …). Il valore è il nome
**canoniale** di `FRAZIONI_NOTE` ("Bologna"): innocuo sul casing perché `filters.mjs:329` lowerizza e
`frazioneCentro` lowerizza comune e zona prima di leggere la cache.
Tabella assertiva nel smoke test: 7/7 casi verdi.

**Fix B — canale di dettaglio morto.** Il pilota aveva `L 0, P 26`: zero listing Marketplace. Provato con
`probe/probe-listing-detail.mjs` e `probe-card-anchor.mjs` che **entrambi i canali raggiungibili sono morti
ma silenziosi** (HTTP 200, nessun banner, nessun login wall): `/marketplace/listing/<pid>` redirect a
`partner_listing/`; `/marketplace/profile/<uid>/?product_id=<pid>` → pagina "selezioni partner" vuota,
`product_id` scartato. L'unica pagina con testo reale è il **permalink del post**. `HARVEST_FN` ora risale
la DOM della card (`climb()`) e cerca `a[href*="/posts/"]` nel contesto → `postHref`/`postPid`;
`collectListings` usa quello come `url` e, se manca ma la card ha ≥80 char di testo, **non naviga affatto**
(`url: ''`): il testo del feed è l'unica fonte e si evita una navigazione per un canale morto. La card FB
vive a profondità ^6-^8 **fuori** da `[role="article"]`, da cui il ctx da 1400 char.

**Fix C — rilevanza.** Il feed dei gruppi è rumoroso (oroscopo, politica, "risposto su messenger",
oggetti: 5/26 nel pilota). `eAnnuncioImmobiliare(text)` (gate `RE_IMMOBILIARE`) scarta ciò che **non è
un annuncio di case** — non è un filtro sui parametri, che restano al core. `eOfferta()` esclude le
domande ("cerco casa", "affittasi", "cercasi") conservando "cerco acquirente". Il gate è applicato a post,
listing e testo finale del dettaglio. Gli scarti `null` dell'adapter ora finiscono in
`output/scarti-<stamp>.json` con il motivo vero ("dettaglio vuoto" ≠ "annuncio non più disponibile").

**Scroll robusto**: `window.scrollBy` ha montato in 3 gruppi su 4. `SCROLL_FN` fa escalation su window e
contenitori scrollabili e logga una volta per gruppo (`… scroll: {"tried":2,"moved":"window,HTML"}`).

**Ripartenza programmata** (`facebook/scheduler.mjs`, flag `--auto-restart` in `scrape.mjs`): il
marketplace dei gruppi ha un tetto giornaliero; se un run non produce annunci nuovi senza essere bloccato,
lo scheduler scrive `output/schedule.json` (`nextRunAt = +24h`), il processo resta vivo e rilancia il
raccolto alla finestra. `node facebook/scheduler.mjs --next|--clear` per ispezionare/annullare.

## Stato 2026-11-26 — adapter GRUPPI costruito (`facebook/adapter.mjs`)
Il verdetto DIFFERITO qui sotto vale per **Marketplace come fonte primaria**. Il 26/11, su richiesta del
PO, è stato costruito un adapter sul **canale gruppi** ( Marketplace listing embedded + post di testo ),
con sessione autenticata nel profilo persistente `facebook/profile/`:
- **doppio canale**: `collectListings` itera i gruppi, legge i `product_id` Marketplace embedded (ID stabile
  `L<pid>`) **e** i post di testo libero (ID `P<pid>` o hash del testo);
- **fail-open sui campi mancanti** (regola PO 26/11: "se mancano delle informazioni non importa"): l'adapter
  non scarta mai, produce l'annuncio e lascia decidere ai filtri centrali `applyProfiles`, che restano
  fail-closed e motivano l'esclusione ("Prezzo non dichiarato", ecc.);
- **tetto per gruppo** (`maxAds / GROUPS.length`, min 5) così che **tutti** i gruppi censiti siano passati al
  vaglio, non solo il primo;
- **gruppo non accessibile** (privato / non iscritto) → `salto`, non errore, non cooldown;
- **login wall** ≠ blocco anti-bot: messaggio operativo (`node facebook/probe/login-wait.mjs`), nessun
  `BlockedError` → nessun cooldown immeritato.
- Validazione offline: `node facebook/probe/adapter-smoke.mjs` (pagina mockata, 4 casi di parsing).
- `probeChecks` verificate da archivio: `npm run probe:verify -- --id facebook --from-archive` → **exit 0**.
- **Portale OPT-IN**: `facebook` è in `OPT_IN` in `run-all.mjs` (non in `PORTALS`) perché richiede la sessione
  autenticata e il ritmo lento D4.

## Stato — VERDETTO FINALE Marketplace (ricognizione chiusa)
**Login eseguito manualmente, Marketplace geolocalizzato su Bologna, 589 card esaminate → 0 BIG, 0 SMA.**
Il portale è tecnicamente scrapeable da autenticato (URL stabile, DOM leggibile) ma:
- la **card non è affidabile** (prezzo/luogo/titolo incoerenti col dettaglio: tutti i candidati in zona erano falsi positivi);
- il mix è dominato da **auto, affitti e mercatini**; gli annunci immobiliari reali sono pochi;
- la maggioranza dei **gruppi** "vendita case" è in realtà **affitto** o spam di agenti.

→ **DIFFERITO come fonte P2P complementare** (eventuale fonte per il flip), **non** per blocco tecnico.
Nessun adapter costruito: resa nulla rispetto al costo. Login **non** richiesto per il resto del sistema.
Le sezioni seguenti conservano la cronologia della ricognizione (pre-login → post-login → gruppi → esito).

## Stato iniziale (pre-login, superato)
- Accessibile senza login ma **geolocalizzato USA**; richiede impostazione Bologna + interazione complessa → **DIFFERITO**.
- Login spesso necessario per vedere i listing immobiliari completi.

## Ricognizione verificata (2026-11-15, browser agent-controlled)
- **Categoria immobiliare = "Home Sales"**, `category_id=1270772586445798`.
  URL: `https://www.facebook.com/marketplace/category/search/?category_id=1270772586445798&query=Home%20Sales`.
- **Senza login**: Marketplace si apre ma è geolocalizzato **San Francisco (USA)** dall'IP. La categoria
  Home Sales mostra solo mercatini USA ("moving sale", "warehouse sale"), NON immobili italiani.
- **Geolocalizzazione NON bypassabile via URL**: `/marketplace/bologna/search/?...` viene riscritto in
  `/marketplace/category/search/?...` (lo slug `bologna` viene scartato senza sessione).
- **Cambio città → Bologna è dietro login**: il pulsante Location ("Enter your city to show local results")
  rimanda a `/login/?next=%2Fmarketplace%2F...`. Confermato: serve la sessione autenticata.
- **Login**: `https://www.facebook.com/login` → form `input[name="email"]` + `input[name="pass"]` +
  `button[name="login"]`. Pagina messa in italiano. Env `FB_USER`/`FB_PASS` non impostate → login manuale.
- **2FA**: atteso checkpoint "Conferma identità" → completamento manuale dal telefono.
- **Filtri visibili anche da loggato-out**: Price (Min/Max), Sort by, Location. Post-login: impostare
  Bologna + raggio ~20 km (copre Pianoro / San Lazzaro di Savena).

### Percorso operativo post-login (da eseguire dopo autenticazione manuale)
1. Impostare Location = Bologna, raggio ~20 km.
2. Aprire categoria Home Sales (`category_id=1270772586445798`); verificare quanti annunci immobiliari
   reali (case/appartamenti) sono accessibili e se il DOM è strutturato (prezzo, titolo, luogo, link item).
3. Se i dati sono strutturati → valutare adapter dedicato (fonte P2P per il **flip**, privati senza
   provvigione). Dedup in GLOBAL: fonte minore, perde contro le fonti primarie (no ID stabile).
4. Nessun aggiramento di login/CAPTCHA/WAF (fail-closed §8).

## Gruppi di vendita case (verificato 2026-11-15, sessione autenticata)
Dopo il login manuale, la ricerca gruppi funziona: `https://www.facebook.com/search/groups/?q=vendita%20case%20Bologna`.
Circa 59 gruppi trovati; la maggioranza sono **affitto** (scartati: interesse solo VENDITA per il flip).
**Feed dei gruppi pubblici leggibile SENZA iscrizione** (confermato: post + commenti visibili da membro non iscritto).

### Gruppi VENDITA rilevanti (Bologna / provincia) — ordinati per pertinenza
| Gruppo | ID / slug | Membri | Visibilità | Note |
|---|---|---|---|---|
| Annunci Case Bologna - Da privato a privato | `1141916849589069` | 57.880 | Pubblico | Misto vendita/affitto/camere; molto rumore |
| Case in Vendita Bologna | `appartamento.a.costa` | 46.213 | Pubblico | Dominato da spam agenti/traslochi + richieste d'acquisto |
| Bologna - annunci immobiliari tra privati | `778236132285506` | 8.942 | Pubblico | Tab "Acquisti e vendite"; listing Marketplace embedded (prezzo+luogo strutturati) |
| Bologna Casa Vendo Affitto | `bolognacasavendo` | 13.443 | Pubblico | Misto vendo/affitto; poche vendite reali ma presenti |
| Solo tra Privati Appartamento Compro e Vendo a Bologna | `4064492833563765` | 4.979 | Pubblico | Solo privati, Bologna |
| Vendo compro affitto casa a Bologna | `561217337952828` | 8.777 | Pubblico | Misto |
| BOLOGNA - AFFITTO E VENDITA | `bologna.affittovendita` | 2.002 | Pubblico | Misto, poco attivo |
| Case di Privati in Vendita a Bologna (VendoCasaPrivato.it) | `vendocasaprivatobologna` | 1.304 | **Privato** | Richiede iscrizione+approvazione |
| Case in vendita Bologna (immobiliaredaprivato.it) | `757900277680104` | 350 | **Privato** | Richiede iscrizione; brandizzato portale |
| Affitti e Vendite Immobili Bologna e Provincia | `982604775084615` | 5.621 | **Privato** | Richiede iscrizione |

### Gruppi VENDITA nazionali (privato-a-privato, non solo Bologna) — filtrare per zona nel testo
| Gruppo | ID | Membri | Visibilità |
|---|---|---|---|
| Vendita case in privato | `5637513676278860` | 75.106 | Pubblico |
| VENDERE CASA DA PRIVATO A PRIVATO | `1259036065159344` | 73.695 | Pubblico |
| Compro e vendo casa da privato | `540022972026966` | 55.233 | Pubblico |
| Da privati a privati affitti vendite case terreni ristrutturazioni | `111377986220842` | 159.412 | Pubblico |
| Case in vendita da privati | `872384882869961` | 168.503 | **Privato** |

### Criticità tecniche dello scraping dei gruppi (verificate)
- **Rumore anti-scraping nel DOM**: ogni post contiene decine di `<span>Facebook</span>` e caratteri
  invisibili (U+034F, zero-width) per offuscare il testo. **Mitigazione**: estrarre solo il blocco
  messaggio (`div[data-ad]` / `[data-ad-comet-preview="message"]`, o il parent del bottone "Altro..."),
  poi ripulire con `replace(/Facebook/g,'')` + rimozione zero-width. NON usare `innerText` dell'intero post.
- **Testo troncato**: i post lunghi mostrano "…Altro...". Serve **click su "Altro..."** (div[role=button])
  prima di estrarre, altrimenti prezzo/mq nel finale vengono persi.
- **Post non strutturati**: prezzo, mq, zona, locali sono nel **testo libero** (italiano, maiuscolo, emoji).
  Parsing eur/mq via regex funziona ma la zona è discorsiva ("zona Saragozza", "via Marconi", "adiacenze Ducati").
  Geocoding required; molti post **senza prezzo** → esclusi (fail-closed).
- **Bassa resa**: su un campione, la maggioranza dei post è **spam di agenti/traslochi** o **richieste
  d'acquisto ("cerco")**, non vendite. Le vendite reali sono una minoranza; alcune sono **negozi/capannoni**
  (non residenziale → esclusi dai criteri flip).
- **Listing Marketplace embedded**: alcuni gruppi (es. `778236132285506`, tab "Acquisti e vendite")
  incorporano listing Marketplace con **prezzo + luogo strutturati** e `product_id` stabile
  (`/commerce/listing/<id>/`, `/marketplace/profile/<uid>/?product_id=<id>`). Questi sono i più scrapeable.
- **Dedup GLOBAL**: nessun ID stabile per i post-testo → fonte minore; i listing embedded hanno `product_id`
  (dedup migliore). Matching cross-portale difficile (no indirizzo normalizzato).

### Valutazione per il flip (BIG / SMA / flip)
- **Fonte P2P per il flip**: privati senza provvigione, potenziale margine. Ma **resa bassa e alto rumore**:
  il rapporto segnale/rumore è sfavorevole rispetto ai portali primari.
- **Raccomandazione**: usare i gruppi come **fonte complementare manuale/assistita**, NON come scraper
  automatico primario. Se si automatizza: partire dai gruppi con **listing Marketplace embedded**
  (prezzo+luogo strutturati, `product_id`), filtrare VENDITA (no affitto/cerco/spam), residenza, ≤160k.

## Marketplace autenticato + geolocalizzato Bologna (verificato sul campo)

**SVOLTA**: dopo il login manuale, Marketplace è **molto più scrapeable dei gruppi**. Card strutturate
(prezzo | titolo | città), `item_id` stabile, `maxPrice` funzionante lato server.

### URL stabile
```
https://www.facebook.com/marketplace/110340245656034/search/?query=<q>&maxPrice=160000&exact=false
```
- `110340245656034` = **ID città Bologna**, ottenuto applicando il luogo via UI. È persistente nell'account.
- `maxPrice` **funziona** (filtro server-side).
- `latitude` / `longitude` / `radius` nell'URL sono **ignorati**: il raggio si imposta solo via UI.
- Lo slug `/marketplace/bologna/search` fa redirect a `/marketplace/category/search/` **perdendo la geo**
  (risultati da tutta Italia). Usare l'ID numerico.
- **NON usare `category_id=1270772586445798`** ("Vendite di case"): su Bologna restituisce
  *"Al momento non sono presenti prodotti nella tua zona"*. Usare **query testuale**.

### Cambio località (una tantum, già eseguito)
1. Click sul controllo che mostra `<Città> · <N> km` (era "Barbarano Mossano · 100 km", Vicentino).
2. Dialog **"Cambia luogo"** → `input[aria-label="Luogo"]`.
3. **Gotcha**: digitare "Bologna" lascia **"Applica" DISABILITATO**. Serve selezionare il suggerimento:
   `click()` → `Control+a` → `Backspace` → `pressSequentially('Bologna',{delay:90})` → wait 2500 →
   `ArrowDown` → `Enter`. Solo così Applica si abilita.
4. Combobox "Raggio": opzioni 1/2/5/10/20/40/60/80/100/250/500 km (**non esiste 30**). Scelto **20 km**.
5. Applica → URL diventa `/marketplace/110340245656034/search/`, UI mostra "Bologna · 20 km".

### Selettori e parsing
- Card: `a[href*="/marketplace/item/"]`, ID da `/item\/(\d+)/`.
- Testo card dopo clean: `"149.000 € | Titolo | Città"`. Alcune card hanno
  `"N camere da letto N bagno Appartamento/Condominio"` al posto del titolo.
- Prezzo: `/([\d][\d.]{2,})\s*€/` → `parseInt(m[1].replace(/\./g,''),10)`.
  **Il regex greedy `[\d.\s]` cattura il contatore foto "+5"** e concatena (`5185000` invece di `185000`).
  Validare range 20000..5000000.
- Camere/mq: quasi sempre **null nella card**, presenti solo nel dettaglio.
- Scroll: `page.mouse.wheel(0,3200)` + wait 1400, 4-6 iterazioni (~40 card/query, ~119 con 6 scroll).
- Dettaglio: `/marketplace/item/<id>/` → `[role="main"]`.innerText (~1800 char) con titolo, prezzo,
  **categoria reale**, "Posizione della casa", città, Descrizione. Rumore ads da tagliare.

### CRITICITÀ DECISIVA: la card non è affidabile, serve il dettaglio
Su 589 card esaminate con query multiple, i candidati in zona sono risultati **tutti falsi positivi**:
| Falso positivo | Realtà nel dettaglio |
|---|---|
| €91.350 "2 camere da letto 1 bagno Casa" → sembrava **BIG** | categoria **Affitti**, prezzo *al mese*, stanza per lavoratori a Borgo Panigale |
| €30.990 Bologna | **Mercedes-Benz GLE Coupé** (auto usate) |
| €29.000 / €120.000 "Casa al mare" con città *Bologna* | immobili a **Manfredonia (FG)** / località marittima |
| €149.000 × 3 bilocali | **stesso immobile** via Zanardi 196, 43 m², 1 camera → né BIG né SMA |

Due trappole strutturali:
1. **La città nella card è la sede del venditore, non la posizione dell'immobile.** Filtrare per zona
   sulla card non basta: la geo va letta nel dettaglio ("Posizione della casa").
2. **Le card "Affitti" hanno lo stesso layout delle vendite** ("N camere da letto N bagno Casa") e il
   prezzo è *al mese*. Senza leggere la categoria nel dettaglio un affitto viene classificato BIG.

**Regola adottata**: la card serve solo come pre-filtro economico; **la classificazione BIG/SMA avviene
solo dopo la verifica del dettaglio**. Esiti persistiti in `probe/marketplace-verificati.json`,
usati come gate da `probe/filter-marketplace.mjs`.

### Esito raccolta (589 card, query multiple)
- 286 + 303 card raccolte, 72 candidate ≤160k, **7 in zona**, **0 BIG, 0 SMA**.
- L'unica vendita residenziale reale in zona è il bilocale via Zanardi 196 (43 m², €149.000, privato
  Antonio Parisi, no agenzia) → **fuori criteri** (1 camera ma >130k; dal D17 il tetto SMA è 150k,
  ma resta escluso per superficie 43 m² < 45 m²).

## Decisione
- **Nessun aggiramento del login**. Sezione nel sito con istruzioni manuali.
- **Marketplace geolocalizzato Bologna · 20 km è scrapeable** (URL stabile, maxPrice server-side,
  `item_id` per dedup GLOBAL). Resta però a **resa molto bassa** per i criteri flip: su 589 card
  **zero BIG/SMA**. Il costo di verifica del dettaglio (obbligatorio, vedi sopra) è alto rispetto alla resa.
  → **fonte complementare, non adapter primario**. Ricognizione chiusa, rivalutabile su nuova raccolta.
- Se l'utente fornisce sessione manuale (profilo persistente con login Facebook), valutare adapter dedicato con impostazione luogo Bologna.
- **Gruppi**: feed pubblici leggibili senza iscrizione (post-login). Fonte P2P complementare per il flip,
  resa bassa e alto rumore → priorità ai listing Marketplace embedded nei gruppi "Acquisti e vendite".
  ~~Nessun adapter automatico finché non si valida la resa su un gruppo pulito (raccomandazione, correggibile).~~
  **→ 26/11: raccomandazione superata su richiesta del PO**, adapter gruppi costruito e validato
  (`facebook/adapter.mjs`, OPT-IN, tetto per gruppo, fail-open sui campi mancanti). Vedi `## Stato 2026-11-26`
  in cima e D3/Log 26/11 in `DECISIONI.md`.

## BIG / SMA / FLIP
- P2P puro → potenziale valore per il flip (privati, no provvigione). Ma dati non strutturati, alta variabilità.

## DOM dei gruppi — rilevamento 2026-11-26 (profilo autenticato, chromium, 1366×900, it-IT, Europe/Rome)
Misure sul feed reale di `109764239152` (headless, ≤4 scroll, D4). Da queste cifre nasce `adapter.mjs`:
- **Feed virtualizzato**: solo **2–3 post per snapshot** → raccolta **incrementale** obbligatoria (Set di ID
  già visti a ogni scroll), non una lettura unica del DOM.
- `article` = **0**; `[role="article"]` = **2–3** ma con `innerText` **vuoto** → il testo reale è nei
  `div[dir="auto"]` lunghi (~21). L'`innerText` del contenitore non è utilizzabile.
- **Permalink**: `a[href]` matchanti `/(?:groups|group)\/([^/]+)\/posts\/(\d+)/` → **radio, 1–2 per snapshot**;
  quando manca si usa l'hash del testo come chiave di dedup (ID non stabile tra run).
- **`product_id`**: **2–4 per snapshot** da `a[href*="/commerce/listing/"]` e `?product_id=`, regex
  `(?:product_id=|listing\/)(\d{8,})` → **ID globale stabile**, è il canale migliore.
- **"Altro…"**: **2–6 bottoni** per snapshot → click **prima** della lettura, altrimenti prezzo/mq in coda
  al post vengono persi.
- **Rumore anti-scraping**: `<span>Facebook</span>` in ogni post + zero-width `\u200b\u200c\u200d\u2060\ufeff\u034f`
  → sanitizzazione prima di ogni regex.
- **Gruppi iscritti ≠ gruppi immobiliari**: `probe/joined-groups.mjs` → **16 gruppi iscritti, 1 solo
  immobiliare** (`109764239152`). Il resto del vaglio sono gruppi **censiti pubblici** (tabella sopra),
  non iscritti: da qui la ramificazione "gruppo non accessibile → salto".

## Dedup
- Fonte P2P minore: in GLOBAL perde contro le fonti primarie. Matching difficile (no ID stabile).
  **Resta valida per i post di testo** (ID da hash). I **listing embedded** hanno `product_id` globale:
  dedup in ingresso e a valle; in GLOBAL il `L<pid>` è l'unico ID FB confrontabile.