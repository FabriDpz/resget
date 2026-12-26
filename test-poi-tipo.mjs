// ---------------------------------------------------------------------------
// Collaudo distanza stazione treni / fermata bus (core/poi.mjs, core/poi-config.mjs):
// flag treno/bus da tag Overpass, fallback euristico per cache vecchie,
// campi treno/bus in computePoi.
//
//   node test-poi-tipo.mjs
// ---------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { computePoi, normalizePois } from './core/poi.mjs';

// 1° lat ≈ 111195 m; a lat 44.5 1° lon ≈ 111195 * cos(44.5°) ≈ 79280 m.
const BASE = { lat: 44.5, lon: 11.3 };
const aLat = (m) => BASE.lat + m / 111195;
const aLon = (m) => BASE.lon + m / (111195 * Math.cos((BASE.lat * Math.PI) / 180));

const entro = (val, atteso, toll = 0.05) =>
  assert.ok(Math.abs(val - atteso) <= atteso * toll, `${val} non è ≈ ${atteso}`);

await test('computePoi: distanza stazione treni (~300 m) e fermata bus (~150 m)', () => {
  const pois = [
    { id: 'node/1', lat: aLat(300), lon: BASE.lon, cats: ['trasporti'], name: 'Stazione X', treno: true, bus: false },
    { id: 'node/2', lat: BASE.lat, lon: aLon(150), cats: ['trasporti'], name: 'Fermata Y', treno: false, bus: true },
  ];
  const res = computePoi({ lat: BASE.lat, lon: BASE.lon }, pois);
  assert.ok(res);
  entro(res.treno.distanzaM, 300);
  assert.equal(res.treno.nome, 'Stazione X');
  entro(res.bus.distanzaM, 150);
  assert.equal(res.bus.nome, 'Fermata Y');
  assert.equal(Number.isInteger(res.treno.distanzaM), true);
  assert.equal(Number.isInteger(res.bus.distanzaM), true);
});

await test('fallback euristico cache: POI senza flag derivati dal nome', () => {
  const pois = [
    // Cache vecchia: mancano treno/bus
    { id: 'node/1', lat: BASE.lat, lon: BASE.lon, cats: ['trasporti'], name: 'Pianoro Stazione' },
    { id: 'node/2', lat: aLat(200), lon: BASE.lon, cats: ['trasporti'], name: 'Fermata bus Via X' },
    { id: 'node/3', lat: aLat(400), lon: BASE.lon, cats: ['spesa'], name: 'Supermercato' },
  ];
  const res = computePoi({ lat: BASE.lat, lon: BASE.lon }, pois);
  assert.ok(res);
  // "Pianoro Stazione": match treno; nomi "stazione" attivano anche il bus.
  assert.ok(res.treno && res.treno.distanzaM === 0);
  assert.ok(res.bus && res.bus.distanzaM === 0);
  // POI con nome "Fermata bus Via X" sarebbe a 200 m, ma vince quello a 0 m.
  // Su un punto lontano dal primo vince il fallback esplicito per bus.
  const res2 = computePoi({ lat: aLat(200), lon: BASE.lon }, [pois[1]]);
  entro(res2.bus.distanzaM, 0);
  assert.equal(res2.treno, null, 'nome "Fermata bus" non è treno');
  // Flag espliciti presenti → il nome non attiva il fallback.
  const res3 = computePoi({ lat: BASE.lat, lon: BASE.lon }, [
    { id: 'node/9', lat: BASE.lat, lon: BASE.lon, cats: ['trasporti'], name: 'Pianoro Stazione', treno: false, bus: false },
  ]);
  assert.equal(res3.treno, null);
  assert.equal(res3.bus, null);
});

await test('nessun POI treno → treno === null (e coordinate mancanti → null)', () => {
  const pois = [
    { id: 'node/1', lat: BASE.lat, lon: BASE.lon, cats: ['spesa'], name: 'Supermercato', treno: false, bus: false },
  ];
  const res = computePoi({ lat: BASE.lat, lon: BASE.lon }, pois);
  assert.ok(res);
  assert.equal(res.treno, null);
  assert.equal(res.bus, null);
  assert.equal(computePoi({ lat: null, lon: null }, pois), null);
});

await test('normalizePois: flag treno/bus dai tag Overpass', () => {
  const elements = [
    { type: 'node', id: 1, lat: 44.5, lon: 11.3, tags: { railway: 'station', station: 'train', name: 'X' } },
    { type: 'node', id: 2, lat: 44.51, lon: 11.31, tags: { highway: 'bus_stop', name: 'Fermata' } },
    { type: 'node', id: 3, lat: 44.52, lon: 11.32, tags: { railway: 'tram_stop' } },
    { type: 'node', id: 4, lat: 44.53, lon: 11.33, tags: { public_transport: 'station', bus: 'yes', name: 'Nodo' } },
  ];
  const pois = normalizePois(elements);
  const stazione = pois.find((p) => p.id === 'node/1');
  assert.equal(stazione.treno, true);
  assert.equal(stazione.bus, false);
  const fermata = pois.find((p) => p.id === 'node/2');
  assert.equal(fermata.treno, false);
  assert.equal(fermata.bus, true);
  const tram = pois.find((p) => p.id === 'node/3');
  assert.equal(tram.treno, false);
  assert.equal(tram.bus, false);
  const nodo = pois.find((p) => p.id === 'node/4');
  assert.equal(nodo.treno, false);
  assert.equal(nodo.bus, true);
  // Shape normalizzato: sempre boolean
  for (const p of pois) {
    assert.equal(typeof p.treno, 'boolean');
    assert.equal(typeof p.bus, 'boolean');
  }
});
