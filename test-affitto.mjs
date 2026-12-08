// Test dell'analisi "opportunità acquisto da affitti" (core/affitto.mjs).
// Uso: node test-affitto.mjs

import assert from 'node:assert';
import { buildCanoneMedians, analyzeAffittoOpportunity, analyzeAffittiOpportunities } from './core/affitto.mjs';
import { detectAffitto } from './core/filters.mjs';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`✅ ${name}`); };

const NOW = new Date('2026-12-08T12:00:00');

// Affitto base plausibile: 70 m², canone 800 €/mese, testo neutro.
const affittoBase = {
  id: 'a1', portale: 'test', titolo: 'Trilocale in affitto', tipologia: 'Appartamento',
  comune: 'Bologna', zona: 'Bologna / Santa Viola',
  prezzo: 800, superficieMq: 70, stato: 'Buono / Abitabile',
  descrizione: 'Si affitta trilocale luminoso, canone mensile 800 euro. contratto 4+4.',
};

// Comparabili sintetici di zona: canone 12 €/m² (840 € su 70 m²).
const compsZona = (count, prezzo = 840, zona = 'Bologna / Santa Viola') =>
  Array.from({ length: count }, (_, i) => ({
    ...affittoBase, id: `c${i}`, zona, prezzo,
  }));

const mediansZona12 = (extra = []) => buildCanoneMedians([...compsZona(4), ...extra]);

ok('(a) "da ristrutturare" nel testo → segnale keyword e score > 0', () => {
  const ad = { ...affittoBase, descrizione: 'Si affitta appartamento da ristrutturare, canone mensile 800 euro.' };
  const r = analyzeAffittoOpportunity(ad, { medians: mediansZona12(), now: NOW });
  assert.ok(r, 'attesa opportunità');
  assert.ok(r.score > 0);
  const kw = r.segnali.find((s) => s.tipo === 'keyword');
  assert.ok(kw, 'atteso segnale keyword');
  assert.match(kw.evidenza, /da ristrutturare/i);
});

ok('(b) canone 8 €/m² vs mediana zona 12 €/m² con ≥4 comparabili → sconto ~33%', () => {
  const ad = { ...affittoBase, prezzo: 560, superficieMq: 70, descrizione: 'Si affitta trilocale, canone mensile 560 euro.' };
  // Il soggetto entra nelle mediane del pool reale: qui testiamo la funzione
  // pura con mediane di soli comparabili (12 €/m², 4 comparabili).
  const r = analyzeAffittoOpportunity(ad, { medians: mediansZona12(), now: NOW });
  assert.ok(r);
  assert.equal(r.canoneMq, 8);
  assert.equal(r.medianaZonaMq, 12);
  assert.equal(r.fonteMediana, 'zona');
  assert.ok(Math.abs(r.scontoCanone - 0.333) < 0.01, `sconto atteso ~33%, ottenuto ${r.scontoCanone}`);
  const can = r.segnali.find((s) => s.tipo === 'canone');
  assert.ok(can, 'atteso segnale canone');
  assert.ok(can.punti > 0);
  assert.match(can.evidenza, /33%/);
  assert.match(can.evidenza, /4 comparabili/);
});

ok('(c) zona sotto soglia → fallback comunale segnalato', () => {
  // Solo 2 comparabili di zona (<4) ma 8 nel comune → mediana comunale.
  const comps = [...compsZona(2), ...compsZona(6, 840, 'Bologna / Bolognina')];
  const medians = buildCanoneMedians(comps);
  const ad = { ...affittoBase, prezzo: 560 };
  const r = analyzeAffittoOpportunity(ad, { medians, now: NOW });
  assert.ok(r);
  assert.equal(r.fonteMediana, 'comune');
  assert.equal(r.medianaZonaMq, 12);
  const can = r.segnali.find((s) => s.tipo === 'canone');
  assert.ok(can, 'atteso segnale canone con fallback');
  assert.match(can.evidenza, /comunale/i);
});

