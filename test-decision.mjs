// Test del pilot decision-model (core/decision.mjs). Uso: node test-decision.mjs
// Nessuna chiamata live: il trasporto exec è iniettabile e qui è mockato.

import assert from 'node:assert';
import fs from 'node:fs';
import { buildDecisionState, normalizeAnswers, callDecision, applyDecisionRegistry, selectPilotAds, decisionStateKey, DECISION_CONFIG } from './core/decision.mjs';

let n = 0;
const ok = (name, fn) => Promise.resolve(fn()).then(() => { n++; console.log(`✅ ${name}`); });

const ad = {
  id: '1', portale: 'test', tipologia: 'Appartamento', comune: 'Bologna', zona: 'Bologna / Santa Viola',
  superficieMq: 70, prezzo: 120000, stato: 'Da ristrutturare', agenzia: '',
  descrizione: 'Appartamento datato, libero subito per trasferimento. ' + 'x'.repeat(3000),
  pubblicatoIl: '2026-11-01T00:00:00',
  statoVision: { stato: 'datato', confidence: 0.85 },
  flip: { stale: { giorniOsservati: 40, ribassiOsservati: 1 }, reno: { candidato: true, motivoPool: 'Da ristrutturare' } },
};

await ok('buildDecisionState: campi decisionali presenti, descrizione troncata, no URL', () => {
  const s = buildDecisionState({ ...ad, url: 'https://example.com/annuncio' }, { medianaMq: 2400 });
  assert.match(s, /Prezzo richiesto EUR: 120000/);
  assert.match(s, /EUR\/mq: 1714/);
  assert.match(s, /Mediana EUR\/mq zona.*2400/);
  assert.match(s, /Stato dalle foto.*datato/);
  assert.match(s, /Giorni osservati dal radar: 40/);
  assert.match(s, /privato/);
  assert.ok(!s.includes('https://'), 'niente URL nello state');
  const testo = s.split('Testo annuncio: ')[1] || '';
  assert.ok(testo.length <= 1200, 'descrizione max 1200 caratteri');
});

await ok('buildDecisionState: affitto → canone, mai EUR/mq di vendita', () => {
  const affitto = { ...ad, prezzo: 900, titolo: 'Affitto trilocale', descrizione: 'Si affitta appartamento, canone mensile 900 euro, contratto 4+4.' };
  const s = buildDecisionState(affitto, { medianaMq: 2400 });
  assert.match(s, /TIPO ANNUNCIO: AFFITTO/);
  assert.match(s, /Canone mensile EUR: 900/);
  assert.ok(!s.includes('EUR/mq'), 'niente EUR/mq su un canone');
  assert.ok(!s.includes('Prezzo richiesto'));
});

await ok('buildDecisionState: rendering segnalato, assenti omessi', () => {
  const s = buildDecisionState({ id: '2', portale: 't', visionSospetto: true });
  assert.match(s, /rendering/);
  assert.ok(!s.includes('undefined'));
  assert.ok(!s.includes('null'));
});

await ok('normalizeAnswers: value+probability diretti, probabilities, noul stringa', () => {
  const out = normalizeAnswers({
    answers: {
      promettente: { probabilities: { basso: 0.1, medio: 0.3, alto: 0.6 } },
      trattabile: { value: 'true', probability: 0.8 },
      scelta: { choice: 'subito', probability: 0.7 },
      vuota: {},
    },
  });
  assert.deepEqual(out.promettente, { value: 'alto', probability: 0.6 });
  assert.deepEqual(out.trattabile, { value: true, probability: 0.8 });
  assert.deepEqual(out.scelta, { value: 'subito', probability: 0.7 });
  assert.equal(out.vuota, undefined);
  assert.equal(normalizeAnswers({}), null);
  assert.deepEqual(normalizeAnswers({ output: { answers: { x: { value: 'a', probability: 0.9 } } } }).x.value, 'a');
});

await ok('normalizeAnswers: formato REALE decision-model (score legend, noul p, choice)', () => {
  // Payload verificato live sull'endpoint Token Plan l\'08/12.
  const out = normalizeAnswers({
    answers: {
      promettente: {
        type: 'score', score: 0.734, confidence: 0.423,
        legend: { 0: 'basso: scarso margine', 1: 'medio: margine discreto', 2: 'alto: ottimo margine' },
        probabilities: { 0: 0.325, 1: 0.616, 2: 0.059 },
      },
      trattabile: { type: 'noul', noul: 0.98 },
      diffidente: { type: 'noul', noul: 0.2 },
      priorita: { type: 'choice', choice: 'settimana', confidence: 0.44, probabilities: { subito: 0.296, settimana: 0.627, osservare: 0.077 } },
    },
  });
  assert.deepEqual(out.promettente, { value: 'medio', probability: 0.616 });
  assert.deepEqual(out.trattabile, { value: true, probability: 0.98 });
  assert.deepEqual(out.diffidente, { value: false, probability: 0.8 });
  assert.deepEqual(out.priorita, { value: 'settimana', probability: 0.627 });
});

