// Test del giudice AI "stesso_immobile" (core/dedup-ai.mjs).
// Uso: node test-dedup-ai.mjs — nessuna chiamata live: exec mockato.
import assert from 'node:assert';
import { pairEligible, candidatePairs, buildPairState, pairCacheKey, judgePair, verifiedPairsFromRegistry, isBoilerplate, pairLinkEvidence, DEDUP_AI_CONFIG } from './core/dedup-ai.mjs';

let n = 0;
const ok = (name, fn) => Promise.resolve(fn()).then(() => { n++; console.log(`✅ ${name}`); });

const descLunga = 'Bilocale in borghetto tipico a Bologna, silenzioso e ricco di fascino. Tinello con cucinotto, camera da letto matrimoniale, bagno finestrato. Buone condizioni, parzialmente arredato, libero subito. Riscaldamento autonomo, nessuna spesa condominiale, cantina di pertinenza. Aria condizionata nuova, caldaia nuova.';
const a = {
  portale: 'subito', id: '1', comune: 'Bologna', zona: '', indirizzo: '',
  prezzo: 130000, superficieMq: 45, lat: 44.4577596, lon: 11.3678947,
  titolo: 'Bilocale borghetto Vicolo Case', descrizione: descLunga,
};
const b = {
  portale: 'caasa', id: '2', comune: 'Bologna', zona: 'San Ruffillo', indirizzo: 'Vicolo Case',
  prezzo: 140000, superficieMq: 45, lat: 44.4568565, lon: 11.3692649,
  titolo: 'Appartamento San Ruffillo, Vicolo Case', descrizione: 'Appartamento in vendita a Bologna, Vicolo Case 10. ' + descLunga,
};

await ok('pairEligible: coppia reale subito↔caasa candidabile', () => {
  assert.ok(pairEligible(a, b));
});

await ok('pairEligible: veti fisici', () => {
  assert.ok(!pairEligible(a, { ...b, portale: 'subito' }), 'stesso portale');
  assert.ok(!pairEligible(a, { ...b, comune: 'Pianoro' }), 'comune diverso');
  assert.ok(!pairEligible(a, { ...b, superficieMq: 60 }), 'mq lontani');
  assert.ok(!pairEligible(a, { ...b, prezzo: 180000 }), 'prezzo oltre 15%');
  assert.ok(!pairEligible(a, { ...b, lat: 44.50, lon: 11.30 }), 'coordinate lontane');
  assert.ok(!pairEligible({ ...a, indirizzo: 'Via Roma 1' }, { ...b, indirizzo: 'Via Milano 2' }), 'vie diverse');
  assert.ok(!pairEligible({ ...a, indirizzo: 'Vicolo Case 3' }, { ...b, indirizzo: 'Vicolo Case 10' }), 'civici diversi');
  assert.ok(!pairEligible({ ...a, zona: 'Navile' }, b), 'zone in conflitto senza indirizzo comune');
  // Coordinate ignote da un lato: non è un veto (il geocode può mancare).
  assert.ok(pairEligible({ ...a, lat: null, lon: null }, b));
});

await ok('candidatePairs: bucket mq, niente doppioni, ordinamento per distanza', () => {
  const lontano = { ...b, id: '3', lat: 44.456, lon: 11.372 }; // ~300m, più distante di b
  const pairs = candidatePairs([a, b, lontano]);
  assert.equal(pairs.length, 2);
  assert.equal(pairs[0].b.id, '2'); // la più vicina prima
  assert.equal(candidatePairs([a, b], { max: 1 }).length, 1);
});