ok('(d) vision confidence 0.5 → 0 punti; 0.8 datato true → punti', () => {
  const ad = { ...affittoBase, descrizione: 'Si affitta appartamento da ristrutturare, canone mensile 800 euro.' };
  const medians = mediansZona12();
  const rLow = analyzeAffittoOpportunity(ad, {
    medians, now: NOW, vision: { datato: true, confidence: 0.5, evidenza: 'finiture anni 70' },
  });
  const vLow = rLow.segnali.find((s) => s.tipo === 'vision');
  assert.ok(vLow, 'la foto bassa confidenza resta tracciata');
  assert.equal(vLow.punti, 0);
  assert.match(vLow.evidenza, /da verificare/i);
  const rHigh = analyzeAffittoOpportunity(ad, {
    medians, now: NOW, vision: { datato: true, confidence: 0.8, evidenza: 'finiture anni 70' },
  });
  const vHigh = rHigh.segnali.find((s) => s.tipo === 'vision');
  assert.ok(vHigh && vHigh.punti > 0, 'attesi punti vision');
  assert.equal(vHigh.punti, 20); // round(25 * 0.8)
  assert.ok(rHigh.score > rLow.score);
  // datato false / null: nessun segnale vision.
  const rNo = analyzeAffittoOpportunity(ad, { medians, now: NOW, vision: { datato: false, confidence: 0.9, evidenza: '' } });
  assert.ok(!rNo.segnali.some((s) => s.tipo === 'vision'));
});

ok('(e) annuncio di vendita → mai opportunità', () => {
  const vendita = {
    ...affittoBase, prezzo: 180000,
    titolo: 'Trilocale in vendita',
    descrizione: 'Proponiamo in vendita trilocale da ristrutturare, libero subito. Ottima occasione.',
  };
  assert.equal(detectAffitto(vendita), '');
  const ads = [vendita, ...compsZona(4)];
  const res = analyzeAffittiOpportunities(ads, { now: NOW });
  assert.equal(res.analizzati, 4); // solo i comparabili affitto
  assert.equal(vendita.opportunitaAffitto, undefined);
});

ok('(f) nessun segnale → null (e campo cancellato)', () => {
  const ad = {
    ...affittoBase,
    descrizione: 'Si affitta trilocale ristrutturato e arredato, canone mensile 800 euro.',
    pubblicatoIl: '2026-12-01',
    opportunitaAffitto: { score: 99 }, // residuo da run precedente: va rimosso
  };
  const r = analyzeAffittoOpportunity(ad, { medians: mediansZona12(), now: NOW });
  assert.equal(r, null);
  const res = analyzeAffittiOpportunities([ad, ...compsZona(4)], { now: NOW });
  assert.equal(ad.opportunitaAffitto, undefined);
  assert.equal(res.opportunita >= 0, true);
});

ok('(g) giorniOsservati 150 + 2 ribassi → 12 + 8 = 20 punti stale', () => {
  const ad = { ...affittoBase };
  const r = analyzeAffittoOpportunity(ad, {
    medians: mediansZona12(), now: NOW,
    osservazioni: { giorniOsservati: 150, ribassiOsservati: 2 },
  });
  assert.ok(r);
  const stale = r.segnali.find((s) => s.tipo === 'stale');
  assert.ok(stale, 'atteso segnale stale');
  assert.equal(stale.punti, 20);
  assert.equal(r.score, 20);
  assert.match(stale.evidenza, /150 giorni/);
  assert.match(stale.evidenza, /2 ribassi/);
  // 3 ribassi → capped a 8 (max stale ribassi).
  const r3 = analyzeAffittoOpportunity(ad, {
    medians: mediansZona12(), now: NOW,
    osservazioni: { giorniOsservati: 10, ribassiOsservati: 3 },
  });
  assert.equal(r3.segnali.find((s) => s.tipo === 'stale').punti, 8);
});

ok('(h) "attualmente affittato a reddito" → vendita, nessun trigger', () => {
  const reddito = {
    ...affittoBase, prezzo: 150000,
    titolo: 'Bilocale a reddito',
    descrizione: 'Vendesi bilocale attualmente affittato a reddito, canone mensile di 630 euro, contratto in essere.',
  };
  assert.equal(detectAffitto(reddito), '');
  const res = analyzeAffittiOpportunities([reddito], { now: NOW });
  assert.equal(res.analizzati, 0);
  assert.equal(res.opportunita, 0);
  assert.equal(reddito.opportunitaAffitto, undefined);
});

