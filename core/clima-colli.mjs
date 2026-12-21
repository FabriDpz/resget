// core/clima-colli.mjs — criterio climatico HARD del fronte Colli.
//
// Regola utente: "a luglio ci devono essere almeno 5 gradi in meno del
// quartiere Savena". Implementata con dati reali ERA5-Land (Open-Meteo
// archive-api, nessuna chiave, archivio storico), NON con stime altimetriche.
//
// Metodo:
//   1) riferimento una tantum: media delle massime/minime giornaliere di luglio
//      2020-2024 sulle coordinate del quartiere Savena (verify-colli.mjs le
//      risolve via Nominatim nella chiave 'rif:savena').
//   2) per ogni annuncio con coordinate: stessa media sulla CELLA di 0,01°
//      (~1 km) che contiene l'immobile. Cache persistente core/clima-cache.json.
//   3) delta = riferimento − cella. HARD se delta ≥ CLIMA_DELTA_MIN (5 °C).
//
// Fail-open (D2): se le coordinate mancano, se Open-Meteo è irraggiungibile o
// la cella non è calcolabile, il criterio NON esclude — resta "non valutabile"
// e l'annuncio può comunque essere Quasi idoneo. Le coordinate ci sono quasi
// sempre (geocoding + fallback capoluogo di enrich-colli.mjs).
//
// Open-Meteo archive accetta un intervallo multi-anno in UNA richiesta:
//   start=2020-07-01 end=2024-07-31 → tutti i giorni, filtro locale su mese 07.

import fs from 'node:fs';
import {
  CLIMA_DELTA_MIN, CLIMA_ANNO_INIZIO, CLIMA_ANNO_FINE, CLIMA_CELLA,
  CLIMA_CACHE_FILE, CLIMA_MESE, CLIMA_RIF,
} from './colli-config.mjs';

const UA = 'PersonalHousingSearch/1.0 (local research script; contact: local user)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);

let _cache = null;
function loadCache() {
  if (_cache) return _cache;
  try { _cache = JSON.parse(fs.readFileSync(CLIMA_CACHE_FILE, 'utf8')); } catch { _cache = { celle: {}, riferimento: null }; }
  if (!_cache.celle) _cache.celle = {};
  return _cache;
}
function saveCache() {
  fs.writeFileSync(CLIMA_CACHE_FILE, JSON.stringify(_cache, null, 1));
}
const cellKey = (lat, lon) => {
  const la = Math.round(lat / CLIMA_CELLA) * CLIMA_CELLA;
  const lo = Math.round(lon / CLIMA_CELLA) * CLIMA_CELLA;
  return `${la.toFixed(3)},${lo.toFixed(3)}`;
};

