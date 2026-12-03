// Trasporto Nominatim condiviso (E6): cache persistente query→risultato +
// rate-limit 1 req/s GLOBALE cross-processo (8 scraper in parallelo condividono
// la stessa policy verso nominatim.openstreetmap.org).
// - Cache: core/nominatim-cache.json, chiave = query normalizzata,
//   valore = { rows, fetchedAt }, TTL 30 giorni. Scrittura via json-store (merge).
// - Rate: core/nominatim-rate.json { lastRequestAt } sotto lock: se l'ultima
//   richiesta (di QUALSIASI processo) è più recente di 1100ms si attende la
//   differenza e si riprova; il timestamp si aggiorna dentro il lock, subito
//   prima del fetch. Le risposte in cache NON consumano token.
// La logica di accettazione risultati (acceptable/plausible) resta in enrich.mjs.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, updateJson } from './json-store.mjs';

const CORE = path.dirname(fileURLToPath(import.meta.url));
export const NOMINATIM_CACHE_FILE = path.join(CORE, 'nominatim-cache.json');
export const NOMINATIM_RATE_FILE = path.join(CORE, 'nominatim-rate.json');
export const TTL_DAYS = 30;
export const MIN_INTERVAL_MS = 1100;

const UA = 'PersonalHousingSearch/1.0 (local research script; contact: local user)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Query normalizzata: trim, spazi collassati, lowercase (varianti di
// maiuscole/spazi degli adapter devono colpire la stessa voce di cache).
export function normalizeQuery(q) {
  return String(q || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function freshEntry(entry, nowMs) {
  if (!entry || !Array.isArray(entry.rows) || !entry.fetchedAt) return null;
  const ageDays = (nowMs - new Date(entry.fetchedAt).getTime()) / 86400000;
  return ageDays <= TTL_DAYS ? entry : null;
}

// Lettura cache senza lock (le voci scadute contano come miss).
export function cacheGet(q, { file = NOMINATIM_CACHE_FILE, now = Date.now() } = {}) {
  const e = freshEntry(readJson(file, {})[normalizeQuery(q)], now);
  return e ? e.rows : null;
}

// Scrittura in merge per chiave (non sovrascrive le voci degli altri processi).
// Gli errori HTTP non vengono cachati: solo risposte ok (anche array vuoto,
// così una query senza risultati non viene ripetuta per 30 giorni).
export function cacheSet(q, rows, { file = NOMINATIM_CACHE_FILE } = {}) {
  const key = normalizeQuery(q);
  updateJson(file, (disk) => {
    disk[key] = { rows, fetchedAt: new Date().toISOString() };
    return disk;
  }, { default: {} });
}

// Acquisisce il "token" di rate-limit globale: ritorna quando è lecito fare
// UNA richiesta HTTP. Il timestamp viene riservato dentro il lock, quindi il
// chiamante deve partire subito col fetch (nessun await tra token e fetch).
async function acquireToken({ rateFile = NOMINATIM_RATE_FILE, minIntervalMs = MIN_INTERVAL_MS } = {}) {
  for (;;) {
    let waitMs = 0;
    updateJson(rateFile, (s) => {
      const last = Number(s.lastRequestAt) || 0;
      const now = Date.now();
      const elapsed = now - last;
      if (elapsed < minIntervalMs) { waitMs = minIntervalMs - elapsed; return s; }
      s.lastRequestAt = now;
      waitMs = 0;
      return s;
    }, { default: { lastRequestAt: 0 } });
    if (!waitMs) return;
    await sleep(waitMs);
  }
}

// Trasporto con cache + rate-limit. Stessa firma della vecchia nominatim(q)
// in enrich.mjs: ritorna l'array di righe jsonv2 di Nominatim.
export async function nominatimSearch(q, {
  cacheFile = NOMINATIM_CACHE_FILE,
  rateFile = NOMINATIM_RATE_FILE,
  minIntervalMs = MIN_INTERVAL_MS,
} = {}) {
  const cached = cacheGet(q, { file: cacheFile });
  if (cached) return cached; // hit: nessun token consumato
  await acquireToken({ rateFile, minIntervalMs });
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&countrycodes=it&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'it' } });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const rows = await res.json();
  try { cacheSet(q, rows, { file: cacheFile }); } catch { /* cache best effort */ }
  return rows;
}