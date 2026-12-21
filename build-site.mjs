import { latestCompletePortalOutput, listProfileOutputFiles, latestProfilePortalOutput, observationTime } from './core/output-files.mjs';
// ---------------------------------------------------------------------------
// Generatore del sito statico UNIFICATO multi-portale (punto sintetico GLOBAL).
// Uso: node build-site.mjs [--out <dir>] [--no-ledger]
// Aggrega l'ultimo JSON completo di ogni portale attivo (salta run parziali/bloccati),
// deduplica cross-portale e
// produce la sezione GLOBAL con statistiche flip. Il sito si apre con doppio
// clic su site/index.html (nessun server): dati embeddati in data.js (no CORS).
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import { writeCatalogAssets } from './core/catalog-assets.mjs';
import { assertValidSiteData } from './core/site-validation.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deduplicate } from './core/dedup.mjs';
import { applyListingChecks, applyClusterAvailability } from './core/listing-checks.mjs';
import { sanitizeZona, zonaFromDescrizione, bedroomsFromText } from './core/schema.mjs';
import { fillTelefono } from './core/phone.mjs';
import { analyzeFlip } from './core/flip.mjs';
import { detectNonResidential, applyProfiles, detectAuction, detectAffitto, leadAffittoPrivato } from './core/filters.mjs';
import { valuta, valutaProfilo } from './core/valutatore.mjs';
import { loadActiveProfilesSafe } from './core/profiles-db.mjs';
import { buildProfilesPayload } from './core/profiles-payload.mjs';
import { isProfileId } from './core/profiles.mjs';
import { d1Client } from './core/d1-api.mjs';
import { settingsEnv } from './core/settings.mjs';
import { loadLearnedRules } from './core/filters-learned-load.mjs';
import { MIN_POI_RANK } from './core/poi-config.mjs';
// detectAuction: anche il backfill telefono salta le aste (il numero nel testo
// è spesso del servizio consulenza, non dell'inserzionista — regola 09/12).
import { correggiPrezzoDaTesto, marcaSottoPrezzo, marcaPrezzoSpesaDaTesto } from './core/text-rules.mjs';
import { loadPhotoHashCache, savePhotoHashCache, hashesForAd, buildPhotoIndex } from './core/photo-hash.mjs';
import { analyzeAffittiOpportunities } from './core/affitto.mjs';
// Fronte Colli (D15): solo costanti di presentazione per la sezione separata.
import { CLIMA_DELTA_MIN, CLIMA_ANNO_INIZIO, CLIMA_ANNO_FINE, COMUNI_COLLI, QUOTA_MIN, PREZZO_MAX, PREZZO_TARGET } from './core/colli-config.mjs';
import { applyVisionRegistry } from './core/vision-apply.mjs';
import { applyDecisionRegistry } from './core/decision.mjs';
import { verifiedPairsFromRegistry } from './core/dedup-ai.mjs';
import {
  updateLedger, buildKeyIndex,
  adLedgerInfo, entryTimeline,
} from './core/ledger.mjs';
// D38: registri macchina e ledger su D1 dev (RADAR_REGISTRY_ENV). La forma
// dei dati è identica ai vecchi JSON: i consumatori qui sotto non cambiano.
import { loadRegistri } from './core/registri.mjs';
import { kvStore } from './core/registry-store.mjs';
import { loadLedgerD1, saveLedgerD1 } from './core/ledger-store.mjs';
import { buildLifullHistoryIndex, recoverHistoricalText } from './core/lifull-history.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const getOpt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const OUT_DIR = path.resolve(getOpt('--out', path.join(__dirname, 'site')));
// Soglie geografiche: stessi default del runner (requisiti §2).
const MAX_KM = parseFloat(getOpt('--max-km', '3'));
const MIN_POI = parseFloat(getOpt('--min-poi', String(MIN_POI_RANK)));
// Flag passati a mano sulla riga di comando: solo allora vincono sul parametro
// del profilo (core/valutatore.mjs, valutaProfilo).
const KM_OPT_CLI = args.includes('--max-km');
const POI_OPT_CLI = args.includes('--min-poi');
// Ledger temporale unificato: memoria tra run (firstSeen, prezzi, sparizioni).
// --no-ledger: build effimera (test/preview) senza leggere né scrivere memoria.
const NO_LEDGER = args.includes('--no-ledger');
const LEDGER_FILE = path.join(__dirname, 'ledger.json');
const ledger = NO_LEDGER ? null : await loadLedgerD1('ledger', LEDGER_FILE);

