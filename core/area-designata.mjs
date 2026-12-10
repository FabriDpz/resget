// core/area-designata.mjs — "Area designata": criterio geografico a POLIGONO.
//
// Sostituisce l'approssimazione "≤ N km dal centro abitato più vicino" (11 punti
// in core/geo.mjs + raggio) come definizione dell'area di ricerca: quei cerchi
// coprono solo il 64,9% dell'area realmente designata dall'utente (misurato su
// griglia 0,005°); 5 km → 89,4%, 6 km → 94,5%. Il poligono copre il 100% per
// costruzione.
//
// Fonte di verità (unione di 3 componenti, immobiliare.it/requisiti-immobilare.md
// §3 "Area geografica"):
//   1. poligono disegnato dall'utente nella ricerca salvata (parametro `vrt`,
//      URL in §4) — 59 coppie lat,lon, anello chiuso;
//   2. confine amministrativo del Comune di Pianoro;
//   3. confine amministrativo del Comune di San Lazzaro di Savena.
//
// Coordinate: MAI scritte a mano (decisione D2), qui come nel resto del repo.
// Questo modulo NON contiene geometrie e NON legge la rete: legge SOLO la cache
// core/area-cache.json, generata da core/verify-area-designata.mjs (che estrae
// il poligono dal documento di requisiti e scarica i confini da Nominatim).
// Stesso pattern di core/colli-config.mjs + core/verify-colli.mjs + colli-cache.json.
//
// SEMANTICA DEL FALLIMENTO (importante per chi fa il wiring):
//   inAreaDesignata() ritorna `null` — NON false — quando la cache non è pronta
//   (assente, vuota o corrotta). Il chiamante interpreta null come "criterio a
//   poligono non disponibile → ripiega sul vecchio test a raggio". Il radar non
//   deve mai azzerarsi perché manca una cache rigenerabile con un comando.
//   Con cache pronta il verdetto è invece netto: true/false (fail-closed sul
//   criterio geografico, che è un dato verificato).
//
// Geometrie invalide nella cache (tipo diverso da Polygon/MultiPolygon, vertici
// non finiti, anelli degeneri) vengono IGNORATE, mai un'eccezione: una voce
// rovinata non può fermare la raccolta.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Cache delle geometrie (gitignored, rigenerabile: node core/verify-area-designata.mjs).
export const AREA_CACHE_FILE = path.join(HERE, 'area-cache.json');

// Chiavi della cache. `poligono:bologna` è la componente obbligatoria: senza di
// essa l'area non è "pronta" (il confine dei due comuni da solo non definisce
// l'area disegnata dall'utente su Bologna).
export const CHIAVE_POLIGONO = 'poligono:bologna';
export const PREFISSO_COMUNE = 'comune:';

// ---------------------------------------------------------------------------
// Lettura cache (memoizzata: il radar chiama inAreaDesignata per ogni annuncio)
// ---------------------------------------------------------------------------
let _cache = null;
let _geometrie = null;

// {} se il file è assente, illeggibile o corrotto. Memoizzata.
export function loadAreaCache() {
  if (_cache) return _cache;
  try {
    const parsed = JSON.parse(fs.readFileSync(AREA_CACHE_FILE, 'utf8'));
    _cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    _cache = {};
  }
  return _cache;
}

// Invalida la memoizzazione. Serve a chi SCRIVE la cache nello stesso processo
// (core/verify-area-designata.mjs) e ai test: senza, la validazione finale
// leggerebbe lo snapshot (vecchio o vuoto) caricato alla prima chiamata.
export function resetAreaCache() {
  _cache = null;
  _geometrie = null;
}

// Un anello GeoJSON valido: ≥4 posizioni (3 vertici distinti + chiusura) e
// coordinate [lon, lat] entrambe finite.
function anelloValido(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  return ring.every((p) => Array.isArray(p) && p.length >= 2
    && Number.isFinite(p[0]) && Number.isFinite(p[1]));
}

// Solo Polygon e MultiPolygon sono ammessi (RFC 7946); tutto il resto è scartato.
// Il senso di percorrenza degli anelli non conta: il ray casting è insensibile.
export function geometriaValida(geom) {
  if (!geom || typeof geom !== 'object') return false;
  const c = geom.coordinates;
  if (geom.type === 'Polygon') {
    return Array.isArray(c) && c.length >= 1 && c.every(anelloValido);
  }
  if (geom.type === 'MultiPolygon') {
    return Array.isArray(c) && c.length >= 1
      && c.every((pol) => Array.isArray(pol) && pol.length >= 1 && pol.every(anelloValido));
  }
  return false;
}

// Le geometrie GeoJSON utilizzabili, nell'ordine della cache. Memoizzata.
export function geometrieArea() {
  if (_geometrie) return _geometrie;
  const c = loadAreaCache();
  _geometrie = Object.values(c)
    .filter((v) => v && geometriaValida(v.geometry))
    .map((v) => v.geometry);
  return _geometrie;
}

// L'area è utilizzabile se contiene almeno il poligono di Bologna valido.
export function areaPronta() {
  const v = loadAreaCache()[CHIAVE_POLIGONO];
  return Boolean(v && geometriaValida(v.geometry));
}

// ---------------------------------------------------------------------------
// Point-in-polygon
// ---------------------------------------------------------------------------

// Ray casting su un singolo anello [[lon, lat], ...]: conta gli attraversamenti
// di una semiretta orizzontale uscente verso est dal punto (lat, lon).
// Convenzione sui bordi (deterministica, non "casuale"): il bordo OVEST e il
// bordo SUD contano come DENTRO, il bordo EST e il NORD come FUORI (celle
// semi-aperte). Sugli spigoli il verdetto dipende quindi da quali lati incidono:
// non è un caso rilevante in produzione (coordinate reali di geocoding, mai un
// vertice esatto), ma è fissato qui per renderlo testabile.
export function ringHas(ring, lat, lon) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Polygon con buchi: anello 0 = esterno, anelli 1..n = buchi (RFC 7946).
// MultiPolygon: dentro se dentro almeno uno dei poligoni.
function poligonoHas(rings, lat, lon) {
  if (!Array.isArray(rings) || !rings.length) return false;
  if (!ringHas(rings[0], lat, lon)) return false;
  for (let i = 1; i < rings.length; i++) {
    if (ringHas(rings[i], lat, lon)) return false;   // dentro un buco → fuori
  }
  return true;
}

export function geomHas(geom, lat, lon) {
  if (!geom || typeof geom !== 'object') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const c = geom.coordinates;
  if (geom.type === 'Polygon') return poligonoHas(c, lat, lon);
  if (geom.type === 'MultiPolygon') {
    if (!Array.isArray(c)) return false;
    for (const pol of c) if (poligonoHas(pol, lat, lon)) return true;
    return false;
  }
  return false;   // tipo non supportato: mai dentro
}

// Unione delle geometrie dell'area designata.
// Ritorna null se l'area non è pronta (vedi header), true/false altrimenti.
export function inAreaDesignata(lat, lon) {
  if (!areaPronta()) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  for (const g of geometrieArea()) {
    if (geomHas(g, lat, lon)) return true;
  }
  return false;
}
