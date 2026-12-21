// core/quota-colli.mjs — criterio altimetrico HARD del fronte Colli (D24).
//
// Regola utente (10/12/2026): "altezza minima 600 m". Implementata con dati
// altimetrici REALI, mai scritti a mano (D2).
//
// Fonte primaria: OpenTopoData SRTM30m (https://api.opentopodata.org),
// pubblica e senza chiave, batch fino a 100 punti per GET con separatore "|".
// Verificata il 10/12/2026 su punti noti del fronte: Monzuno 788 m (ERA5-Land
// griglia ~1 km: 786 m; ASTER30m: 790 m), Rioveggio 633 m, Savena 81 m.
// La precisione puntuale (~±5 m tra dataset) è adeguata a una soglia di 600 m,
// diversamente dall'elevation dell'archive-api Open-Meteo che è la quota della
// CELLA di griglia ERA5-Land (~11 km) e quindi inutilizzabile per questo gate.
// Fallback: api.open-elevation.com (stessa forma batch, valori float).
//
// Ritmo (policy pubblica OpenTopoData): ≤ 1 richiesta/s → MIN_INTERVAL_MS
// 1200 tra un batch e l'altro. Un batch copre fino a QUOTA_BATCH punti, quindi
// l'intero fronte si valuta con poche richieste.
//
// Fail-open (D2, stesso contratto di clima-colli.mjs): coordinate assenti,
// API irraggiungibile o quota nulla (nodata) → ok: null, il criterio resta
// "non valutabile" e l'annuncio NON viene escluso (non può però entrare nei
// "Selezionato").
//
// La cache è per PUNTO arrotondato a QUOTA_CELLA (~100 m): core/quota-cache.json
// { punti: { "44.350,10.990": { elev, fonte, calcolatoIl } } } — gitignored.

import fs from 'node:fs';
import { QUOTA_MIN, QUOTA_CACHE_FILE, QUOTA_CELLA } from './colli-config.mjs';

const UA = 'PersonalHousingSearch/1.0 (local research script; contact: local user)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN_INTERVAL_MS = 1200;   // ritmo ≤ 1 req/s sull'API pubblica
const QUOTA_BATCH = 50;         // punti per richiesta (limite API: 100)

let _cache = null;
function loadCache() {
  if (_cache) return _cache;
  try { _cache = JSON.parse(fs.readFileSync(QUOTA_CACHE_FILE, 'utf8')); } catch { _cache = { punti: {} }; }
  if (!_cache.punti) _cache.punti = {};
  return _cache;
}
function saveCache() {
  fs.writeFileSync(QUOTA_CACHE_FILE, JSON.stringify(_cache, null, 1));
}

export const quotaKey = (lat, lon) => {
  const la = Math.round(lat / QUOTA_CELLA) * QUOTA_CELLA;
  const lo = Math.round(lon / QUOTA_CELLA) * QUOTA_CELLA;
  return `${la.toFixed(3)},${lo.toFixed(3)}`;
};

// Un batch altimetrico. Prova OpenTopoData srtm30m (3 tentativi con backoff su
// 429/5xx); se proprio non risponde passa a open-elevation. Ritorna
// Map<key, { elev, fonte }> (solo punti con quota finita e non nodata).
async function fetchBatch(points, log) {
  const locs = points.map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`).join('|');
  const sources = [
    {
      nome: 'opentopodata-srtm30m',
      url: `https://api.opentopodata.org/v1/srtm30m?locations=${encodeURIComponent(locs)}`,
      parse(j) {
        if (j.status !== 'OK') throw new Error(j.error || `status ${j.status}`);
        return (j.results || []).map((r) => ({
          lat: r.location?.lat, lon: r.location?.lng ?? r.location?.lon, elev: r.elevation,
        }));
      },
    },
    {
      nome: 'open-elevation',
      url: `https://api.open-elevation.com/api/v1/lookup?locations=${encodeURIComponent(locs)}`,
      parse: (j) => (j.results || []).map((r) => ({ lat: r.latitude, lon: r.longitude, elev: r.elevation })),
    },
  ];
  for (const src of sources) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await fetch(src.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
        if (r.status === 429 || r.status >= 500) { await sleep(attempt * 8000); continue; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const rows = src.parse(await r.json());
        // L'API risponde nello STESSO ORDINE dei punti inviati: la chiave di
        // cache si ricava dalla posizione, non dalle coordinate di risposta
        // (che possono essere arrotondate dal dataset).
        const out = new Map();
        rows.forEach((row, i) => {
          const p = points[i];
          if (!p || !Number.isFinite(row.elev)) return;
          out.set(quotaKey(p.lat, p.lon), { elev: Math.round(row.elev), fonte: src.nome });
        });
        return out;
      } catch (e) {
        if (attempt === 3) { log(`[quota] ${src.nome} errore (${e.message})`); break; }
        await sleep(attempt * 8000);
      }
    }
    await sleep(MIN_INTERVAL_MS);
  }
  return null;
}

