// Test V3-ZONE: formule del JSON (esempio Idice), segmentazione camere,
// zone/confini, comparabili omogenei, DA VERIFICARE, Top per segmento.
import { strict as assert } from 'node:assert';
import { VZONE_PARAMS, VZONE_ZONE, resolveZona } from './core/flip-zone-config.mjs';
import { calcoloVZone, segmentaAd, analyzeVZone, comparabiliPer, topVZone } from './core/flip-zone.mjs';
import { attachVZone } from './core/flip-zone-hook.mjs';

let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log(`✅ ${name}`); };

const ad = (o) => ({
  id: String(Math.random()).slice(2, 10), portale: 'test', url: 'https://example.test/x',
  titolo: 'Appartamento', comune: 'Bologna', zona: 'Bolognina', indirizzo: 'via Test 1',
  prezzo: 100000, superficieMq: 60, locali: 3, camere: 2, stato: 'Da ristrutturare',
  piano: '2', pianoSolo: '2', ascensore: 'no', cantina: 'sì', descrizione: 'appartamento luminoso da ristrutturare in zona servita',
  ...o,
});

// --- Formule: esempio del JSON (Idice, 60 m², comparabile 178000) ---
ok('formule JSON: esempio Idice (exit 169100, tetti 68141.74 / 92586.19)', () => {
  const med = 178000 / 60; // €/m² del comparabile, stesso segmento SMA
  const c = calcoloVZone({ baseMq: med / 1.06, fattoreTaglia: 1.06, mq: 60 });
  assert.equal(c.exit, 169100);
  assert.equal(c.completi.tetto, 68141.74);
  assert.equal(c.parziali.tetto, 92586.19);
});

ok('formule JSON: mq dinamici (95 m² BIG su base 3476 Bolognina)', () => {
  const c = calcoloVZone({ baseMq: 3476, fattoreTaglia: 1.0, mq: 95 });
  const exitAtteso = Math.round(3476 * 95 * 0.95);
  assert.equal(c.exit, exitAtteso);
  const lavori = 95 * 950 * 1.1;
  const tetto = (exitAtteso / 1.12 - 0.0366 * exitAtteso - 8500 - Math.round(lavori)) / 1.08;
  assert.ok(Math.abs(c.completi.tetto - tetto) < 1);
});

ok('rogiti documentati: nessuno sconto uscita doppio', () => {
  const c = calcoloVZone({ baseMq: 3000, fattoreTaglia: 1.06, mq: 60, scenarioUscita: 'rogito' });
  assert.equal(c.exit, Math.round(3000 * 1.06 * 60)); // niente ×0.95
});

// --- Segmentazione camere (prompt 10/12) ---
ok('segmento: planimetria vince, concorde col portale', () => {
  const s = segmentaAd(ad({ camere: 1, camerePlanimetria: 1 }));
  assert.equal(s.segmento, 'SMA'); assert.equal(s.fonte, 'planimetria'); assert.equal(s.provvisorio, false);
});
ok('segmento: discordanti planimetria/portale → DA VERIFICARE', () => {
  const s = segmentaAd(ad({ camere: 2, camerePlanimetria: 1 }));
  assert.equal(s.daVerificare, true); assert.equal(s.segmento, null);
});
ok('segmento: AI da solo → provvisorio', () => {
  const s = segmentaAd(ad({ camere: null, camereAI: 1, camereAIConfidenza: 0.9 }));
  assert.equal(s.segmento, 'SMA'); assert.equal(s.provvisorio, true);
});
ok('segmento: AI contraddice documentato → vince documentato + segnalazione', () => {
  const s = segmentaAd(ad({ camere: 2, camereAI: 1 }));
  assert.equal(s.segmento, 'BIG'); assert.ok(s.discrepanzaAI);
});
ok('segmento: mancante ≠ zero (nessun campo, 3 locali) → DA VERIFICARE', () => {
  const s = segmentaAd(ad({ camere: null, locali: 3 }));
  assert.equal(s.daVerificare, true);
});
ok('segmento: monolocale 1 locale → MIC', () => {
  const s = segmentaAd(ad({ camere: 0, locali: 1, superficieMq: 32 }));
  assert.equal(s.segmento, 'MIC');
});
ok('segmento: oltre 2 camere → nessun segmento', () => {
  const s = segmentaAd(ad({ camere: 3 }));
  assert.equal(s.segmento, null); assert.equal(s.daVerificare, false);
});
ok('segmento: seconda camera da rendering → nota', () => {
  const s = segmentaAd(ad({ descrizione: 'seconda camera ricavabile sacrificando il soggiorno, come da rendering' }));
  assert.ok(s.notaCamere);
});