// D65 — profili di selezione: senza --profile la build pubblica TUTTI i profili
// attivi (i 4 base + eventuali custom da Admin); con --profile <id> pubblica
// solo quel profilo (ricalcolo/raccolta mirata, run-profile.mjs). Il profilo è
// un'astrazione: archivio unico per portale, il profilo viaggia nel suffisso
// del nome file (`annunci-<stamp>-<id>.json`) e nei parametri della build.
const PROFILE = getOpt('--profile', '') || null;
if (PROFILE && args.includes('--profile') && !isProfileId(PROFILE)) {
  console.error(`[profili] id non valido: "${PROFILE}" (slug: a-z, 0-9 e trattino, 2-32 caratteri).`);
  process.exit(1);
}
const profileState = await loadActiveProfilesSafe(d1Client(settingsEnv()));
const profilesActive = profileState.profiles.filter((p) => p.valid !== false);
// Ultimo esito per profilo (`profile_runs`, D1 dev): fail-open, serve solo al
// sito per mostrare stato/data dell'ultimo run accanto al profilo.
async function loadProfileRunsSafe() {
  try {
    const store = kvStore(d1Client('dev'), 'profile_runs');
    const data = await store.load();
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}
const profileRuns = await loadProfileRunsSafe();
// La sorgente della sezione Colli è UN profilo (payload.colli è singolo):
// senza --profile è il primo profilo colli attivo (di base `colline`); con
// --profile <colli> diventa quello indicato. `--profile` non restringe gli
// annunci: l'archivio è unico e tutte le aree del sito restano pubblicate.
let colliProfile = profilesActive.find((p) => p.kind === 'colli') || null;
if (PROFILE) {
  const selected = profilesActive.find((p) => p.id === PROFILE);
  if (!selected) {
    const known = profilesActive.map((p) => p.id).join(', ') || 'nessuno';
    console.error(`[profili] "${PROFILE}" non esiste o è eliminato (attivi: ${known}).`);
    process.exit(1);
  }
  if (selected.kind === 'colli') colliProfile = selected;
  console.log(`[profili] build mirata su ${selected.id} («${selected.name}», ${selected.kind})`);
}
console.log(`[profili] ${profilesActive.length} attivi da ${profileState.source}: ${profilesActive.map((p) => p.id).join(', ')}${colliProfile ? ` — sezione colli: ${colliProfile.id}` : ''}`);
const sellProfiles = profilesActive.filter((p) => p.kind === 'vendita');
// Mappa esiti per annuncio (chiave `portale:id`) → `{ [profileId]: [esito, motivazione] }`:
// resta fuori dagli annunci pubblicati (costa meno del 1% del catalogo).
const esitiPerProfilo = new Map();
const esitiOf = (ad) => {
  const key = `${ad.portale}:${ad.id}`;
  let row = esitiPerProfilo.get(key);
  if (!row) { row = {}; esitiPerProfilo.set(key, row); }
  return row;
};

// Registri macchina da D1 (D38). Fail-closed: D1 irraggiungibile → la build
// si ferma con messaggio chiaro (mai dati parziali spacciati per completi).
// Primo avvio con store vuoto: import one-shot dal JSON legacy (loadRegistro).
// Verifiche manuali "privato" dei lead da affitto (caso per caso, regola
// utente 23/11): {"<portale>:<id>": {privato, data, nota}} — la verifica umana
// vince sul flag dell'adapter.
const [verificheLead, visionAffitti, visionRegistro, decisionRegistro, dedupAiRegistro, residuiAI] = await loadRegistri([
  'lead_verifiche', 'affitti_vision', 'vision', 'decision', 'dedup_ai', 'residui',
]);
console.log(`[registri D1] vision ${Object.keys(visionRegistro).length}, decision ${Object.keys(decisionRegistro).length}, dedup-ai ${Object.keys(dedupAiRegistro).length}, residui ${Object.keys(residuiAI).length}, lead ${Object.keys(verificheLead).length}, affitti-vision ${Object.keys(visionAffitti).length}`);

// Memoria dedicata agli AFFITTI (singleton, niente dedup: il canone non si
// fonde con una vendita). Alimenta il segnale STALE delle opportunità affitto.
const LEDGER_AFFITTI_FILE = path.join(__dirname, 'ledger-affitti.json');
const ledgerAffitti = NO_LEDGER ? null : await loadLedgerD1('ledger_affitti', LEDGER_AFFITTI_FILE);
function applicaResiduiAI(ad, key) {
  const r = residuiAI[key];
  if (!r || r.esito !== 'accettato') return;
  if (r.camereAI != null && ad.camere == null && ad.camerePlanimetria == null) {
    ad.camereAI = r.camereAI;
    ad.camereAIConfidenza = r.confidence;
  }
  if (r.convertibileAI != null) {
    ad.convertibileAI = r.convertibileAI;
    ad.convertibileAIEvidenza = r.evidenza || '';
  }
  if (r.statoAI && !String(ad.stato || '').trim()) {
    ad.stato = r.statoAI;
    ad.fonteStato = r.fonte;
  }
  if (r.indirizzoAI && !ad.indirizzo) {
    ad.indirizzoAI = r.indirizzoAI; // per geocode-deep, non entra nei filtri da solo
  }
}

// Portali con adattatore validato (cartella = id salvo immobiliare.it).
const ACTIVE = [
  { dir: 'immobiliare.it', id: 'immobiliare', name: 'Immobiliare.it' },
  { dir: 'tempocasa', id: 'tempocasa', name: 'Tempocasa' },
  { dir: 'remax', id: 'remax', name: 'RE/MAX' },
  { dir: 'tecnocasa', id: 'tecnocasa', name: 'Tecnocasa' },
  { dir: 'tecnorete', id: 'tecnorete', name: 'Tecnorete' },
  { dir: 'wikicasa', id: 'wikicasa', name: 'Wikicasa' },
  { dir: 'bakeca', id: 'bakeca', name: 'Bakeca' },
  { dir: 'mitula', id: 'mitula', name: 'Mitula' },
  { dir: 'trovit', id: 'trovit', name: 'Trovit' },
  { dir: 'caasa', id: 'caasa', name: 'Caasa' },
  { dir: 'idealista', id: 'idealista', name: 'Idealista' },
  { dir: 'casait', id: 'casait', name: 'Casa.it' },
  { dir: 'subito', id: 'subito', name: 'Subito.it' },
  { dir: 'attico', id: 'attico', name: 'Attico.it' },
  { dir: 'trovacasa', id: 'trovacasa', name: 'Trovacasa' },
  { dir: 'casadaprivato', id: 'casadaprivato', name: 'CasaDaPrivato' },
  { dir: 'flatsearch', id: 'flatsearch', name: 'FlatSearch' },
  // Gruppi Facebook (annunci tra privati, adapter validato 26/11/2026).
  { dir: 'facebook', id: 'facebook', name: 'Facebook' },
  // Siti proprietari di agenzie locali/affiliate (censimento 22/11/2026).
  { dir: 'gabetti', id: 'gabetti', name: 'Gabetti' },
  { dir: 'toscano', id: 'toscano', name: 'Toscano' },
  { dir: 'professionecasa', id: 'professionecasa', name: 'Professionecasa' },
  { dir: 'grimaldi', id: 'grimaldi', name: 'Grimaldi' },
  { dir: 'livingin', id: 'livingin', name: 'Living In' },
  { dir: 'mondore', id: 'mondore', name: 'Mondore' },
  { dir: 'immobiliaresanlazzaro', id: 'immobiliaresanlazzaro', name: 'Immobiliare San Lazzaro' },
  { dir: 'grandicase', id: 'grandicase', name: 'Grandi Case' },
  { dir: 'vivacasa', id: 'vivacasa', name: 'Viva Casa' },
  { dir: 'reportimmobiliare', id: 'reportimmobiliare', name: 'Report Immobiliare' },
  { dir: 'ars', id: 'ars', name: 'ARS Immobiliare' },
  { dir: 'kapitalre', id: 'kapitalre', name: 'KapitalRE' },
  { dir: 'limmobiliare', id: 'limmobiliare', name: "L'Immobiliare" },
  { dir: 'giacopini', id: 'giacopini', name: 'Paolo Giacopini' },
  { dir: 'abitarebologna', id: 'abitarebologna', name: 'Abitare Bologna' },
  { dir: 'millecase', id: 'millecase', name: '1000CASE' },
  { dir: 'cavallo', id: 'cavallo', name: 'Immobiliare Cavallo' },
  { dir: 'alfaeomega', id: 'alfaeomega', name: 'Alfa & Omega' },
];

// Portali differiti: sezione informativa con motivazione (correggibili in DECISIONI.md).
const DEFERRED = [
  { id: 'casaclick', name: 'CasaClick', motivo: 'Alias Wikicasa (redirect): stessi annunci, già coperti.' },
  { id: 'nextdoor', name: 'Nextdoor', motivo: 'Login wall, ma la fonte non è immobiliare: "For Sale & Free" è la bacheca dell\'usato (mobili, auto). 107 quartieri coperti su 6 comuni, 0 immobili in vendita → login non richiesto.' },
  { id: 'dovalue', name: 'doValue', motivo: 'Corporate NPL/credit servicing: nessuna ricerca annunci residenziali pubblica.' },
  { id: 'intesasanpaolo', name: 'Intesa Sanpaolo Proprietà', motivo: 'Vendita diretta di patrimonio dismesso (non aste giudiziarie), tecnicamente scrapeable e adapter pronto: ma in provincia di Bologna gli 8 annunci sono solo filiali bancarie, uffici e depositi. Nei 6 comuni target 5 annunci, 0 residenziali → 0 BIG/SMA. Limite di contenuto, non di accesso.' },
  { id: 'prelios', name: 'Prelios', motivo: 'Blinks RE (piattaforma Wikicasa): 0 annunci living vendita a Bologna, copertura bassa.' },
  { id: 'agenziademanio', name: 'Agenzia Demanio', motivo: 'Bandi pubblici (gare locazione/vendita), non annunci residenziali standard: sezione Aste.' },
  { id: 'invimit', name: 'Invimit', motivo: 'Vetrina aste RAN/confronto competitivo (schede PDF): sezione Aste dedicata.' },
];

// Con --profile si legge l'ultimo output COMPLETO di quel profilo (suffisso
// `-<id>`; per i 4 base valgono anche i legacy senza suffisso). Senza flag
// resta il comportamento storico: l'ultimo output completo del portale.
const latestJson = (portal) => latestCompletePortalOutput(__dirname, portal, { log: console.warn, profileId: PROFILE });

// Indice storico Lifull per il recupero testo delle card cieche mitula/trovit
// (gemello informato sparito dal feed: Roveri→CSP, Musiano→locato 2030).
const lifullHistory = buildLifullHistoryIndex(__dirname, { log: console.log });

const portals = [];
const allAds = [];
// D41: regole imparate attive, una lettura per build (fail-open → []).
const regoleImparate = await loadLearnedRules({ log: console.log });
for (const p of ACTIVE) {
  const f = latestJson(p.dir);
  if (!f) {
    console.warn(`[skip] ${p.id}: nessun output`);
    portals.push({ id: p.id, name: p.name, active: false, ads: [] });
    continue;
  }
  const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  let cleanedZones = 0, recoveredZones = 0, telefoniRecuperati = 0;
  const ads = raw.map((a) => {
    let z = sanitizeZona(a.zona);
    // Recupero per i dati cached: se la zona era testo spurio, prova la descrizione.
    if (!z) {
      const fromDesc = zonaFromDescrizione(a.descrizione);
      if (fromDesc) { z = fromDesc; recoveredZones++; }
    }
    if (z !== (a.zona || '')) cleanedZones++;
    // Backfill telefono dai dati cached: solo testo titolo+descrizione, niente
    // pagina. Sulle aste il numero nel testo è del servizio consulenza, non
    // dell'inserzionista: skip (fail-closed, mai il call center sbagliato).
    const hadTel = Boolean(a.telefono);
    if (!a.isAuction && !detectAuction(a)) fillTelefono(a);
    if (!hadTel && a.telefono) telefoniRecuperati++;
    return { ...a, zona: z, portale: p.id };
  });
  if (cleanedZones) console.log(`[zona] ${p.id}: ${cleanedZones} zone corrette (${recoveredZones} recuperate dalla descrizione)`);
  if (telefoniRecuperati) console.log(`[telefono] ${p.id}: ${telefoniRecuperati} numeri recuperati dal testo`);
  // Riapplica i criteri BIG/SMA sui dati cached: se le regole in core/filters.mjs
  // cambiano, il sito deve riflettere le regole correnti senza un re-scrape.
  let changed = 0;
  let prezziCorretti = 0;
  let camereCorrette = 0;
  let testiRecuperati = 0;
  for (const a of ads) {
    // Recupero testo storico PRIMA di ogni regola sul testo: la card cieca
    // mitula/trovit prende il testo dell'inserzionista dal gemello storico
    // (gate fisico stretto, fonte tracciata in fonteGemelloStorico).
    if (recoverHistoricalText(a, lifullHistory)) testiRecuperati++;
    // Camere ricalcolate col parser corrente (10/12: ripresa della stessa
    // camera contata 2, "bilocale" ignorato). Solo testo dell'inserzionista
    // + titolo; mai toccare camerePlanimetria (fonte verificata, D2).
    {
      const dalTesto = bedroomsFromText(`${a.titolo || ''} ${a.descrizione || ''}`, null);
      if (dalTesto != null && a.camere !== dalTesto) {
        a.camere = dalTesto;
        camereCorrette++;
      }
    }
    // Regole sul testo completo PRIMA dei profili: il prezzo dichiarato nel
    // testo vince su un campo API sbagliato (millecase 500 vs "€ 500.000,00").
    if (correggiPrezzoDaTesto(a, { isAffitto: Boolean(detectAffitto(a)) })) prezziCorretti++;
    marcaPrezzoSpesaDaTesto(a, { isAffitto: Boolean(detectAffitto(a)) });
    marcaSottoPrezzo(a, { isAffitto: Boolean(detectAffitto(a)) });
    applicaResiduiAI(a, `${p.id}:${a.id}`);
    // Vision estesa PRIMA dei profili: può riempire stato/camere vuoti (conf alta).
    applyVisionRegistry(a, visionRegistro);
    // Decision-model: solo ranking additivo (ad.decision), mai sugli esiti.
    applyDecisionRegistry(a, decisionRegistro);
    // Stesso valutatore del runner (core/valutatore.mjs): la policy è unica,
    // la build non contiene soglie indipendenti. Stadio 'build': registri
    // AI/vision già applicati sopra, dati cached completi.
    const v = valuta(a, { stadio: 'build', maxKm: MAX_KM, minPoi: MIN_POI, regoleImparate });
    delete a.motivazioneFiltro;
    const next = {
      convertibile: v.convertibile, centroVicino: v.centroVicino, distanzaKm: v.distanzaKm,
      esito: v.esiti.BIG.esito, motivazione: v.esiti.BIG.motivazione, reasonCodes: v.esiti.BIG.reasonCodes,
      esitoSma: v.esiti.SMA.esito, motivazioneSma: v.esiti.SMA.motivazione, reasonCodesSma: v.esiti.SMA.reasonCodes,
      esitoMic: v.esiti.MIC.esito, motivazioneMic: v.esiti.MIC.motivazione, reasonCodesMic: v.esiti.MIC.reasonCodes,
    };
    if (next.esito !== a.esito || next.esitoSma !== a.esitoSma) changed++;
    Object.assign(a, next);
    a.valutazione = { policyVersion: v.policyVersion, stadio: v.stadio, fattiRichiesti: v.fattiRichiesti };
    // D65 — esiti di TUTTI i profili vendita attivi (i 4 base + custom): un
    // applyFilters per profilo, parametri dal profilo (valutaProfilo). I campi
    // storici esito/esitoSma/esitoMic restano sopra per i consumatori vecchi.
    const row = esitiOf(a);
    for (const prof of sellProfiles) {
      // I parametri geografici del profilo vincono sui flag CLI solo se
      // passati esplicitamente (--max-km/--min-poi): altrimenti decide il profilo.
      const opts = { regoleImparate };
      if (KM_OPT_CLI) opts.maxKm = MAX_KM;
      if (POI_OPT_CLI) opts.minPoi = MIN_POI;
      const r = valutaProfilo(a, prof, opts);
      row[prof.id] = [r.esito, r.motivazione];
    }
    // Lead privati da affitto (regola utente 23/11): esclusi da BIG/SMA ma
    // contattabili manualmente se il privato fosse interessato a vendere.
    // Il "privato" è caso per caso: registro verifiche manuali > flag adapter.
    const lead = leadAffittoPrivato(a, { maxKm: MAX_KM, minPoi: MIN_POI }, verificheLead[`${p.id}:${a.id}`] || null);
    if (lead) a.leadAffitto = lead;
    else delete a.leadAffitto;
  }
  if (testiRecuperati) console.log(`[lifull-history] ${p.id}: ${testiRecuperati} testi recuperati dal gemello storico`);
  if (changed) console.log(`[filtri] ${p.id}: ${changed} esiti aggiornati alle regole correnti`);
  if (prezziCorretti) console.log(`[prezzo-testo] ${p.id}: ${prezziCorretti} prezzi corretti dalla descrizione`);
  if (camereCorrette) console.log(`[camere-testo] ${p.id}: ${camereCorrette} conteggi camere aggiornati dal testo`);
  // Ricalcola il flip con le zone corrette (le mediane per zona cambiano).
    analyzeFlip(ads, { detectNonResidential });
  const missingFlip = ads.filter((a) => !a.flip).length;
  if (missingFlip) console.warn(`[warn] ${p.id}: ${missingFlip} annunci senza flip`);
  portals.push({ id: p.id, name: p.name, active: true, source: path.basename(f), observedAt: observationTime(raw), ads });
  allAds.push(...ads);
  console.log(`[ok] ${p.id}: ${ads.length} annunci`);
}

// Deduplicazione cross-portale → sezione GLOBAL. Gli affitti restano FUORI
// dai cluster: il loro prezzo è un canone e potrebbe fondersi con una vendita
// economica dello stesso stabile. Entrano in GLOBAL come singleton (i lead
// privati hanno la loro sezione dedicata nel sito).
const listingReviews = JSON.parse(fs.readFileSync(path.join(__dirname, 'core', 'listing-reviews.json'), 'utf8'));
let originiCache = {};
try { originiCache = JSON.parse(fs.readFileSync(path.join(__dirname, 'core', 'origini-cache.json'), 'utf8')); } catch { /* prima verifica non ancora eseguita */ }
// Prima del dedup: il redirect risolto e l'esito aggiornato guidano identita e fonte vincente.
applyListingChecks(allAds, originiCache, listingReviews);
const affittoAds = allAds.filter((a) => detectAffitto(a));
// Hash fotografici dall'archivio media (cache persistente): il dedup unisce
// anche le copie con foto identica/specchiata e testo/mq ritoccati dagli
// aggregatori. Solo annunci con media su disco; costo zero sui già calcolati.
const photoCache = loadPhotoHashCache(__dirname);
const adsWithHashes = [];
for (const a of allAds) {
  if (detectAffitto(a)) continue;
  const h = await hashesForAd(a, __dirname, photoCache);
  if (h) { a.mediaHashes = h; adsWithHashes.push({ key: `${a.portale}:${a.id}`, hashes: h }); }
}
savePhotoHashCache(__dirname, photoCache);
const photoIndex = buildPhotoIndex(adsWithHashes);
console.log(`[foto-dedup] ${adsWithHashes.length} annunci con hash foto (${photoIndex.bySha.size} sha, ${photoIndex.byPrefix.size} bucket dHash)`);
const dedupAiPairs = verifiedPairsFromRegistry(dedupAiRegistro);
if (dedupAiPairs.length) console.log(`[dedup-ai] ${dedupAiPairs.length} coppie confermate dal giudice AI (noul ≥ 0.8)`);
const confirmedPairs = [...dedupAiPairs, ...listingReviews.duplicates.map((r) => r.keys)];
const clusters = deduplicate(allAds.filter((a) => !detectAffitto(a)), { photoIndex, verifiedPairs: confirmedPairs });
applyClusterAvailability(allAds, clusters);
const globalAds = clusters.map((c) => ({
  ...c.winner,
  fonti: c.fonti,
  duplicati: c.duplicati,
  multiPortale: c.annunci.length > 1,
}));
for (const a of affittoAds) {
  globalAds.push({ ...a, fonti: [{ portale: a.portale, id: a.id, url: a.url, prezzo: a.prezzo, agenzia: a.agenzia || '', telefono: a.telefono || '' }], duplicati: 0, multiPortale: false });
}
const removed = allAds.length - globalAds.length;
const multi = globalAds.filter((a) => a.multiPortale).length;
console.log(`[GLOBAL] ${allAds.length} annunci → ${globalAds.length} unici (${removed} duplicati, ${multi} multi-portale, ${affittoAds.length} affitti fuori dedup)`);
const leadAds = affittoAds.filter((a) => a.leadAffitto);
if (leadAds.length) console.log(`[lead] ${leadAds.length} affitti da privato in scope BIG/SMA: ${leadAds.map((a) => `${a.portale}:${a.id} (${a.leadAffitto.profilo}, ${a.leadAffitto.statoPrivato})`).join(', ')}`);

// Opportunità acquisto da affitti (sezione dedicata, include anche agenzie):
// keyword datato + canone sotto mediana + STALE da ledger affitti + vision foto.
// Il ledger affitti è separato da quello vendite: cluster singleton marcati
// affitto:true (il guard anti-crollo non si applica, vedi core/ledger.mjs).
let obsAffitti = null;
if (ledgerAffitti) {
  const affittoClusters = affittoAds.map((a) => ({ winner: a, annunci: [a], duplicati: 0, fonti: [], affitto: true }));
  updateLedger(ledgerAffitti, affittoClusters);
  await saveLedgerD1('ledger_affitti', ledgerAffitti);
  const idxA = buildKeyIndex(ledgerAffitti);
  obsAffitti = {};
  for (const a of affittoAds) {
    const info = adLedgerInfo(ledgerAffitti, idxA, a, null);
    if (info) {
      a.ledger = info;
      obsAffitti[`${a.portale}:${a.id}`] = { giorniOsservati: info.giorniOsservati, ribassiOsservati: info.ribassiOsservati };
    }
  }
}
const analisiAffitti = analyzeAffittiOpportunities(allAds, { osservazioni: obsAffitti, visionRegistry: visionAffitti });
const opportunitaAds = affittoAds.filter((a) => a.opportunitaAffitto);
console.log(`[affitti] ${analisiAffitti.analizzati} analizzati → ${analisiAffitti.opportunita} opportunità (${analisiAffitti.alto} alto, ${analisiAffitti.medio} medio)`);

// Ledger temporale: aggiorna la memoria con i cluster di QUESTO run e produce
// il diff (nuovi/ribassati/spariti/ripubblicati). Le aste restano fuori dalla
// memoria standard come dal dedup standard (D7): cluster con winner ad asta.
let diff = null;
let gone = [];
if (ledger) {
  const standardClusters = clusters.filter((c) => !detectAuction(c.winner));
  diff = updateLedger(ledger, standardClusters);
  await saveLedgerD1('ledger', ledger);
  const idx = buildKeyIndex(ledger);
  for (const a of allAds) {
    const info = adLedgerInfo(ledger, idx, a, diff);
    if (info) a.ledger = info;
  }
  for (const a of globalAds) {
    const info = adLedgerInfo(ledger, idx, a, diff);
    if (info) a.ledger = info;
  }
  // Delta del giorno per la vista «Oggi prima» (D39): da/a/pct del ribasso
  // osservato in QUESTO run. Presente solo sui ribassatiOggi.
  const deltaById = new Map(diff.ribassati.map((r) => [r.id, r]));
  for (const a of [...allAds, ...globalAds]) {
    const r = a.ledger?.ribassatoOggi ? deltaById.get(a.ledger.key) : null;
    if (r && r.da > 0) a.ledger.deltaOggi = { da: r.da, a: r.a, pct: +(((r.a - r.da) / r.da) * 100).toFixed(1) };
  }
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const goneIds = Object.entries(ledger.entries)
    .filter(([, e]) => e.stato === 'sparito' && (e.sparitoIl || '') >= cutoff)
    .map(([id]) => id);
  gone = [...goneIds].map((id) => {
    const e = ledger.entries[id];
    return {
      key: id, lastSeen: e.lastSeen, prezzo: e.prezzoCorrente,
      timeline: entryTimeline(e, 6), ...(e.ultimaIstantanea || {}),
    };
  });
  const guardMsg = diff.guardAttivo
    ? ` — GUARD: copertura crollata, sparizioni nuove congelate (${diff.sparitiConfermati.length} confermate da assenze >= 2 run)`
    : '';
  console.log(`[ledger] ${Object.keys(ledger.entries).length} voci in memoria: +${diff.nuovi.length} nuovi, ${diff.ribassati.length} ribassati, ${diff.spariti.length} spariti (${diff.sparitiConfermati.length} confermati), ${diff.ripubblicati.length} ripubblicati, ${diff.fusi.length} fusi${guardMsg}`);
}

// ---------------------------------------------------------------------------
// FRONTE COLLI (D15): sezione COMPLETAMENTE SEPARATA dal radar storico.
// Non entra in allAds, non passa dal dedup, non tocca il ledger né i profili
// BIG/SMA: legge colli/output/annunci-*.json (già profilato dal runner con
// applyColli) e lo pubblica in payload.colli. Se la cartella non esiste o non
// ha run, la chiave resta null e il sito mostra solo l'avviso informativo.
// ---------------------------------------------------------------------------
function buildColli(profilo) {
  // D65: il fronte colli è un profilo (di base `colline`) — archivio unico,
  // il profilo va nel suffisso del nome (i legacy senza suffisso restano validi).
  const COLLI_PROFILE = profilo?.id || 'colline';
  const P = profilo?.params || {};
  const prezzoMax = P.prezzoMax ?? PREZZO_MAX;
  const prezzoTarget = P.prezzoTarget ?? PREZZO_TARGET;
  const quotaMin = P.quotaMin ?? QUOTA_MIN;
  const climaDeltaMin = P.climaDeltaMin ?? CLIMA_DELTA_MIN;
  const comuniCount = Array.isArray(P.comuni) && P.comuni.length ? P.comuni.length : COMUNI_COLLI.length;
  let f = latestProfilePortalOutput(__dirname, 'colli', COLLI_PROFILE);
  // Run bloccato (403/anti-bot): il runner scrive annunci-*.json vuoto.
  // Il sito non deve perdere i dati dell'ultimo run riuscito: si risale
  // all'ultimo file non vuoto e si segnala il blocco.
  let blockedNote = null;
  const outDir = path.join(__dirname, 'colli', 'output');
  if (f && JSON.parse(fs.readFileSync(f, 'utf8')).length === 0 && fs.existsSync(outDir)) {
    const summaries = listProfileOutputFiles(outDir, COLLI_PROFILE, /^run-summary-.*\.json$/i).map((x) => x.name);
    const latestSum = summaries.map((x) => ({ x, m: fs.statSync(path.join(outDir, x)).mtimeMs }))
      .sort((a, b) => b.m - a.m)[0];
    if (latestSum) {
      try {
        const s = JSON.parse(fs.readFileSync(path.join(outDir, latestSum.x), 'utf8'));
        if (s.blocked) blockedNote = { at: s.startedAt, reason: s.blocked };
      } catch { /* summary illeggibile: niente nota */ }
    }
    const nonVuoti = listProfileOutputFiles(outDir, COLLI_PROFILE).filter(({ path: file }) => {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')).length > 0; } catch { return false; }
    });
    if (nonVuoti.length) {
      f = nonVuoti[0].path;
      console.warn(`[colli] ultimo run vuoto/bloccato: mantengo i dati di ${nonVuoti[0].name}`);
    }
  }
  const clima = (() => {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(__dirname, 'core', 'clima-cache.json'), 'utf8'));
      return c.riferimento && Number.isFinite(c.riferimento.mediaMax) ? {
        nome: c.riferimento.name,
        mediaMax: +c.riferimento.mediaMax.toFixed(1),
        mediaMin: c.riferimento.mediaMin != null ? +c.riferimento.mediaMin.toFixed(1) : null,
        elev: c.riferimento.elev,
        deltaMin: climaDeltaMin,
        anni: `${CLIMA_ANNO_INIZIO}-${CLIMA_ANNO_FINE}`,
      } : null;
    } catch { return null; }
  })();
  if (!f) {
    console.warn('[colli] nessun output: sezione vuota (esegui node colli/scrape.mjs)');
    return { ads: [], totale: 0, selezionati: 0, quasi: 0, esclusi: 0, source: null, riferimentoClima: clima, comuni: comuniCount, quotaMin, prezzoMax, prezzoTarget };
  }
  const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  // D65 — riprofilatura CORRENTE: il file su disco è già profilato col profilo
  // del run (core/runner), ma i parametri Colli possono essere cambiati dal
  // sito dopo la raccolta: si riapplica applyColli coi parametri del profilo
  // pubblicato (stessa funzione del runner: una sola fonte di verità).
  const ads = raw.map((a) => {
    const ad = { ...a, portale: a.portale || 'colli' };
    const r = valutaProfilo(ad, profilo, { regoleImparate });
    return Object.assign(ad, { esitoColli: r.esito, motivazioneColli: r.motivazione, colli: r.colli });
  });
  const sel = ads.filter((a) => a.esitoColli === 'Selezionato');
  const quasi = ads.filter((a) => a.esitoColli === 'Quasi idoneo')
    .sort((a, b) => (b.colli?.quasiRank ?? 0) - (a.colli?.quasiRank ?? 0));
  console.log(`[colli] ${ads.length} annunci → ${sel.length} selezionati, ${quasi.length} quasi idonei (${path.basename(f)})`);
  return {
    ads: [...sel, ...quasi],
    totale: ads.length,
    selezionati: sel.length,
    quasi: quasi.length,
    esclusi: ads.length - sel.length - quasi.length,
    source: path.basename(f),
    observedAt: observationTime(raw),
    riferimentoClima: clima,
    comuni: comuniCount,
    quotaMin,
    prezzoMax,
    prezzoTarget,
    ultimoBlocco: blockedNote,
  };
}
const colli = colliProfile ? buildColli(colliProfile) : null;

