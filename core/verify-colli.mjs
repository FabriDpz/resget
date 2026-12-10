// core/verify-colli.mjs — verifica via Nominatim le coordinate dei centri
// abitati e delle stazioni ferroviarie del fronte Colli (decisione D2: le
// coordinate NON si scrivono mai a mano).
//
// Popola core/colli-cache.json con chiavi:
//   centro:<Nome Comune>    capoluogo/centro abitato del comune
//   stazione:<Nome>         stazione/fermata ferroviaria rilevante
//
// Uso:
//   node core/verify-colli.mjs            verifica solo le voci mancanti
//   node core/verify-colli.mjs --refresh  riverifica tutto
//
// Ritmo: 1 richiesta/s (rate-limit globale condiviso in core/nominatim-rate.json).
// Fail-open sulle voci non trovate: scrive { lat: null, fonte: '…' } così il
// run successivo non ritenta all'infinito, e nearestCenterColli le ignora.

import fs from 'node:fs';
import {
  COMUNI_COLLI,
  COLLI_CACHE_FILE,
  nearestCenterColli,
  MAX_GEOCODE_COLLI_KM,
  CLIMA_RIF,
} from './colli-config.mjs';
import { nominatimSearch } from './nominatim.mjs';

const REFRESH = process.argv.includes('--refresh');

// Tipi OSM accettati come "centro abitato" (stesso set di verify-frazioni.mjs,
// con town/city perché qui i riferimenti sono i capoluoghi comunali).
const PLACE_TYPES = new Set([
  'town', 'city', 'village', 'hamlet', 'suburb', 'quarter',
  'neighbourhood', 'locality', 'city_district', 'borough',
]);
const STATION_TYPES = new Set(['station', 'halt', 'tram_stop', 'stop']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

function loadCache() {
  try { return JSON.parse(fs.readFileSync(COLLI_CACHE_FILE, 'utf8')); } catch { return {}; }
}
function saveCache(c) {
  fs.writeFileSync(COLLI_CACHE_FILE, JSON.stringify(c, null, 2));
}

// Plausibilità: il risultato deve cadere entro MAX_GEOCODE_COLLI_KM dai centri
// già verificati. Le prime voci (cache vuota) sono accettate senza controllo:
// i capoluoghi comunali sono cercati col vincolo provincia, che basta.
function plausibile(lat, lon, provincia) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const near = nearestCenterColli(lat, lon);
  if (!near) return true;
  return near.km <= MAX_GEOCODE_COLLI_KM;
}

const PROVINCIA_EXT = { BO: 'Bologna', MO: 'Modena' };

async function cercaCentro(comune) {
  const prov = PROVINCIA_EXT[comune.provincia] || '';
  const query = `${comune.name}, ${prov}, Emilia-Romagna, Italia`;
  const rows = await nominatimSearch(query, {});
  // Preferenza: il place del capoluogo nel display_name con il comune.
  const reComune = new RegExp(`\\b${comune.name.replace(/['’]/g, "['’]")}\\b`, 'i');
  const hit = rows.find((r) => PLACE_TYPES.has(r.addresstype) && reComune.test(r.display_name))
    || rows.find((r) => PLACE_TYPES.has(r.addresstype))
    || rows[0];
  return hit || null;
}

async function cercaStazione(nome, comuneRef) {
  const query = `${nome}, Emilia-Romagna, Italia`;
  const rows = await nominatimSearch(query, {});
  const hit = rows.find((r) => STATION_TYPES.has(r.addresstype) || r.category === 'railway')
    || rows.find((r) => /stazione|fermata/i.test(r.display_name))
    || null;
  return hit;
}

// Stazioni ferroviarie rilevanti per il fronte (linee che attraversano i comuni
// richiesti). Sono i riferimenti del bonus soft "raggiungibile con ferrovia".
const STAZIONI = [
  'Stazione di Sasso Marconi',
  'Stazione di Marzabotto',
  'Stazione di Vergato',
  'Stazione di Pianoro',
  'Stazione di San Benedetto Val di Sambro',
  'Stazione di Monzuno',
  'Stazione di Vignola',
  'Stazione di Castelnuovo Rangone',
  'Stazione di Spilamberto',
  'Stazione di Pavullo nel Frignano',
];

// Riferimento climatico (criterio hard: luglio ≥ 5 °C sotto Savena).
// Nominatim per "Savena, Bologna" restituisce ANCHE il comune "San Lazzaro di
// Savena" (town): va escluso esplicitamente, accettando solo il quartiere
// urbano di Bologna (suburb "Savena, Monte Donato").
async function cercaRiferimentoClima(rif) {
  const rows = await nominatimSearch(rif.query, {});
  const hit = rows.find((r) => r.addresstype === rif.addresstype
    && /bologna/i.test(r.display_name)
    && !/san lazzaro/i.test(r.display_name)) || null;
  return hit;
}

async function main() {
  const cache = loadCache();
  let ok = 0, ko = 0, saltate = 0;

  const jobs = [];
  for (const c of COMUNI_COLLI) jobs.push({ key: `centro:${c.name}`, kind: 'centro', comune: c });
  for (const s of STAZIONI) jobs.push({ key: `stazione:${s.replace(/^Stazione di /, '')}`, kind: 'stazione', nome: s });
  jobs.push({ key: CLIMA_RIF.key, kind: 'rifClima', rif: CLIMA_RIF });

  for (const j of jobs) {
    if (!REFRESH && cache[j.key] && Number.isFinite(cache[j.key].lat)) { saltate++; continue; }
    try {
      const hit = j.kind === 'centro' ? await cercaCentro(j.comune)
        : j.kind === 'rifClima' ? await cercaRiferimentoClima(j.rif)
          : await cercaStazione(j.nome);
      if (hit && plausibile(parseFloat(hit.lat), parseFloat(hit.lon))) {
        cache[j.key] = {
          lat: parseFloat(hit.lat),
          lon: parseFloat(hit.lon),
          fonte: `Nominatim: ${hit.display_name.split(',').slice(0, 4).join(',')} (${hit.addresstype})`,
          verificatoIl: new Date().toISOString().slice(0, 10),
        };
        ok++;
        log(`✔ ${j.key} → ${cache[j.key].lat.toFixed(4)}, ${cache[j.key].lon.toFixed(4)}`);
      } else {
        cache[j.key] = { lat: null, lon: null, fonte: 'Nominatim: nessun place plausibile', verificatoIl: new Date().toISOString().slice(0, 10) };
        ko++;
        log(`✖ ${j.key}: nessun risultato accettabile`);
      }
    } catch (e) {
      ko++;
      log(`✖ ${j.key}: errore ${e.message}`);
    }
    saveCache(cache);   // salva a ogni voce: mai perso il lavoro parziale
    await sleep(1100);
  }

  log(`[verify-colli] ${ok} verificate, ${ko} non trovate, ${saltate} già in cache.`);
  log(`[verify-colli] cache: ${COLLI_CACHE_FILE}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