// --- Zone e confini ---
ok('zone: 48 importate, 5 collinari inattive (fuori radar)', () => {
  assert.equal(VZONE_ZONE.length, 48);
  assert.equal(VZONE_ZONE.filter((z) => !z.attiva).length, 5);
});
ok('zone: Rastignano senza civico → confine con 2 candidati', () => {
  const r = resolveZona('Pianoro', 'Rastignano');
  assert.equal(r.motivo, 'confine');
  assert.deepEqual(r.candidati.map((z) => z.id).sort(), ['BO_rastignano_solo_lato_bologna', 'PI_rastignano']);
});
ok('zone: civico risolto a Bologna → lato BO', () => {
  const r = resolveZona('Pianoro', 'Rastignano', { comuneRisolto: 'Bologna' });
  assert.equal(r.zona.id, 'BO_rastignano_solo_lato_bologna');
});
ok('zone: Colli → inattiva, nessun calcolo', () => {
  const v = analyzeVZone(ad({ zona: 'Colli / Colli Murri' }), []);
  assert.equal(v.stato, 'fuori');
});
ok('zone: multipla senza subzona → ambigua (minore dei tetti in prescreen)', () => {
  const v = analyzeVZone(ad({ zona: 'Mazzini, Fossolo, Savena' }), []);
  assert.equal(v.stato, 'da_verificare');
  assert.equal(v.zonaIncerta, true);
  assert.equal(v.baseMq, Math.min(3350, 3094)); // minore dei candidati
});

// --- Comparabili e valutazione ---
const compSma = (i, over = {}) => ad({
  id: `c${i}`, zona: 'Bolognina', indirizzo: `via Comp ${i}`,
  camere: 1, locali: 2, superficieMq: 58, prezzo: 165000 + i * 1000,
  stato: 'Buono / Abitabile', pianoSolo: '2', ...over,
});
ok('comparabili: ≥3 omogenei sostituiscono la base di zona', () => {
  const target = ad({ camere: 1, locali: 2, superficieMq: 60, prezzo: 120000 });
  const pool = [target, compSma(1), compSma(2), compSma(3)];
  const v = analyzeVZone(target, pool);
  assert.equal(v.stato, 'valutato');
  assert.equal(v.comparabili.length, 3);
  assert.ok(v.fonteArv.startsWith('comparabili'));
  // pmq arrotondati all'unità (2862/2879/2897) → mediana 2879 €/m².
  assert.ok(Math.abs(v.exitStimato - Math.round(2879 * 60 * 0.95)) <= 1, `exit ${v.exitStimato}`);
});
ok('comparabili: mq fuori ±20% scartati', () => {
  const target = ad({ camere: 1, locali: 2, superficieMq: 60 });
  const comps = comparabiliPer(target, [target, compSma(1, { superficieMq: 80 })], 'BO_bolognina', 'SMA');
  assert.equal(comps.length, 0);
});
ok('comparabili: segmento diverso scartato', () => {
  const target = ad({ camere: 1, locali: 2, superficieMq: 60 });
  const comps = comparabiliPer(target, [target, compSma(1, { camere: 2, locali: 3 })], 'BO_bolognina', 'SMA');
  assert.equal(comps.length, 0);
});
ok('comparabili: stesso immobile su due portali conta UNA volta', () => {
  const target = ad({ camere: 1, locali: 2, superficieMq: 60 });
  const c1 = compSma(1);
  const c1bis = { ...c1, id: 'c1bis', portale: 'altro' };
  const comps = comparabiliPer(target, [target, c1, c1bis, compSma(2), compSma(3)], 'BO_bolognina', 'SMA');
  assert.equal(comps.length, 3);
});
ok('comparabili insufficienti → DA VERIFICARE con motivo', () => {
  const target = ad({ camere: 1, locali: 2, superficieMq: 60 });
  const v = analyzeVZone(target, [target, compSma(1)]);
  assert.equal(v.stato, 'da_verificare');
  assert.ok(v.motivi.some((m) => m.includes('Comparabili insufficienti')));
});
ok('mq mancanti → DA VERIFICARE, nessun punteggio definitivo', () => {
  const v = analyzeVZone(ad({ superficieMq: null }), []);
  assert.equal(v.stato, 'da_verificare');
  assert.equal(v.utile, undefined);
});
ok('DA VERIFICARE: niente ROI/fascia definitivi, solo tetti pre-screening', () => {
  const target = ad({ camere: 1, locali: 2, superficieMq: 60, prezzo: 50000 });
  const v = analyzeVZone(target, [target]); // 0 comparabili → DV
  assert.equal(v.stato, 'da_verificare');
  assert.equal(v.roi, undefined);
  assert.equal(v.fascia, undefined);
  assert.equal(v.preScreening, true);
  assert.ok(v.tettoCompleti != null); // pre-screening conservato
});
ok('prezzo mancante → valutazione economica sospesa', () => {
  const v = analyzeVZone(ad({ prezzo: null }), []);
  assert.equal(v.stato, 'da_verificare');
  assert.equal(v.roi, undefined);
});
ok('tetto negativo segnalato (Pian di Macina MIC economico)', () => {
  const target = ad({ comune: 'Pianoro', zona: 'Pian di Macina', camere: 0, locali: 1, superficieMq: 30, prezzo: 60000 });
  const pool = [target,
    ad({ id: 'k1', comune: 'Pianoro', zona: 'Pian di Macina', indirizzo: 'via K 1', camere: 0, locali: 1, superficieMq: 30, prezzo: 65000, stato: 'Ristrutturato' }),
    ad({ id: 'k2', comune: 'Pianoro', zona: 'Pian di Macina', indirizzo: 'via K 2', camere: 0, locali: 1, superficieMq: 32, prezzo: 68000, stato: 'Ristrutturato' }),
    ad({ id: 'k3', comune: 'Pianoro', zona: 'Pian di Macina', indirizzo: 'via K 3', camere: 0, locali: 1, superficieMq: 29, prezzo: 62000, stato: 'Ottimo / Ristrutturato' })];
  const v = analyzeVZone(target, pool);
  assert.equal(v.stato, 'valutato');
  // base 2250 × 1.12 × 30 × 0.95 ≈ 71820 → tetto completi negativo o ~0
  assert.ok(v.tettoCompleti < 20000);
});