const payload = {
  generatedAt: new Date().toISOString(),
  source: 'multi-portale',
  portals,
  // Fronte collinare/appenninico: sezione separata, fuori da global e ledger.
  colli,
  // D65 — profili di selezione: esiti per profilo in posizione parallela a
  // global.ads (forma compatta [esito, motivazione]); i colli restano nella
  // sezione dedicata, qui solo i loro conteggi.
  profiles: buildProfilesPayload({
    profiles: profilesActive,
    ads: globalAds,
    esiti: esitiPerProfilo,
    colliProfileId: colliProfile?.id || null,
    colliCounts: colli ? { totale: colli.totale, selezionati: colli.selezionati, quasi: colli.quasi } : null,
  }),
  // Ultimo run per profilo (id → record): additivo, tollerato assente.
  profileRuns,
  global: { ads: globalAds, totaleLordo: allAds.length, duplicatiRimossi: removed, multiPortale: multi },
  // Lead privati da affitto: sezione dedicata (contatto manuale off-market).
  leadAffitti: leadAds,
  // Opportunità acquisto da affitti (datato/sotto mercato, privati E agenzie).
  opportunitaAffitti: opportunitaAds,
  deferred: DEFERRED,
  novita: diff ? {
    data: diff.data,
    nuovi: diff.nuovi.length,
    ribassati: diff.ribassati,
    spariti: gone,
    sparitiCount: diff.spariti.length,
    sparitiConfermati: diff.sparitiConfermati.length,
    riapparsi: diff.riapparsi.length,
    ripubblicati: diff.ripubblicati.length,
    fusi: diff.fusi.length,
    guardAttivo: diff.guardAttivo,
    storicoRun: ledger.runs.slice(-30),
    vociTotali: Object.keys(ledger.entries).length,
  } : null,
};

