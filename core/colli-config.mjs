// Fronte "Colli" — configurazione speciale di ricerca (decisione D15).
// Obiettivo dell'utente: casa sui colli/appennino bolognese e modenese,
// budget target 25.000 € con tetto hard 40.000 € (alzato da 30.000 € il
// 10/12/2026, decisione D24), quota minima 600 m s.l.m. (D24), discrete
// condizioni, posto camper ≥ 6,7 m, ingresso indipendente, orto/terreno,
// 2 camere + 1 bagno + cucina. Bonus SOFT (mai esclusione): vicinanza a centri
// vitali, ferrovia, trekking/scorci naturalistici.
//
// Questo modulo è l'UNICA fonte di verità geografica/economica del fronte.
// NON modifica core/geo.mjs (che resta la whitelist del radar storico
// Bologna/Pianoro/San Lazzaro): i due sistemi convivono e sono indipendenti.
//
// Coordinate: MAI scritte a mano (decisione D2). Qui non ci sono coordinate:
// vengono verificate via Nominatim e cachate in core/colli-cache.json dallo
// script core/verify-colli.mjs. nearestCenterColli() legge quella cache; se un
// centro non è ancora verificato il rank resta nullo e l'annuncio NON viene
// escluso per distanza (fail-open dichiarato, il gate hard resta il comune).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Economia
// ---------------------------------------------------------------------------
export const PREZZO_TARGET = 25000;   // obiettivo dichiarato dall'utente
export const PREZZO_MAX = 40000;      // tetto "hard": oltre = escluso (D24: era 30.000)
export const MQ_MIN = 40;             // sotto = fuori target abitativo

// ---------------------------------------------------------------------------
// Geografia — comuni ammessi ("prima collina + Appennino medio")
// slug = forma canonica usata per costruire le URL dei portali (minuscolo,
// trattini, senza provincia). name = forma leggibile (usata anche per il
// geocoding Nominatim e come `area`).
// ---------------------------------------------------------------------------
const COMUNI_BO = [
  { slug: 'sasso-marconi', name: 'Sasso Marconi' },
  { slug: 'zola-predosa', name: 'Zola Predosa' },
  { slug: 'casalecchio-di-reno', name: 'Casalecchio di Reno' },
  { slug: 'monte-san-pietro', name: 'Monte San Pietro' },
  { slug: 'valsamoggia', name: 'Valsamoggia' },
  { slug: 'pianoro', name: 'Pianoro' },
  { slug: 'monzuno', name: 'Monzuno' },
  { slug: 'marzabotto', name: 'Marzabotto' },
  { slug: 'ozzano-dell-emilia', name: "Ozzano dell'Emilia" },
  { slug: 'monterenzio', name: 'Monterenzio' },
  { slug: 'loiano', name: 'Loiano' },
  { slug: 'monghidoro', name: 'Monghidoro' },
  { slug: 'san-benedetto-val-di-sambro', name: 'San Benedetto Val di Sambro' },
  { slug: 'castiglione-dei-pepoli', name: 'Castiglione dei Pepoli' },
  { slug: 'vergato', name: 'Vergato' },
  { slug: 'castel-di-casio', name: 'Castel di Casio' },
];
const COMUNI_MO = [
  { slug: 'castelnuovo-rangone', name: 'Castelnuovo Rangone' },
  { slug: 'castelvetro-di-modena', name: 'Castelvetro di Modena' },
  { slug: 'spilamberto', name: 'Spilamberto' },
  { slug: 'vignola', name: 'Vignola' },
  { slug: 'marano-sul-panaro', name: 'Marano sul Panaro' },
  { slug: 'guiglia', name: 'Guiglia' },
  { slug: 'zocca', name: 'Zocca' },
  { slug: 'montese', name: 'Montese' },
  { slug: 'serramazzoni', name: 'Serramazzoni' },
  { slug: 'pavullo-nel-frignano', name: 'Pavullo nel Frignano' },
  { slug: 'lama-mocogno', name: 'Lama Mocogno' },
  { slug: 'polinago', name: 'Polinago' },
];

export const COMUNI_COLLI = [
  ...COMUNI_BO.map((c) => ({ ...c, provincia: 'BO' })),
  ...COMUNI_MO.map((c) => ({ ...c, provincia: 'MO' })),
];

