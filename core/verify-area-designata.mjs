// core/verify-area-designata.mjs — costruisce core/area-cache.json, la fonte
// operativa dell'"area designata" (vedi header di core/area-designata.mjs).
//
// Tre componenti in unione (immobiliare.it/requisiti-immobilare.md §3):
//   poligono:bologna                  estratto dal parametro `vrt` dell'URL della
//                                     ricerca salvata (§4) — LETTO DAL DOCUMENTO
//                                     a ogni run, mai copiato nel codice (D2)
//   comune:pianoro                    confine amministrativo da Nominatim
//   comune:san lazzaro di savena      confine amministrativo da Nominatim
//
// Uso:
//   node core/verify-area-designata.mjs            scarica solo le voci mancanti
//   node core/verify-area-designata.mjs --refresh  riscarica tutto
//
// Rete: al massimo 2 richieste HTTP (i due comuni). Il poligono è un parse locale
// del documento di requisiti, quindi è sempre riestratto anche a cache piena: se
// l'utente ridisegna l'area su immobiliare.it, basta aggiornare §4 e rilanciare.
// Rate-limit GLOBALE Nominatim rispettato: stesso protocollo sotto lock di
// core/nominatim.mjs (≥ MIN_INTERVAL_MS tra due richieste di QUALSIASI processo,
// timestamp riservato dentro il lock) e stesso User-Agent dichiarativo.
// Nessun retry aggressivo: un errore HTTP viene riportato e la chiave non scritta.
// Nessuna cache in core/nominatim-cache.json: quella tiene righe jsonv2, qui la
// persistenza è area-cache.json stessa (voce presente = zero richieste).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOMINATIM_RATE_FILE, MIN_INTERVAL_MS } from './nominatim.mjs';
import { readJson, updateJson, writeJsonAtomic } from './json-store.mjs';
import {
  AREA_CACHE_FILE,
  CHIAVE_POLIGONO,
  PREFISSO_COMUNE,
  geometriaValida,
  geometrieArea,
  inAreaDesignata,
  resetAreaCache,
} from './area-designata.mjs';
import { CENTRI_ABITATI } from './geo.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REQUISITI = path.join(HERE, '..', 'immobiliare.it', 'requisiti-immobilare.md');

const REFRESH = process.argv.includes('--refresh');
const UA = 'PersonalHousingSearch/1.0 (local research script; contact: local user)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

// ---------------------------------------------------------------------------
// Rate-limit globale Nominatim (stessa semantica di acquireToken in nominatim.mjs,
// che non è esportato: reimplementato qui sul medesimo file di stato sotto lock).
// ---------------------------------------------------------------------------
async function acquisisciTokenNominatim() {
  for (;;) {
    let waitMs = 0;
    updateJson(NOMINATIM_RATE_FILE, (s) => {
      const last = Number(s.lastRequestAt) || 0;
      const now = Date.now();
      const elapsed = now - last;
      if (elapsed < MIN_INTERVAL_MS) { waitMs = MIN_INTERVAL_MS - elapsed; return s; }
      s.lastRequestAt = now;      // riservato DENTRO il lock, subito prima del fetch
      waitMs = 0;
      return s;
    }, { default: { lastRequestAt: 0 } });
    if (!waitMs) return;
    await sleep(waitMs);
  }
}

// ---------------------------------------------------------------------------
// 1. Poligono di Bologna dal documento di requisiti (§4, parametro `vrt`)
// ---------------------------------------------------------------------------
// Il `vrt` è una sequenza URL-encoded di coppie "lat,lon" separate da ';'
// (%2C = virgola, %3B = punto e virgola); la prima e l'ultima coppia coincidono
// (anello chiuso). L'ordine del portale è [lat, lon], il GeoJSON vuole [lon, lat]:
// la conversione è qui, ed è l'UNICO punto in cui avviene.
export const RE_VRT = /vrt=([0-9%CDE,.]*%3B?[^)\s&]*)/;

