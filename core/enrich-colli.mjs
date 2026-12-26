// core/enrich-colli.mjs — arricchimento del fronte Colli.
// Non riusa geocodeAds di core/enrich.mjs: lì plausible() vincola i risultati
// a ≤12 km dai centri del radar storico (Bologna/Pianoro/San Lazzaro), quindi
// scarterebbe TUTTI i geocode dei comuni collinari/modenesi.
//
// Pipeline per annuncio senza coordinate:
//   1) indirizzo/zona/titolo via Nominatim (query strutturate come enrich.mjs)
//   2) fallback: il CAPOLUOGO del comune (sempre disponibile, ±2 km, dichiarato
//      in geocodeFonte) — i criteri di prossimità restano indicativi, i criteri
//      hard testuali no.
// Plausibilità: bounding box larga del fronte (POI_BBOX_COLLI) + 15 km di
// margine: scarta omònimi fuori zona senza dipendere dalla cache centri.
//
// POI: cache separata core/poi-cache-colli.json con bbox collinare. Fallimenti
// Overpass non fermano il run (i POI sono bonus soft, non criteri hard).

import fs from 'node:fs';
import { nominatimSearch } from './nominatim.mjs';
import { indirizzoDaTitolo } from './enrich.mjs';
import {
  POI_BBOX_COLLI, POI_CACHE_COLLI, comuneColli, loadColliCache,
} from './colli-config.mjs';
import { buildOverpassQuery, POI_CATEGORIES, poiTipo } from './poi-config.mjs';

const UA = 'PersonalHousingSearch/1.0 (local research script; contact: local user)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MARGIN = 0.15; // ~15 km di margine sulla bbox del fronte
export function inColliBbox(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const b = POI_BBOX_COLLI;
  return lat >= b.south - MARGIN && lat <= b.north + MARGIN
    && lon >= b.west - MARGIN && lon <= b.east + MARGIN;
}

const PLACE_TYPES = new Set(['suburb', 'quarter', 'hamlet', 'village', 'neighbourhood', 'locality', 'city_district', 'borough', 'town', 'city']);
function acceptable(r) {
  if (r.category === 'boundary') return false;
  return ['place', 'building', 'highway'].includes(r.category) || r.addresstype === 'house';
}
function acceptablePlace(r) {
  return acceptable(r) || (r.category === 'place' && PLACE_TYPES.has(r.addresstype));
}

async function tryQuery(q, check, comuneName) {
  const rows = await nominatimSearch(q, {});
  const hit = rows.find((r) => check(r)
    && inColliBbox(parseFloat(r.lat), parseFloat(r.lon))
    && (!comuneName || new RegExp(`\\b${comuneName.replace(/['’]/g, "['’]")}\\b`, 'i').test(r.display_name)));
  return hit || null;
}

export async function geocodeColli(ads, { log = () => {} } = {}) {
  const missing = ads.filter((a) => a.lat == null || a.lon == null);
  if (!missing.length) return 0;
  log(`[geocode-colli] ${missing.length} annunci senza coordinate`);
  const cacheCentri = loadColliCache();
  let ok = 0, fallback = 0;
  for (const ad of missing) {
    const com = comuneColli(ad.comune) || comuneColli(ad.zona);
    const comuneName = com?.name || ad.comune || '';
    let hit = null, fonteQ = '';

    // 1) indirizzo strutturato (stesso ordine di enrich.mjs)
    if (ad.indirizzo && comuneName) {
      let ind = String(ad.indirizzo).trim();
      if (!/^(?:via|viale|piazza|piazzale|vicolo|largo|borgo)\b/i.test(ind)) {
        ind = indirizzoDaTitolo(ind) || ind;
      }
      const isVia = /^(?:via|viale|piazza|piazzale|vicolo|largo)\b/i.test(ind);
      if (isVia) {
        fonteQ = `${ind}, ${comuneName}, Italia`;
        hit = await tryQuery(fonteQ, acceptable, comuneName);
      }
    }
    // 2) indirizzo dal titolo
    if (!hit) {
      const daTitolo = indirizzoDaTitolo(ad.titolo);
      if (daTitolo && comuneName) {
        fonteQ = `${daTitolo}, ${comuneName}, Italia`;
        hit = await tryQuery(fonteQ, acceptable, comuneName);
      }
      await sleep(1100);
    }
    // 3) zona come place
    if (!hit && ad.zona && comuneName) {
      const micro = ad.zona.split('/').pop().trim();
      if (micro) {
        fonteQ = `${micro}, ${comuneName}, Italia`;
        hit = await tryQuery(fonteQ, acceptablePlace, comuneName);
      }
      await sleep(1100);
    }
    if (hit) {
      ad.lat = parseFloat(hit.lat);
      ad.lon = parseFloat(hit.lon);
      ad.geocodeFonte = `Nominatim: ${fonteQ} → ${hit.display_name.split(',').slice(0, 3).join(',')} (${hit.addresstype})`;
      ok++;
      await sleep(1100);
      continue;
    }
    // 4) fallback capoluogo (dalla cache verificata D2)
    if (com) {
      const c = cacheCentri[`centro:${com.name}`];
      if (c && Number.isFinite(c.lat)) {
        ad.lat = c.lat;
        ad.lon = c.lon;
        ad.geocodeFonte = `Fallback capoluogo ${com.name} (${c.fonte}); precisione ±2 km`;
        ad.geocodeFallbackComune = true;
        fallback++;
      }
    }
    await sleep(1100);
  }
  log(`[geocode-colli] geocodificati ${ok}/${missing.length} (+${fallback} fallback capoluogo)`);
  return ok + fallback;
}