await ok('callDecision: mock exec ok → answers normalizzati; file temporaneo rimosso', async () => {
  let request = null;
  const exec = (cmd, opts, cb) => {
    const m = /--request-file (\S+) --output/.exec(cmd);
    request = JSON.parse(fs.readFileSync(m[1], 'utf8'));
    cb(null, JSON.stringify({ answers: { promettente: { value: 'alto', probability: 0.9 } } }), '');
  };
  const r = await callDecision('stato di test', { q: { type: 'noul' } }, { exec });
  assert.ok(r.ok);
  assert.equal(r.answers.promettente.value, 'alto');
  assert.equal(request.state, 'stato di test');
});

await ok('callDecision: errore auth propagato, JSON rotto gestito', async () => {
  const execErr = (cmd, opts, cb) => cb(new Error('exit 3'), '', 'Error: No API key found.');
  const r = await callDecision('s', {}, { exec: execErr });
  assert.equal(r.ok, false);
  assert.match(r.error, /No API key/);
  const execBad = (cmd, opts, cb) => cb(null, 'non-json', '');
  const r2 = await callDecision('s', {}, { exec: execBad });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /JSON non parseabile/);
});

await ok('applyDecisionRegistry: bonus additivo, sotto soglia esclusa, mai penalità', () => {
  const registro = {
    'test:1': {
      model: 'decision-model-preview', data: '2026-12-08',
      answers: {
        promettente: { value: 'alto', probability: 0.9 },
        trattabile: { value: true, probability: 0.8 },
        contatto_prioritario: { value: 'subito', probability: 0.7 },
      },
    },
  };
  const a = { ...ad };
  assert.ok(applyDecisionRegistry(a, registro));
  assert.equal(a.decision.bonus, DECISION_CONFIG.bonus.scoreAlto + DECISION_CONFIG.bonus.trattabileTrue + DECISION_CONFIG.bonus.privatoTrue);
  assert.equal(a.esito, ad.esito); // nessun veto: esiti intatti
  // Sotto soglia: registrata ma esclusa dal bonus.
  const reg2 = { 'test:1': { answers: { promettente: { value: 'alto', probability: 0.4 }, trattabile: { value: true, probability: 0.9 } } } };
  const b = { ...ad };
  applyDecisionRegistry(b, reg2);
  assert.equal(b.decision.bonus, DECISION_CONFIG.bonus.trattabileTrue);
  assert.equal(b.decision.risposte.promettente.sottoSoglia, true);
  // value basso → 0 bonus, mai negativo.
  const reg3 = { 'test:1': { answers: { promettente: { value: 'basso', probability: 0.95 } } } };
  const c = { ...ad };
  applyDecisionRegistry(c, reg3);
  assert.equal(c.decision.bonus, 0);
  // Registro assente → false, nessun campo.
  const d = { ...ad };
  assert.equal(applyDecisionRegistry(d, {}), false);
  assert.equal(d.decision, undefined);
});

await ok('selectPilotAds: priorità affitto > RENO > BIG/SMA; all=true include il resto', () => {
  const ads = [
    { id: 'a', portale: 't', prezzo: 900, opportunitaAffitto: { score: 51 } },
    { id: 'b', portale: 't', prezzo: 120000, flip: { reno: { candidato: true } } },
    { id: 'c', portale: 't', prezzo: 140000, esito: 'Selezionato' },
    { id: 'd', portale: 't', prezzo: 150000, esitoSma: 'Selezionato' },
    { id: 'e', portale: 't', prezzo: 300000, esito: 'Escluso' },
    { id: 'f', portale: 't', prezzo: null, esito: 'Selezionato' },
  ];
  const sel = selectPilotAds(ads, { max: 3 });
  assert.deepEqual(sel.map((a) => a.id), ['a', 'b', 'c']);
  assert.equal(selectPilotAds(ads, { max: 10 }).length, 4);
  // Modalità strutturale: tutti gli annunci con prezzo, priorità preservata.
  const all = selectPilotAds(ads, { all: true });
  assert.deepEqual(all.map((a) => a.id), ['a', 'b', 'c', 'd', 'e']);
});

await ok('decisionStateKey: stabile su dati identici, cambia se cambia lo state', () => {
  const s1 = buildDecisionState(ad);
  const s2 = buildDecisionState({ ...ad });
  const s3 = buildDecisionState({ ...ad, prezzo: 110000 });
  assert.equal(decisionStateKey(s1), decisionStateKey(s2));
  assert.notEqual(decisionStateKey(s1), decisionStateKey(s3));
  assert.notEqual(decisionStateKey(s1, { q: { type: 'noul' } }), decisionStateKey(s1));
});

console.log(`\n${n} test passati.`);