// Estrae l'anello [lon, lat] dal markdown. Ritorna null se l'estrazione fallisce.
export function estraiPoligonoBologna(fileRequisiti = REQUISITI) {
  let md;
  try {
    md = fs.readFileSync(fileRequisiti, 'utf8');
  } catch (e) {
    return { errore: `lettura ${fileRequisiti} fallita: ${e.message}` };
  }
  const m = md.match(RE_VRT);
  if (!m) return { errore: 'parametro `vrt=` non trovato nel documento di requisiti' };

  let decodificato;
  try {
    decodificato = decodeURIComponent(m[1]);
  } catch (e) {
    return { errore: `decodifica URL del parametro vrt fallita: ${e.message}` };
  }

  const coppie = decodificato.split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
    const [la, lo] = s.split(',').map(Number);
    return [la, lo];
  });
  if (coppie.some(([la, lo]) => !Number.isFinite(la) || !Number.isFinite(lo))) {
    return { errore: 'il parametro vrt contiene coordinate non numeriche' };
  }
  if (coppie.length < 4) {
    return { errore: `poligono con ${coppie.length} vertici: ne servono almeno 4 (3 + chiusura)` };
  }

  // [lat, lon] → [lon, lat]; garantisce la chiusura dell'anello se il portale
  // un giorno omettesse di ripetere il primo vertice.
  const ring = coppie.map(([la, lo]) => [lo, la]);
  const [x0, y0] = ring[0];
  const [xN, yN] = ring[ring.length - 1];
  if (x0 !== xN || y0 !== yN) ring.push([x0, y0]);

  // L'id della ricerca salvata viene dal documento (non hardcodato): se l'utente
  // ridisegna l'area o salva un'altra ricerca, la provenienza resta veritiera.
  const idRicerca = md.match(/id=(\d{6,})/)?.[1] || md.match(/id ricerca\s*`?(\d+)`?/i)?.[1] || '';

  return {
    ring,
    fonte: 'immobiliare.it/requisiti-immobilare.md §4 — parametro `vrt` della ricerca salvata'
      + `${idRicerca ? ` (id ricerca ${idRicerca})` : ''}, ${coppie.length} coppie lat,lon`,
  };
}

// ---------------------------------------------------------------------------
// 2/3. Confini comunali da Nominatim (polygon_geojson=1)
// ---------------------------------------------------------------------------
// Forma canonica per il match del comune nel display_name (stessa convenzione di
// core/colli-config.mjs): senza accenti, apostrofi, spazi né maiuscole.
const canon = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/['’]/g, '')
  .replace(/[^a-z0-9]/g, '');

const TIPI_CONFINE = new Set([
  'town', 'city', 'village', 'municipality', 'administrative', 'borough', 'city_district',
]);

// Scarica il confine amministrativo di un comune come geometria GeoJSON.
// `format=geojson` è obbligatorio: con `format=jsonv2` la geometria arriva nel
// campo `geojson` e NON come FeatureCollection (verificato sul campo).
async function scaricaConfine(nome, query) {
  const url = 'https://nominatim.openstreetmap.org/search?format=geojson&limit=3'
    + `&countrycodes=it&polygon_geojson=1&q=${encodeURIComponent(query)}`;
  await acquisisciTokenNominatim();          // nessun await tra token e fetch
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'it' } });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const j = await res.json();
  if (!j || j.type !== 'FeatureCollection' || !Array.isArray(j.features) || !j.features.length) {
    throw new Error('risposta Nominatim senza FeatureCollection');
  }

  const candidato = nome.toLowerCase();
  const conPoligono = j.features.filter((f) => f && (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon'));
  // Il display_name deve contenere il nome del comune: scarta gli omonimi
  // (vie, quartieri, altri comuni) anche quando Nominatim li mette per primi.
  const nelComune = conPoligono.filter((f) => canon(f.properties?.display_name).includes(canon(candidato)));
  const hit = nelComune.find((f) => TIPI_CONFINE.has(f.properties?.addresstype))
    || nelComune[0]
    || conPoligono.find((f) => TIPI_CONFINE.has(f.properties?.addresstype))
    || null;
  if (!hit) throw new Error(`nessun confine comunale plausibile (${j.features.length} risultati scartati)`);

  return {
    geometry: hit.geometry,
    info: {
      displayName: hit.properties?.display_name || '',
      addresstype: hit.properties?.addresstype || '',
      osm: `${hit.properties?.osm_type || ''} ${hit.properties?.osm_id || ''}`.trim(),
    },
  };
}

// ---------------------------------------------------------------------------
// Misure di sintesi (riassunto + distanza per i WARNING)
// ---------------------------------------------------------------------------
function anelliDi(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return Array.isArray(geom.coordinates) ? geom.coordinates : [];
  if (geom.type === 'MultiPolygon') return (geom.coordinates || []).flat();
  return [];
}

function verticiDi(geom) {
  return anelliDi(geom).reduce((n, r) => n + (Array.isArray(r) ? r.length : 0), 0);
}

// bbox [minLon, minLat, maxLon, maxLat] dell'unione delle geometrie.
function bboxUnione(geoms) {
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const g of geoms) {
    for (const ring of anelliDi(g)) {
      for (const p of ring) {
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
        if (p[0] < minLon) minLon = p[0];
        if (p[0] > maxLon) maxLon = p[0];
        if (p[1] < minLat) minLat = p[1];
        if (p[1] > maxLat) maxLat = p[1];
      }
    }
  }
  return Number.isFinite(minLat) ? { minLat, maxLat, minLon, maxLon } : null;
}