// --- ROI al richiesto, fasce e sconto ---
ok('fascia A: ROI ≥12% già al richiesto; fascia B: entro 6%', () => {
  const target = ad({ camere: 1, locali: 2, superficieMq: 60, prezzo: 60000 });
  const v = analyzeVZone(target, [target, compSma(1), compSma(2), compSma(3)]);
  assert.equal(v.fascia, 'A');
  assert.equal(v.roiAlRichiesto, true);
  assert.equal(v.scontoNecessario, 0);
  const caro = ad({ id: 'caro', camere: 1, locali: 2, superficieMq: 60, prezzo: Math.round(v.tettoCompleti * 1.04) });
  const vc = analyzeVZone(caro, [caro, compSma(1), compSma(2), compSma(3)]);
  assert.equal(vc.fascia, 'B');
  assert.ok(vc.scontoNecessario > 0 && vc.scontoNecessario <= 6);
});

// --- Stress ---
ok('stress: exit −10%, lavori +20%, +6 mesi (ROI inferiore al base)', () => {
  const target = ad({ camere: 1, locali: 2, superficieMq: 60, prezzo: 60000 });
  const v = analyzeVZone(target, [target, compSma(1), compSma(2), compSma(3)]);
  assert.ok(v.stress.roi < v.roi);
  assert.ok(v.stress.nota.includes('interessi'));
});

// --- Hook e Top ---
ok('hook: hard RENO blocca V3-Zone (asta)', () => {
  const asta = ad({ titolo: 'Asta giudiziaria appartamento', flip: { reno: { candidato: false, motivoPool: 'Asta giudiziaria: "asta"…' } } });
  attachVZone([asta]);
  assert.equal(asta.flip.vzone.stato, 'fuori');
});
ok('top: max 5 per segmento, fascia A prima di B, DV separati', () => {
  const ads = [];
  for (let i = 0; i < 7; i++) {
    const t = ad({ id: `t${i}`, camere: 1, locali: 2, superficieMq: 60, prezzo: 50000 + i * 3000, indirizzo: `via T ${i}` });
    ads.push(t);
  }
  const pool = [...ads, compSma(1), compSma(2), compSma(3)];
  attachVZone(pool);
  const dv = ad({ id: 'dv', superficieMq: null });
  pool.push(dv);
  attachVZone([dv]);
  const top = topVZone(pool);
  assert.ok(top.SMA.length <= 5);
  assert.ok(top.daVerificare.some((a) => a.id === 'dv'));
  const fasce = top.SMA.map((a) => a.flip.vzone.fascia);
  assert.deepEqual(fasce, [...fasce].sort());
});

console.log(`\n${passed} test V3-ZONE passati.`);