await ok('isBoilerplate / pairLinkEvidence: card-boilerplate mai candidate', () => {
  const mitulaCard = { ...b, portale: 'mitula', id: '9', descrizione: '4 foto Appartamento 139.000 € Corticella, Bologna 2 Locali 1 Bagno 45 m² 1 settimana fa in Immobiliare.it' };
  assert.ok(isBoilerplate(mitulaCard));
  assert.ok(!isBoilerplate(a));
  assert.ok(!pairLinkEvidence(a, mitulaCard), 'boilerplate: nessuna domanda AI');
  assert.ok(!pairEligible(a, mitulaCard) || !pairLinkEvidence(a, mitulaCard));
  assert.equal(candidatePairs([a, mitulaCard]).length, 0);
  // testi ricchi ma DIVERSI, nessun titolo/via in comune: nessuna prova → niente chiamata
  const estraneo = { ...b, id: '10', indirizzo: 'Via Zanardi', titolo: 'Trilocale luminoso', descrizione: 'Vendesi appartamento in contesto signorile anni 70, ampio soggiorno, due camere, doppi servizi, balcone abitabile e garage. Quartiere servito, vicino al parco. Riscaldamento centralizzato con termovalvole, spese contenute.' };
  assert.ok(pairEligible(a, estraneo), 'fisicamente candidabile');
  assert.ok(!pairLinkEvidence(a, estraneo), 'ma senza prova di legame');
  assert.equal(candidatePairs([a, estraneo]).length, 0);
  // coppia reale: testo condiviso → prova di legame
  assert.ok(pairLinkEvidence(a, b));
});

await ok('buildPairState: campi di entrambi, testo troncato, distanza presente', () => {
  const s = buildPairState({ ...a, descrizione: 'x'.repeat(3000) }, b);
  assert.match(s, /ANNUNCIO A \(subito\)/);
  assert.match(s, /ANNUNCIO B \(caasa\)/);
  assert.match(s, /Distanza tra le coordinate dichiarate: ~1\d\d m/);
  const testoA = s.split('Testo: ')[1].split('\n')[0];
  assert.ok(testoA.length <= 700);
});

await ok('pairCacheKey: stabile, simmetrica, cambia coi dati', () => {
  const s = buildPairState(a, b);
  const k1 = pairCacheKey(a, b, s, 'm');
  const k2 = pairCacheKey(b, a, buildPairState(b, a), 'm'); // ordine invertito: state diverso → chiave diversa è ok, ma i lati ordinati sì
  assert.equal(k1, pairCacheKey(a, b, s, 'm'));
  assert.ok(k1.startsWith('caasa:2|subito:1|'));
  assert.notEqual(k1, pairCacheKey(a, { ...b, prezzo: 139000 }, buildPairState(a, { ...b, prezzo: 139000 }), 'm'));
  assert.ok(k2.startsWith('caasa:2|subito:1|'));
});

await ok('judgePair: decision-model noul → value/probability tipizzati', async () => {
  const exec = (cmd, opts, cb) => cb(null, JSON.stringify({ answers: { stesso_immobile: { type: 'noul', noul: 0.93 } } }), '');
  const r = await judgePair(a, b, { exec });
  assert.ok(r.ok);
  assert.equal(r.value, true);
  assert.equal(r.probability, 0.93);
  assert.equal(r.via, 'decision-model');
});

await ok('judgePair: noul basso → value false (non fonde)', async () => {
  const exec = (cmd, opts, cb) => cb(null, JSON.stringify({ answers: { stesso_immobile: { type: 'noul', noul: 0.1 } } }), '');
  const r = await judgePair(a, b, { exec });
  assert.ok(r.ok);
  assert.equal(r.value, false);
  assert.equal(r.probability, 0.9); // probabilità della risposta data (false)
});

await ok('judgePair: trasporto rotto senza fallback → ok:false, mai throw', async () => {
  const exec = (cmd, opts, cb) => cb(new Error('exit 1'), '', 'bl non trovato');
  const r = await judgePair(a, b, { exec, aiCfg: { provider: 'ollama', baseUrl: 'http://127.0.0.1:1/v1', model: 'x', apiKey: '' } });
  assert.equal(r.ok, false);
  assert.ok(r.error);
});

await ok('verifiedPairsFromRegistry: solo true con p ≥ 0.8; no/sotto-soglia esclusi', () => {
  const reg = {
    k1: { a: 'subito:1', b: 'caasa:2', value: true, probability: 0.93 },
    k2: { a: 'subito:3', b: 'caasa:4', value: true, probability: 0.7 },  // sotto soglia
    k3: { a: 'subito:5', b: 'caasa:6', value: false, probability: 0.99 }, // no convinto
    k4: { a: 'subito:7', b: 'caasa:8', value: true, probability: null },  // senza probabilità: fail-closed
  };
  assert.deepEqual(verifiedPairsFromRegistry(reg), [['subito:1', 'caasa:2']]);
  assert.deepEqual(verifiedPairsFromRegistry(null), []);
  assert.equal(DEDUP_AI_CONFIG.minProbability, 0.8);
});

console.log(`\n${n} test passati.`);