// Distanza approssimativa (km) dal bordo più vicino: minimo punto-segmento su
// proiezione locale equirettangolare, sufficiente alle scale in gioco (<10 km).
// Serve solo a rendere leggibile il WARNING sui centri fuori area.
function distanzaDalBordoKm(lat, lon, geoms) {
  const kx = 111.320 * Math.cos((lat * Math.PI) / 180);   // km per grado di lon
  const ky = 110.574;                                      // km per grado di lat
  const px = lon * kx, py = lat * ky;
  let best = Infinity;
  for (const g of geoms) {
    for (const ring of anelliDi(g)) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const ax = ring[j][0] * kx, ay = ring[j][1] * ky;
        const bx = ring[i][0] * kx, by = ring[i][1] * ky;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
        if (d < best) best = d;
      }
    }
  }
  return Number.isFinite(best) ? best : null;
}

// ---------------------------------------------------------------------------
// Flusso principale
// ---------------------------------------------------------------------------
const COMUNI = [
  { key: `${PREFISSO_COMUNE}pianoro`, nome: 'Pianoro', query: 'Pianoro, Bologna, Emilia-Romagna, Italia' },
  { key: `${PREFISSO_COMUNE}san lazzaro di savena`, nome: 'San Lazzaro di Savena', query: 'San Lazzaro di Savena, Bologna, Emilia-Romagna, Italia' },
];