// Match del comune: insensibile ad accenti/apostrofi/trattini/spazi, perché i
// portali scrivono in forme diverse ("Ozzano dell'Emilia", "ozzano-dell-emilia",
// "San Benedetto Val di Sambro"). La chiave è la forma canonica lowercase senza
// spazi né segni diacritici né separatori.
const canon = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/['’]/g, '')
  .replace(/[^a-z0-9]/g, '');

const BY_CANON = new Map();
for (const c of COMUNI_COLLI) {
  BY_CANON.set(canon(c.name), c);
  BY_CANON.set(canon(c.slug), c);
}

export function comuneColli(nome) {
  return BY_CANON.get(canon(nome)) || null;
}
export function inColliComuni(nome) {
  return comuneColli(nome) !== null;
}
export const SLUG_COLLI = COMUNI_COLLI.map((c) => c.slug);

// ---------------------------------------------------------------------------
// Distanza massima dai centri del fronte (per la plausibilità del geocoding).
// Il territorio è molto più vasto del radar storico: 45 km copre gli
// homonimi intra-area senza ammettere risultati fuori zona.
// ---------------------------------------------------------------------------
export const MAX_GEOCODE_COLLI_KM = 45;

// ---------------------------------------------------------------------------
// Cache coordinate centri collinari (verificate via Nominatim, mai a mano).
// Formato: { [chiave]: { lat, lon, fonte, verificatoIl } } — stesso shape di
// core/frazione-cache.json. letta da core/verify-colli.mjs e da nearestCenterColli.
// ---------------------------------------------------------------------------
export const COLLI_CACHE_FILE = path.join(HERE, 'colli-cache.json');

let _cache = null;
export function loadColliCache() {
  if (_cache) return _cache;
  try {
    _cache = JSON.parse(fs.readFileSync(COLLI_CACHE_FILE, 'utf8'));
  } catch {
    _cache = {};
  }
  return _cache;
}

// Centri abitati verificati (capoluoghi comunali + frazioni principali usate
// come riferimento di prossimità). Chiave = nome canonico del comune.
export function centriColli() {
  const c = loadColliCache();
  return Object.entries(c)
    .filter(([k, v]) => k.startsWith('centro:') && Number.isFinite(v?.lat) && Number.isFinite(v?.lon))
    .map(([k, v]) => ({ name: k.slice('centro:'.length), lat: v.lat, lon: v.lon }));
}

// Stazioni ferroviarie verificate (bonus soft "raggiungibile con ferrovia").
export function stazioniColli() {
  const c = loadColliCache();
  return Object.entries(c)
    .filter(([k, v]) => k.startsWith('stazione:') && Number.isFinite(v?.lat) && Number.isFinite(v?.lon))
    .map(([k, v]) => ({ name: k.slice('stazione:'.length), lat: v.lat, lon: v.lon }));
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Centro abitato del fronte più vicino a (lat, lon). Ritorna { name, km } o
// null se nessuna coordinata è verificata (fronte non ancora geocodificato).
export function nearestCenterColli(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const centri = centriColli();
  if (!centri.length) return null;
  let best = null;
  for (const c of centri) {
    const km = haversineKm(lat, lon, c.lat, c.lon);
    if (!best || km < best.km) best = { name: c.name, km };
  }
  return best;
}

// Stazione ferroviaria più vicina (per il bonus soft).
export function nearestStazioneColli(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const st = stazioniColli();
  if (!st.length) return null;
  let best = null;
  for (const s of st) {
    const km = haversineKm(lat, lon, s.lat, s.lon);
    if (!best || km < best.km) best = { name: s.name, km };
  }
  return best;
}

// ---------------------------------------------------------------------------
// POI del fronte: bbox appenninica/collinare + soglie proprie.
// La cache è SEPARATA (core/poi-cache-colli.json) per non invalidare quella
// dei 34 portali storici, la cui bbox è più stretta.
// ---------------------------------------------------------------------------
export const POI_BBOX_COLLI = { south: 44.10, west: 10.60, north: 44.70, east: 11.75 };
export const POI_CACHE_COLLI = path.join(HERE, 'poi-cache-colli.json');
// Soglia POI volutamente BASSA: i borghi collinari hanno pochissimi servizi e
// un rank ≥35 (quello del radar urbano) azzererebbe il fronte. 15 = almeno un
// paio di servizi di base raggiungibili.
export const MIN_POI_COLLI = 15;

// ---------------------------------------------------------------------------
// Pesi dei bonus soft (punteggio, mai esclusione).
// ---------------------------------------------------------------------------
export const BONUS = {
  ferrovia: { punti: 30, maxKm: 10, label: 'Ferrovia raggiungibile' },
  trekking: { punti: 20, label: 'Trekking / scorci naturalistici' },
  centriVitali: { punti: 20, label: 'Vicino a centri vitali' },
  prezzoSottoTarget: { punti: 15, label: 'Prezzo sotto il target 25k' },
};

// ---------------------------------------------------------------------------
// Criterio climatico HARD (richiesta utente): a luglio l'immobile deve stare
// almeno CLIMA_DELTA_MIN °C sotto il quartiere Savena di Bologna (media delle
// massime giornaliere, climatologia ERA5-Land su CLIMA_ANNO_INIZIO..FINE).
// Valutato sulle COORDINATE DELL'IMMOBILE (non sul capoluogo), con cache per
// cella di CLIMA_CELLA gradi (~1 km) in core/clima-cache.json.
// ---------------------------------------------------------------------------
export const CLIMA_DELTA_MIN = 5;          // °C in meno rispetto al riferimento
export const CLIMA_ANNO_INIZIO = 2020;
export const CLIMA_ANNO_FINE = 2024;
export const CLIMA_CELLA = 0.01;           // ~1 km
export const CLIMA_CACHE_FILE = path.join(HERE, 'clima-cache.json');
export const CLIMA_MESE = '07';            // luglio
// Riferimento: quartiere Savena (Bologna). Coordinate NON scritte a mano (D2):
// verify-colli.mjs le risolve via Nominatim nella chiave 'rif:savena'.
export const CLIMA_RIF = {
  key: 'rif:savena',
  name: 'Quartiere Savena (Bologna)',
  query: 'Savena, Monte Donato, Bologna, Italia',
  addresstype: 'suburb',
};

// ---------------------------------------------------------------------------
// Criterio altimetrico HARD (decisione D24, richiesta utente 10/12/2026):
// l'immobile deve stare ad almeno QUOTA_MIN metri s.l.m. È un criterio
// AGGIUNTIVO e indipendente da quello climatico: entrambi devono passare per
// essere "Selezionato". La quota è letta sulle COORDINATE DELL'IMMOBILE via
// API altimetrica pubblica (OpenTopoData srtm30m, fallback open-elevation —
// verificata il 10/12/2026, nessuna chiave richiesta), con cache per punto in
// core/quota-cache.json gestita da core/quota-colli.mjs. Mai scritta a mano
// (D2). Fail-open: quota non ricavabile → criterio "non valutabile" (mai
// 'Selezionato', mai esclusione).
// ---------------------------------------------------------------------------
export const QUOTA_MIN = 600;              // metri s.l.m.
export const QUOTA_CACHE_FILE = path.join(HERE, 'quota-cache.json');
// Arrotondamento della chiave di cache: 0,001° ≈ 100 m — punti vicini
// condividono il dato senza confondere quote diverse (srtm30m è puntuale).
export const QUOTA_CELLA = 0.001;

// ---------------------------------------------------------------------------
// Regex lessicali per i criteri HARD testuali (camper, ingresso indipendente,
// orto). Sono volutamente ampie: in collina il "posto camper" è spesso descritto
// come "piazzale", "cortile", "spazio esterno", "terreno pianeggiante".
// ---------------------------------------------------------------------------
export const RE_CAMPER = /\b(camper|camping\s*car|caravan|roulotte|auto\s*caravan|piazzale|ampio\s+cortile|cortile\s+ampio|spazio\s+esterno\s+(?:ampio|pianeggiante)|area\s+di\s+sosta|posto\s+auto\s+(?:multiplo|ampio)|parcheggio\s+(?:ampio|privato|esterno))\b/i;
export const RE_CAMPER_METRI = /(\d{1,2}[.,]?\d?)\s*(?:metri|m\b|x\s*\d)/i;

export const RE_INGRESSO_INDIPENDENTE = /\b(ingresso\s+indipendente|indipendente|semi[\s-]*indipendente|casa\s+(?:singola|indipendente|libera)|libera\s+su\s+\d+\s+lati|no\s+condominio|senza\s+spese\s+condominiali|priva\s+di\s+spese\s+condominiali|cielo[\s-]*terra|porzione\s+(?:di\s+casa\s+)?(?:indipendente|libera)|terra[\s-]*cielo|accesso\s+privato|ingresso\s+privato|corte\s+(?:esclusiva|privata|propria)|cortile\s+(?:esclusivo|privato|proprio))\b/i;

export const RE_ORTO = /\b(orto|orti\b|giardino|terreno|appezzamento|lotto\s+di\s+terreno|terra\b|podere|fondo\s+agricolo|terreno\s+agricolo|area\s+verde|verde\s+privato|corte\s+esterna|spazio\s+esterno|cortile)\b/i;

export const RE_CUCINA = /\b(cucina|abitabile\s+con\s+cucina|cucinotto|angolo\s+cottura|zona\s+cottura|tinello\s+con\s+cucina)\b/i;

// Stato "almeno discreto": esclude ruderi e immobili da demolire, ammette
// "da ristrutturare" (lavori ordinari) e tutto ciò che è abitabile.
export const STATI_ESCLUSI_COLLI = /demolire|rudere|collabente|inagibile|fatiscente|cattivo\s+stato|pessimo/i;