let _lastFetch = 0;
async function throttled(points, log) {
  const wait = MIN_INTERVAL_MS - (Date.now() - _lastFetch);
  if (wait > 0) await sleep(wait);
  const res = await fetchBatch(points, log);
  _lastFetch = Date.now();
  return res;
}

// Timbra ad.quota su tutti gli annunci del fronte (chiamata dal runner dopo il
// geocoding, insieme ad applyClimaAds, prima della profilatura finale:
// applyColli legge ad.quota in modo sincrono). Ritorna { valutati, sopra,
// nonValutabili }.
export async function applyQuotaAds(ads, { log = () => {}, quotaMin = QUOTA_MIN } = {}) {
  const soglia = Number.isFinite(Number(quotaMin)) ? Number(quotaMin) : QUOTA_MIN;
  const c = loadCache();
  const stamp = (a, entry) => {
    if (!entry) { a.quota = { ok: null, motivazione: 'quota non ricavabile (API altimetrica)' }; return; }
    a.quota = {
      ok: entry.elev >= soglia,
      elev: entry.elev,
      fonte: entry.fonte,
      calcolatoIl: entry.calcolatoIl,
      motivazione: entry.elev >= soglia
        ? `quota ${entry.elev} m s.l.m. (≥ ${soglia} m)`
        : `quota ${entry.elev} m s.l.m. (< ${soglia} m)`,
    };
  };

  // Punti mancanti in cache (coordinate valide, chiave non ancora risolta).
  const mancanti = new Map(); // key → { lat, lon }
  for (const a of ads) {
    const lat = Number(a.lat), lon = Number(a.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const key = quotaKey(lat, lon);
    if (c.punti[key] && Number.isFinite(c.punti[key].elev)) continue;
    if (!mancanti.has(key)) mancanti.set(key, { lat, lon });
  }

  if (mancanti.size) {
    const lista = [...mancanti.values()];
    let fatte = 0;
    for (let i = 0; i < lista.length; i += QUOTA_BATCH) {
      const chunk = lista.slice(i, i + QUOTA_BATCH);
      const res = await throttled(chunk, log);
      if (!res) break; // entrambe le fonti giù: i punti restano senza cache (fail-open)
      for (const [key, v] of res) {
        c.punti[key] = { ...v, calcolatoIl: new Date().toISOString() };
        fatte++;
      }
      saveCache();
    }
    if (fatte) log(`[quota] ${fatte} nuovi punti altimetrici in cache (${mancanti.size} richiesti)`);
  }

  let valutati = 0, sopra = 0, nonValutabili = 0;
  for (const a of ads) {
    const lat = Number(a.lat), lon = Number(a.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      a.quota = { ok: null, motivazione: 'coordinate non disponibili' };
      nonValutabili++;
      continue;
    }
    const entry = c.punti[quotaKey(lat, lon)];
    stamp(a, entry && Number.isFinite(entry.elev) ? entry : null);
    if (a.quota.ok === null) nonValutabili++;
    else { valutati++; if (a.quota.ok) sopra++; }
  }
  log(`[quota] ${valutati}/${ads.length} annunci valutati (${sopra} con quota ≥ ${soglia} m), ${nonValutabili} non valutabili`);
  return { valutati, sopra, nonValutabili };
}