async function main() {
  const cache = readJson(AREA_CACHE_FILE, {});
  let errori = 0;

  // --- Poligono Bologna: sempre riletto dal documento (fonte di verità) ------
  const pol = estraiPoligonoBologna();
  if (pol.errore) {
    errori++;
    log(`✖ ${CHIAVE_POLIGONO}: ERRORE — ${pol.errore}. Chiave NON scritta.`);
  } else {
    const prima = cache[CHIAVE_POLIGONO];
    const invariato = !REFRESH && geometriaValida(prima?.geometry)
      && JSON.stringify(prima.geometry.coordinates) === JSON.stringify([pol.ring]);
    cache[CHIAVE_POLIGONO] = {
      geometry: { type: 'Polygon', coordinates: [pol.ring] },
      fonte: pol.fonte,
      verificatoIl: new Date().toISOString().slice(0, 10),
    };
    log(`✔ ${CHIAVE_POLIGONO}: ${verticiDi(cache[CHIAVE_POLIGONO].geometry)} vertici `
      + `(anello ${invariato ? 'invariato' : REFRESH ? 'riletto (--refresh)' : 'aggiornato'} dal documento di requisiti)`);
  }

  // --- Confini comunali: download solo se mancanti (max 2 richieste HTTP) ----
  for (const c of COMUNI) {
    const esistente = cache[c.key];
    if (!REFRESH && geometriaValida(esistente?.geometry)) {
      log(`= ${c.key}: già in cache (${verticiDi(esistente.geometry)} vertici, verificato il ${esistente.verificatoIl || '?'}), nessuna richiesta HTTP`);
      continue;
    }
    try {
      const { geometry, info } = await scaricaConfine(c.nome, c.query);
      if (!geometriaValida(geometry)) throw new Error(`geometria ${geometry?.type} non valida`);
      const bb = bboxUnione([geometry]);
      cache[c.key] = {
        geometry,
        fonte: `Nominatim polygon_geojson=1: ${info.displayName} [${info.addresstype}, OSM ${info.osm}]`,
        verificatoIl: new Date().toISOString().slice(0, 10),
      };
      log(`✔ ${c.key}: ${geometry.type}, ${verticiDi(geometry)} vertici, `
        + `bbox lat ${bb.minLat.toFixed(4)}..${bb.maxLat.toFixed(4)} lon ${bb.minLon.toFixed(4)}..${bb.maxLon.toFixed(4)}`);
    } catch (e) {
      errori++;
      log(`✖ ${c.key}: ERRORE — ${e.message}. Chiave NON scritta.`);
    }
  }

  writeJsonAtomic(AREA_CACHE_FILE, cache);
  resetAreaCache();     // la validazione finale deve leggere il file appena scritto
  log(`[verify-area] cache scritta: ${AREA_CACHE_FILE}`);

  // --- Riassunto -------------------------------------------------------------
  const geoms = geometrieArea();
  const totaleVertici = geoms.reduce((n, g) => n + verticiDi(g), 0);
  const bb = bboxUnione(geoms);
  log(`[verify-area] geometrie valide: ${geoms.length} (${Object.keys(cache).filter((k) => geometriaValida(cache[k]?.geometry)).join(', ') || 'nessuna'})`);
  log(`[verify-area] vertici totali: ${totaleVertici}`);
  if (bb) {
    log(`[verify-area] bbox unione: lat ${bb.minLat.toFixed(6)} .. ${bb.maxLat.toFixed(6)}  |  lon ${bb.minLon.toFixed(6)} .. ${bb.maxLon.toFixed(6)}`);
  } else {
    log('[verify-area] bbox unione: non calcolabile (nessuna coordinata valida)');
  }

  // --- Validazione obbligatoria: gli 11 centri abitati devono cadere dentro ---
  // Non è fatale (un confine OSM può lasciare fuori un punto di geocoding di
  // pochi metri) ma DEVE essere visibile: significa geometria sbagliata o
  // poligono incompleto.
  const fuori = [];
  for (const c of CENTRI_ABITATI) {
    if (inAreaDesignata(c.lat, c.lon) !== true) fuori.push(c);
  }
  if (!fuori.length) {
    log(`[verify-area] controllo centri abitati (core/geo.mjs): ${CENTRI_ABITATI.length}/${CENTRI_ABITATI.length} DENTRO l'area designata ✔`);
  } else {
    log(`[verify-area] WARNING: ${fuori.length}/${CENTRI_ABITATI.length} centri abitati FUORI dall'area designata:`);
    for (const c of fuori) {
      const km = distanzaDalBordoKm(c.lat, c.lon, geoms);
      log(`           ⚠ ${c.name} (${c.lat}, ${c.lon}) — fuori di ${km === null ? '?' : km.toFixed(2)} km dal bordo più vicino`);
    }
    log('           → geometria scaricata sbagliata o poligono incompleto: ricontrollare §3/§4 dei requisiti e Nominatim.');
  }

  log(`[verify-area] ${errori === 0 ? 'completato senza errori' : `terminato con ${errori} error${errori === 1 ? 'e' : 'i'}`}.`);
  process.exitCode = errori === 0 ? 0 : 1;
}

main().catch((e) => { console.error(`[verify-area] errore fatale: ${e.message}`); process.exit(1); });
