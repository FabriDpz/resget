import test from 'node:test';
import assert from 'node:assert/strict';
import { planSnapshot, cacheKey, conclusion, analyzePlan, makeReport, markdownReport } from './scripts/dedup-snapshot.mjs';

const desc = 'Bilocale in borghetto tipico a Bologna, silenzioso e ricco di fascino. Tinello con cucinotto, camera matrimoniale, bagno finestrato. Buone condizioni, parzialmente arredato, libero subito. Riscaldamento autonomo, nessuna spesa condominiale, cantina di pertinenza. Aria condizionata nuova, caldaia nuova.';
function fixture() {
  const a = { portale: 'p', id: 'a', titolo: 'Bilocale Via delle Fonti 22', comune: 'Bologna', indirizzo: 'Via delle Fonti 22', superficieMq: 60, prezzo: 149000, piano: '2', descrizione: desc };
  const copy = { ...a, portale: 'q', id: 'copy' };
  const b = { ...a, portale: 'r', id: 'b' };
  const bad = { ...a, portale: 's', id: 'bad', piano: '3' };
  return { source: 'test', generatedAt: '2026-12-14T06:00:00Z', deferred: [],
    portals: [a, copy, b, bad].map((ad) => ({ id: ad.portale, name: ad.portale, active: true, ads: [ad] })),
    global: { ads: [{ ...a, multiPortale: true, fonti: [{ portale: 'q', id: 'copy' }] }, b, bad], totaleLordo: 4, duplicatiRimossi: 1, multiPortale: 1 } };
}
const cfg = { model: 'test', available: true, subscriptionOnly: true, authMode: 'chatgpt' };
const positive = (p) => ({ id: p.id, status: 'ok', sameProperty: true, confidence: 0.96, evidence: ['Testo specifico coincidente'], contradictions: [] });
function multiPlan(n) {
  const one = planSnapshot(fixture());
  return { ...one, pairs: Array.from({ length: n }, (_, i) => ({ ...one.pairs[0], id: 'p' + i,
    aKey: 'p:a' + i, a: { ...one.pairs[0].a, id: 'a' + i } })) };
}

await test('snapshot: evita cluster esistenti, coppie ripetute e piani discordanti; seleziona prove migliori', () => {
  const data = fixture(), before = JSON.stringify(data), plan = planSnapshot(data);
  assert.equal(plan.pairs.length, 1);
  assert.equal(plan.stats.proven, 1);
  assert.ok(plan.stats.alreadyGrouped > 0);
  assert.ok(plan.pairs.every((p) => p.a.id !== 'bad' && p.b.id !== 'bad'));
  assert.ok(plan.stats.repeatedClusterPairs > 0);
  assert.equal(JSON.stringify(data), before, 'nessuna mutazione dello snapshot');
  assert.throws(() => planSnapshot({}), /payload|generatedAt/);
});

await test('budget: tre coppie per processo, persistenza a ogni batch, ripresa senza ripetere i no', async () => {
  const plan = multiPlan(7), cache = {};let calls = 0, saves = 0;
  const judge = async (pairs) => { calls++; assert.ok(pairs.length <= 3); return pairs.map((p) => ({ ...positive(p), sameProperty: false })); };
  await analyzePlan(plan, cache, { cfg, maxCalls: 2, judge, save: () => { saves++; } });
  assert.equal(calls, 2);assert.equal(saves, 2);assert.equal(Object.keys(cache).length, 6);
  await analyzePlan(plan, cache, { cfg, maxCalls: 2, judge });
  assert.equal(calls, 3);assert.equal(Object.keys(cache).length, 7);
  const finished = await analyzePlan(plan, cache, { cfg, judge });
  assert.equal(calls, 3);assert.equal(finished.cached, 7);
  assert.equal(makeReport(plan, cache, cfg.model).counts.diversi, 7);
});

await test('cache cambia con dati/modello ma non con id ordinale del report', () => {
  const pair = multiPlan(1).pairs[0];
  assert.equal(cacheKey(pair, 'm'), cacheKey({ ...pair, id: 'p99' }, 'm'));
  assert.notEqual(cacheKey(pair, 'm'), cacheKey(pair, 'other'));
  assert.notEqual(cacheKey(pair, 'm'), cacheKey({ ...pair, a: { ...pair.a, prezzo: 130000 } }, 'm'));
});

await test('solo login ChatGPT, budget invalido rifiutato prima di chiamare il modello', async () => {
  const judge = () => { throw new Error('Non deve essere chiamato'); };
  for (const bad of [{ ...cfg, authMode: 'apikey' }, { ...cfg, subscriptionOnly: false }, { ...cfg, available: false }]) {
    await assert.rejects(analyzePlan(multiPlan(1), {}, { cfg: bad, judge }), /ChatGPT/);
  }
  await assert.rejects(analyzePlan(multiPlan(1), {}, { cfg, judge, maxCalls: 26 }), /max-calls/);
});

await test('risposte mancanti/ripetute sono errori riprovabili, batch fallito interrompe i consumi', async () => {
  const plan = multiPlan(7), cache = {};let calls = 0;
  await analyzePlan(plan, cache, { cfg, judge: async (pairs) => { calls++; return [positive(pairs[0]), positive(pairs[0])]; } });
  assert.equal(calls, 1);assert.equal(Object.keys(cache).length, 3);
  assert.ok(Object.values(cache).every((v) => v.status === 'error'));
  await analyzePlan(plan, cache, { cfg, maxCalls: 1, judge: async (pairs) => pairs.map(positive) });
  assert.ok(Object.values(cache).every((v) => v.status === 'ok'));
});

await test('un positivo resta da confermare e i contrasti hanno precedenza; report con prove e riferimenti', () => {
  const plan = multiPlan(1), p = plan.pairs[0];
  const v = { ...positive(p), model: 'test' };
  assert.equal(conclusion(p, v), 'da-confermare');
  assert.equal(conclusion(p, { ...v, confidence: 0.7 }), 'incerti');
  assert.equal(conclusion(p, { ...v, contradictions: ['Piani diversi'] }), 'in-conflitto');
  const report = makeReport(plan, { [cacheKey(p, 'test')]: v }, 'test');
  assert.match(markdownReport(report), /conferma umana/);
  assert.match(markdownReport(report), /Testo specifico coincidente/);
  assert.equal(report.pairs[0].aKey, p.aKey);
});