ok('canone implausibile → segnale canone salta, keyword resta', () => {
  const ad = { ...affittoBase, prezzo: 90, descrizione: 'Si affitta stanza da ristrutturare, canone mensile 90 euro.' };
  // prezzo < 3000 + "si affitta" → è affitto; 90 € è implausibile come canone.
  assert.notEqual(detectAffitto(ad), '');
  const r = analyzeAffittoOpportunity(ad, { medians: mediansZona12(), now: NOW });
  assert.ok(r);
  assert.equal(r.canoneMq, null);
  assert.equal(r.scontoCanone, null);
  assert.ok(!r.segnali.some((s) => s.tipo === 'canone'));
  assert.ok(r.segnali.some((s) => s.tipo === 'keyword'));
});

ok('mq mancanti → segnale canone salta, altri segnali restano', () => {
  const ad = { ...affittoBase, superficieMq: null, descrizione: 'Si affitta appartamento datato, libero subito, canone mensile 800 euro.' };
  const r = analyzeAffittoOpportunity(ad, { medians: mediansZona12(), now: NOW });
  assert.ok(r);
  assert.equal(r.canoneMq, null);
  assert.ok(!r.segnali.some((s) => s.tipo === 'canone'));
  assert.ok(r.segnali.some((s) => s.tipo === 'keyword'));
  assert.ok(r.segnali.some((s) => s.tipo === 'motivato'));
});

ok('median pool: scarta stanze ≤15 m² e canoni ≤100 €', () => {
  const m = buildCanoneMedians([
    ...compsZona(4),
    { ...affittoBase, id: 'stanza', superficieMq: 12, prezzo: 400 },
    { ...affittoBase, id: 'spurio', superficieMq: 60, prezzo: 50 },
  ]);
  assert.equal(m.conteggi.usati, 4);
  assert.equal(m.conteggi.scartati, 2);
  assert.equal(m.zone['bologna / santa viola'].n, 4);
  assert.equal(m.zone['bologna / santa viola'].mediana, 12);
  assert.equal(m.comune['bologna'].n, 4);
});

ok('integration: mix alto/medio/basso con visionRegistry e osservazioni', () => {
  const target = {
    ...affittoBase, id: 'op1', prezzo: 560,
    descrizione: 'Si affitta appartamento da ristrutturare, datato, libero subito per trasferimento, canone mensile 560 euro.',
  };
  const neutro = { ...affittoBase, id: 'n1', descrizione: 'Si affitta trilocale ristrutturato, canone mensile 840 euro.' };
  const ads = [target, neutro, ...compsZona(4)];
  const res = analyzeAffittiOpportunities(ads, {
    now: NOW,
    osservazioni: { 'test:op1': { giorniOsservati: 150, ribassiOsservati: 2 } },
    visionRegistry: { 'test:op1': { datato: true, confidence: 0.8, evidenza: 'finiture originali' } },
  });
  assert.equal(res.analizzati, 6);
  assert.ok(res.opportunita >= 1);
  assert.equal(res.alto, 1);
  const op = target.opportunitaAffitto;
  assert.ok(op);
  // keyword 20 (datato + da ristrutturare) + canone 27 (33,3% → 89% del max)
  // + stale 20 + vision 20 + motivato 10 (libero subito + trasferimento, capped) = 97.
  assert.equal(op.score, 97);
  assert.equal(op.livello, 'alto');
  assert.equal(neutro.opportunitaAffitto, undefined);
});

ok('statoVision datato (registro esteso) → segnale keyword dalle foto, non si somma al testo', () => {
  const ad = {
    ...affittoBase,
    descrizione: 'Si affitta appartamento datato, canone mensile 800 euro.',
    statoVision: { stato: 'datato', confidence: 0.85, evidenza: "arredi anni '70" },
  };
  const r = analyzeAffittoOpportunity(ad, { medians: mediansZona12(), now: NOW });
  assert.ok(r);
  const kws = r.segnali.filter((s) => s.tipo === 'keyword');
  assert.equal(kws.length, 1, 'un solo segnale keyword: foto e testo non si sommano');
  assert.match(kws[0].evidenza, /Foto: datato/);
  assert.equal(kws[0].punti, 21); // round(25 × 0.85) > 10 del testo
  // Foto inaffidabili (gate rendering) → nessun segnale dalle foto.
  const sospetto = { ...ad, visionSospetto: true, descrizione: 'Si affitta trilocale, canone mensile 800 euro.' };
  const r2 = analyzeAffittoOpportunity(sospetto, { medians: mediansZona12(), now: NOW });
  assert.equal(r2, null);
});

console.log(`\n${n} test passati.`);