// Una richiesta Open-Meteo per l'intervallo multi-anno → medie di luglio.
async function luglioMedie(lat, lon, log) {
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`
    + `&start_date=${CLIMA_ANNO_INIZIO}-07-01&end_date=${CLIMA_ANNO_FINE}-07-31`
    + `&daily=temperature_2m_max,temperature_2m_min&timezone=Europe%2FRome&models=era5_land`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
      if (r.status === 429 || r.status >= 500) { await sleep(attempt * 8000); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const days = j.daily?.time || [];
      const maxs = [], mins = [];
      for (let i = 0; i < days.length; i++) {
        if (days[i].slice(5, 7) !== CLIMA_MESE) continue;
        if (j.daily.temperature_2m_max?.[i] != null) maxs.push(j.daily.temperature_2m_max[i]);
        if (j.daily.temperature_2m_min?.[i] != null) mins.push(j.daily.temperature_2m_min[i]);
      }
      return { mediaMax: avg(maxs), mediaMin: avg(mins), elev: j.elevation ?? null, n: maxs.length };
    } catch (e) {
      if (attempt === 3) { log(`[clima] Open-Meteo errore (${e.message})`); return null; }
      await sleep(attempt * 8000);
    }
  }
  return null;
}

// Media di luglio del riferimento (quartiere Savena), cachata. Ritorna
// { mediaMax, mediaMin } o null se le coordinate del riferimento non sono note.
export async function riferimentoClima(log = () => {}) {
  const c = loadCache();
  if (c.riferimento && Number.isFinite(c.riferimento.mediaMax)) return c.riferimento;
  // coordinate del riferimento: da colli-cache.json (verificate via Nominatim)
  let rif = null;
  try {
    const cc = JSON.parse(fs.readFileSync(new URL('./colli-cache.json', import.meta.url), 'utf8'));
    rif = cc[CLIMA_RIF.key];
  } catch { /* non ancora verificato */ }
  if (!rif || !Number.isFinite(rif.lat)) {
    log(`[clima] riferimento ${CLIMA_RIF.name} non verificato: esegui node core/verify-colli.mjs`);
    return null;
  }
  const m = await luglioMedie(rif.lat, rif.lon, log);
  if (!m || !Number.isFinite(m.mediaMax)) return null;
  c.riferimento = { ...m, lat: rif.lat, lon: rif.lon, name: CLIMA_RIF.name, calcolatoIl: new Date().toISOString() };
  saveCache();
  log(`[clima] riferimento ${CLIMA_RIF.name}: luglio mediaMax ${m.mediaMax.toFixed(1)} °C (elev ${m.elev}m)`);
  return c.riferimento;
}

// Valuta il criterio climatico per un annuncio. Ritorna:
//   { ok: bool|null, deltaMax, deltaMin, mediaMax, mediaMin, elev, motivazione }
// ok = null → non valutabile (fail-open, non esclude).
export async function climaAd(ad, { log = () => {}, force = false, deltaMin = CLIMA_DELTA_MIN } = {}) {
  const soglia = Number.isFinite(Number(deltaMin)) ? Number(deltaMin) : CLIMA_DELTA_MIN;
  // Un timbro climato già presente è riusabile solo se ha lo stesso deltaMax:
  // altrimenti il verdetto va ricalcolato (lo spareggio cache rimane sul delta
  // numerico, non su booleani dipendenti da una soglia diversa).
  if (!force && ad.clima && ad.clima.calcolatoIl && ad.clima.deltaMax != null) {
    const d = Number(ad.clima.deltaMax);
    if (Number.isFinite(d)) {
      const ok = d >= soglia;
      return {
        ...ad.clima,
        ok,
        motivazione: ok
          ? `luglio ${Number(ad.clima.mediaMax).toFixed(1)} °C, ${d.toFixed(1)} °C sotto Savena (≥${soglia})`
          : `luglio ${Number(ad.clima.mediaMax).toFixed(1)} °C, solo ${d.toFixed(1)} °C sotto Savena (<${soglia})`,
      };
    }
  }
  const lat = Number(ad.lat), lon = Number(ad.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { ok: null, motivazione: 'coordinate non disponibili' };
  }
  const rif = await riferimentoClima(log);
  if (!rif) return { ok: null, motivazione: 'riferimento climatico non calcolabile' };

  const c = loadCache();
  const key = cellKey(lat, lon);
  let cella = c.celle[key];
  if (!cella || !Number.isFinite(cella.mediaMax)) {
    const m = await luglioMedie(lat, lon, log);
    if (!m || !Number.isFinite(m.mediaMax)) {
      return { ok: null, motivazione: 'cella climatica non calcolabile (Open-Meteo)' };
    }
    cella = { ...m, calcolatoIl: new Date().toISOString() };
    c.celle[key] = cella;
    saveCache();
    await sleep(1200); // ritmo 1 req/s sull'API pubblica
  }
  const deltaMax = +(rif.mediaMax - cella.mediaMax).toFixed(2);
  const deltaEstivo = Number.isFinite(rif.mediaMin) && Number.isFinite(cella.mediaMin) ? +(rif.mediaMin - cella.mediaMin).toFixed(2) : null;
  const ok = deltaMax >= soglia;
  return {
    ok, deltaMax, deltaMin: deltaEstivo,
    mediaMax: cella.mediaMax, mediaMin: cella.mediaMin, elev: cella.elev,
    motivazione: ok
      ? `luglio ${cella.mediaMax.toFixed(1)} °C, ${deltaMax.toFixed(1)} °C sotto Savena (≥${soglia})`
      : `luglio ${cella.mediaMax.toFixed(1)} °C, solo ${deltaMax.toFixed(1)} °C sotto Savena (<${soglia})`,
  };
}

// Timbra ad.clima su tutti gli annunci del fronte (chiamata dal runner dopo il
// geocoding, prima della profilatura: applyColli legge ad.clima in modo
// sincrono). Ritorna il conteggio { valutati, sotto, nonValutabili }.
export async function applyClimaAds(ads, { log = () => {}, deltaMin = CLIMA_DELTA_MIN } = {}) {
  const soglia = Number.isFinite(Number(deltaMin)) ? Number(deltaMin) : CLIMA_DELTA_MIN;
  const conCoords = ads.filter((a) => Number.isFinite(Number(a.lat)) && Number.isFinite(Number(a.lon)));
  if (!conCoords.length) return { valutati: 0, sotto: 0, nonValutabili: ads.length };
  const rif = await riferimentoClima(log);
  if (!rif) {
    for (const a of ads) a.clima = { ok: null, motivazione: 'riferimento climatico non calcolabile' };
    log('[clima] riferimento assente: criterio non valutabile per tutti gli annunci (fail-open)');
    return { valutati: 0, sotto: 0, nonValutabili: ads.length };
  }
  let valutati = 0, sotto = 0, nonValutabili = 0;
  const celleViste = new Set();
  for (const a of ads) {
    a.clima = await climaAd(a, { log, deltaMin: soglia });
    if (a.clima.ok === null) nonValutabili++;
    else { valutati++; if (a.clima.ok) sotto++; }
    if (Number.isFinite(Number(a.lat))) celleViste.add(cellKey(Number(a.lat), Number(a.lon)));
  }
  log(`[clima] ${valutati}/${ads.length} annunci valutati (${sotto} con ≥${soglia} °C in meno di Savena a luglio), ${nonValutabili} non valutabili, ${celleViste.size} celle`);
  return { valutati, sotto, nonValutabili };
}

// Media di luglio del riferimento, per report/verifiche (senza side effect).
export { cellKey };