// Un payload strutturalmente invalido non sostituisce il sito precedente.
assertValidSiteData(payload);
fs.mkdirSync(OUT_DIR, { recursive: true });
const dataJs = `// Generato da build-site.mjs — non modificare a mano.\nwindow.RADAR_DATA = ${JSON.stringify(payload).replace(/</g, '\\u003c')};\n`;
fs.writeFileSync(path.join(OUT_DIR, 'data.js'), dataJs);

const SRC_DIR = path.join(__dirname, 'site-src');
for (const f of ['index.html', 'app.js', 'style.css', 'theme.js', 'font.js', 'price-chart.js']) {
  fs.copyFileSync(path.join(SRC_DIR, f), path.join(OUT_DIR, f));
}
// Nucleo scarti manuali: gemello browser di core/scarti.mjs (test-scarti.mjs).
fs.copyFileSync(path.join(__dirname, 'core', 'scarti-core.js'), path.join(OUT_DIR, 'scarti-core.js'));
// Motivi di scarto con categorie: gemello browser di core/motivi-scarto.mjs
// (test-motivi-scarto.mjs). Serve all'editor nel dettaglio e all'export motivi.
fs.copyFileSync(path.join(__dirname, 'core', 'motivi-scarto-core.js'), path.join(OUT_DIR, 'motivi-scarto-core.js'));
// D48: gemello UMD del motore di dedup per il check duplicati nel browser.
fs.copyFileSync(path.join(__dirname, 'core', 'dup-core.js'), path.join(OUT_DIR, 'dup-core.js'));
fs.copyFileSync(path.join(__dirname, 'core', 'scarti-identita.js'), path.join(OUT_DIR, 'scarti-identita.js'));
// D65: codici motivo derivati dalla motivazione (gemello UMD di reason-codes.mjs).
fs.copyFileSync(path.join(__dirname, 'core', 'reason-codes-core.js'), path.join(OUT_DIR, 'reason-codes-core.js'));

// Catalog filenames and asset versions depend on content, preserving the cache
// for unchanged UI assets when only the property data changes.
const catalog = writeCatalogAssets(OUT_DIR, payload);
console.log(`[catalogo] ${catalog.bytes} byte, rappresentazione compatta senza perdita di dati`);
console.log(`Sito generato: ${path.join(OUT_DIR, 'index.html')}`);
console.log('Apri index.html con doppio clic (nessun server necessario).');
