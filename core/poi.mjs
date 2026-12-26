// POI condivisi (OpenStreetMap/Overpass): libreria + CLI generica multi-portale.
// Libreria: ensurePois(cacheFile) / computePoi(ad, pois).
// CLI: node core/poi.mjs --resume <json> [--refresh] [--reapply]
//   ricalcola il rank POI nel JSON; con --reapply riapplica anche filtri+flip
//   usando i moduli core e lo storico prezzi accanto al JSON.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  POI_BBOX, POI_CATEGORIES, MIN_POI_RANK, CACHE_TTL_DAYS,
  rankLabel, categoryScore, buildOverpassQuery, poiTipo,
} from './poi-config.mjs';
import { applyProfiles } from './filters.mjs';
import { detectNonResidential } from './filters.mjs';
import { analyzeFlip } from './flip.mjs';
import { readJson, withFileLockAsync, writeJsonAtomic } from './json-store.mjs';

const UA = 'PersonalHousingSearch/1.0 (local research script; contact: local user)';
const log = (m) => console.log(`[${new Date().toLocaleTimeString('it-IT')}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function distanceM(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}

async function fetchOverpass() {
  const query = buildOverpassQuery();
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];
  for (let attempt = 1; attempt <= 4; attempt++) {
    const url = endpoints[(attempt - 1) % endpoints.length];
    try {
      log(`Overpass (${url.split('/')[2]}), tentativo ${attempt}/4…`);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(150000),
      });
      if (res.status === 429 || res.status === 504 || res.status === 502) {
        const wait = attempt * 20000;
        log(`Overpass HTTP ${res.status}: attendo ${wait / 1000}s…`);
        await sleep(wait);
        continue;
      }
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const data = await res.json();
      return data.elements || [];
    } catch (e) {
      log(`Errore Overpass: ${e.message}`);
      if (attempt < 4) await sleep(attempt * 15000);
    }
  }
  throw new Error('Overpass non raggiungibile dopo 4 tentativi.');
}

export function normalizePois(elements) {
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
      c.tags.some((t) => {
        const [k, v] = t.split('=');
        return tags[k] === v;
      })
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

// Fallback euristico sul nome per le cache POI vecchie (senza flag).
const RE_NOME_TRENO = /\bstazione\b|\bferrovia\b|\btreno\b|\bFS\b/i;
const RE_NOME_BUS = /bus|fermata|capolinea/i;
const RE_NOME_STAZIONE = /stazione/i;

function poiFlags(p) {
  const nome = p.name || '';
  const treno = typeof p.treno === 'boolean' ? p.treno : RE_NOME_TRENO.test(nome);
  // Le fermate bus si chiamano spesso "<Comune> Stazione".
  const bus = typeof p.bus === 'boolean'
    ? p.bus
    : (RE_NOME_BUS.test(nome) || RE_NOME_STAZIONE.test(nome));
  return { treno, bus };
}

// Cache valida (TTL + bbox coprente) o null.
function cacheValida(c) {
  if (!c || !Array.isArray(c.pois) || !c.fetchedAt) return null;
  const ageDays = (Date.now() - new Date(c.fetchedAt).getTime()) / 86400000;
  const b = c.bbox;
  const bboxOk = b && b.south <= POI_BBOX.south && b.west <= POI_BBOX.west &&
    b.north >= POI_BBOX.north && b.east >= POI_BBOX.east;
  // Cache vecchia senza flag treno/bus → stale anche se TTL/bbox ok.
  if (c.pois.some((p) => typeof p.treno !== 'boolean' || typeof p.bus !== 'boolean')) return null;
  return ageDays <= CACHE_TTL_DAYS && bboxOk ? c : null;
}

// Carica la cache (TTL + validità bbox + flag treno/bus) o scarica da Overpass.
// Una cache vecchia senza flag treno/bus è considerata stale e riscaricata
// anche senza --refresh (vedi cacheValida).
// E7: cache scaduta → lock cross-processo e rilettura DOPO il lock: se un
// altro processo ha già riscaricato, si usa la sua cache fresca (niente
// doppio download da Overpass). Scrittura atomica tmp+rename.
export async function ensurePois(cacheFile, { refresh = false } = {}) {
  if (!refresh) {
    const c = cacheValida(readJson(cacheFile, null));
    if (c) {
      log(`Cache POI: ${c.pois.length} POI del ${c.fetchedAt.slice(0, 10)}.`);
      return c.pois;
    }
    if (fs.existsSync(cacheFile)) log('Cache POI scaduta o bbox non valida: riscarico.');
  }
  // Timeout ampio: il titolare del lock può stare scaricando da Overpass
  // (fino a ~10 min con i retry); gli altri processi attendono la sua cache.
  return withFileLockAsync(cacheFile, async () => {
    if (!refresh) {
      const fresh = cacheValida(readJson(cacheFile, null));
      if (fresh) {
        log(`Cache POI aggiornata da un altro processo: ${fresh.pois.length} POI del ${fresh.fetchedAt.slice(0, 10)}.`);
        return fresh.pois;
      }
    }
    // Heartbeat: un download Overpass legittimo può durare minuti; senza
    // toccare l'mtime del lock un altro processo lo crederebbe stale (>60s)
    // e farebbe takeover → doppio download. Il touch periodico lo evita.
    const lockDir = `${cacheFile}.lock`;
    const beat = setInterval(() => {
      try { const t = new Date(); fs.utimesSync(lockDir, t, t); } catch { /* lock già rilasciato */ }
    }, 20000);
    try {
      const elements = await fetchOverpass();
      const pois = normalizePois(elements);
      writeJsonAtomic(cacheFile, { fetchedAt: new Date().toISOString(), bbox: POI_BBOX, pois }, { indent: 1 });
      log(`Scaricati ${elements.length} elementi → ${pois.length} POI unici.`);
      return pois;
    } finally { clearInterval(beat); }
  }, { timeoutMs: 12 * 60 * 1000, staleMs: 120000 });
}

// Per un annuncio: POI più vicino per categoria + rank pesato 0-100.
export function computePoi(ad, pois) {
  if (ad.lat == null || ad.lon == null) return null;
  const byCat = {};
  for (const c of POI_CATEGORIES) byCat[c.key] = null;
  let treno = null;
  let bus = null;
  for (const p of pois) {
    const d = distanceM(ad.lat, ad.lon, p.lat, p.lon);
    const dm = Math.round(d);
    for (const k of p.cats) {
      if (!byCat[k] || d < byCat[k].distanceM) {
        byCat[k] = { distanceM: dm, name: p.name, osmId: p.id };
      }
    }
    // Stazione treni / fermata bus più vicine (flag POI o fallback euristico).
    const f = poiFlags(p);
    if (f.treno && (!treno || dm < treno.distanzaM)) {
      treno = { distanzaM: dm, nome: p.name ?? null };
    }
    if (f.bus && (!bus || dm < bus.distanzaM)) {
      bus = { distanzaM: dm, nome: p.name ?? null };
    }
  }
  let wSum = 0;
  let scoreSum = 0;
  const categories = {};
  for (const c of POI_CATEGORIES) {
    const near = byCat[c.key];
    const score = categoryScore(near?.distanceM);
    wSum += c.weight;
    scoreSum += c.weight * score;
    categories[c.key] = { distanzaM: near?.distanceM ?? null, nome: near?.name ?? null, punteggio: score };
  }
  const rank = Math.round(scoreSum / wSum);
  return {
    rank, etichetta: rankLabel(rank), categories, treno, bus,
    calcolatoAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------- CLI

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const getOpt = (flag, def) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : def;
  };
  const RESUME_FILE = getOpt('--resume', null);
  if (!RESUME_FILE || !fs.existsSync(RESUME_FILE)) {
    throw new Error('Uso: node core/poi.mjs --resume <json> [--refresh] [--reapply]');
  }
  const ads = JSON.parse(fs.readFileSync(RESUME_FILE, 'utf8'));
  const cacheFile = path.join(path.dirname(RESUME_FILE), 'poi-cache.json');
  const pois = await ensurePois(cacheFile, { refresh: args.includes('--refresh') });
  let withCoords = 0;
  for (const ad of ads) {
    ad.poi = computePoi(ad, pois);
    if (ad.poi) withCoords++;
  }
  if (args.includes('--reapply')) {
    for (const ad of ads) Object.assign(ad, applyProfiles(ad));
    analyzeFlip(ads, { detectNonResidential });
  }
  fs.writeFileSync(RESUME_FILE, JSON.stringify(ads, null, 2));
  log(`Rank POI calcolato per ${withCoords}/${ads.length} annunci (JSON aggiornato).`);
  const target = ads.filter((a) => ['Bologna', 'Pianoro', 'San Lazzaro di Savena'].includes(a.comune) && a.poi);
  target.sort((a, b) => b.poi.rank - a.poi.rank);
  for (const a of target.slice(0, 15)) {
    log(`  ${a.id} ${a.comune} — ${a.poi.rank}/100 (${a.poi.etichetta})${a.poi.rank < MIN_POI_RANK ? '  ← SOTTO SOGLIA' : ''}`);
  }
}