// Normalizza gli elementi Overpass nello stesso shape di core/poi.mjs
// ({ id, lat, lon, cats, name, treno, bus }) così computePoi è riusabile senza modifiche.
function normalizePoisColli(elements) {
  const seen = new Set();
  const pois = [];
  for (const el of elements) {
    const id = `${el.type}/${el.id}`;
    if (seen.has(id)) continue;
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    const tags = el.tags || {};
    const cats = POI_CATEGORIES.filter((c) =>
      c.tags.some((t) => { const [k, v] = t.split('='); return tags[k] === v; })
    ).map((c) => c.key);
    if (!cats.length) continue;
    seen.add(id);
    const { treno, bus } = poiTipo(tags);
    pois.push({
      id, lat, lon, cats,
      name: tags.name || tags.operator || tags.brand || null,
      treno, bus,
    });
  }
  return pois;
}

// Overpass con 2 endpoint e retry su 429/504/502 (come core/poi.mjs).
async function fetchOverpassColli(log) {
  const query = buildOverpassQuery(POI_BBOX_COLLI);
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];
  for (let attempt = 1; attempt <= 4; attempt++) {
    const url = endpoints[(attempt - 1) % endpoints.length];
    try {
      log(`[poi-colli] Overpass (${url.split('/')[2]}), tentativo ${attempt}/4…`);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(240000),
      });
      if (res.status === 429 || res.status === 504 || res.status === 502) {
        const wait = attempt * 20000;
        log(`[poi-colli] HTTP ${res.status}: attendo ${wait / 1000}s…`);
        await sleep(wait);
        continue;
      }
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const json = await res.json();
      return json.elements || [];
    } catch (e) {
      log(`[poi-colli] errore Overpass: ${e.message}`);
      if (attempt < 4) await sleep(attempt * 15000);
    }
  }
  throw new Error('Overpass non raggiungibile dopo 4 tentativi.');
}

// POI con cache separata e bbox collinare. Best-effort: mai throw.
export async function enrichPoiColli(ads, { log = () => {}, refresh = false, cacheFile = POI_CACHE_COLLI } = {}) {
  const withCoords = ads.filter((a) => a.lat != null && a.lon != null);
  if (!withCoords.length) { log('[poi-colli] nessuna coordinata, salto'); return; }
  let cache = null;
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* prima run */ }
  const ageOk = cache?.fetchedAt && (Date.now() - new Date(cache.fetchedAt).getTime()) / 86400000 <= 30;
  const bboxOk = cache?.bbox && cache.bbox.south <= POI_BBOX_COLLI.south && cache.bbox.west <= POI_BBOX_COLLI.west
    && cache.bbox.north >= POI_BBOX_COLLI.north && cache.bbox.east >= POI_BBOX_COLLI.east;
  if (!refresh && cache?.pois?.length && ageOk && bboxOk) {
    log(`[poi-colli] cache: ${cache.pois.length} POI del ${cache.fetchedAt.slice(0, 10)}`);
  } else {
    log('[poi-colli] scarico POI Overpass per la bbox collinare (può richiedere qualche minuto)…');
    const elements = await fetchOverpassColli(log);
    const pois = normalizePoisColli(elements);
    cache = { fetchedAt: new Date().toISOString(), bbox: POI_BBOX_COLLI, pois };
    fs.writeFileSync(cacheFile, JSON.stringify(cache));
    log(`[poi-colli] cache salvata: ${pois.length} POI (${elements.length} elementi)`);
  }
  const { computePoi } = await import('./poi.mjs');
  for (const ad of withCoords) ad.poi = computePoi(ad, cache.pois);
  log(`[poi-colli] rank calcolato per ${withCoords.length} annunci`);
}

export async function enrichColliAds(ads, { log = () => {}, skipGeocode = false, refreshPoi = false, skipPoi = false } = {}) {
  if (!skipGeocode) await geocodeColli(ads, { log });
  if (!skipPoi) {
    try {
      await enrichPoiColli(ads, { log, refresh: refreshPoi });
    } catch (e) {
      log(`[poi-colli] ⚠ POI non disponibili (${e.message}): bonus soft "centri vitali" da coordinate`);
    }
  }
}
