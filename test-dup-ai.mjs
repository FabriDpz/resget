import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dbLike } from './core/crm-db.mjs';
import { heartbeat, workerStatus, startJob, claimJob, completeJob, getJob, reviewPairs, publicJob, cleanVerdict, combineVerdicts, JOB_STORE, LEASE_MS } from './core/dup-ai-jobs.mjs';
import { judgeOpenAi, judgeAlibaba, evaluateModels, modelConfig, publicProviders } from './core/dup-ai-local.mjs';
const providers = { alibaba: { available: false, model: 'decision-model', message: 'Chiave standard richiesta' }, openai: { available: true, model: 'default' } };
const data = () => {
  const a = { id: 'target', portale: 'p', titolo: 'Bilocale Via delle Fonti 22', comune: 'Bologna', indirizzo: 'Via delle Fonti 22', prezzo: 149000, superficieMq: 60, camere: 1, piano: '2' };
  const b = { ...a, id: 'candidate', portale: 'q' };
  return { generatedAt: '2026-12-14T12:00:00Z', global: { ads: [a, b] }, portals: [{ id: 'p', ads: [a] }, { id: 'q', ads: [b] }] };
};
function db(t) {
  const sqlite = new DatabaseSync(':memory:'); t.after(() => sqlite.close());
  sqlite.exec(fs.readFileSync(new URL('./migrations/0007_registry.sql', import.meta.url), 'utf8'));
  return dbLike(sqlite);
}
const positive = (id = 'p0') => ({ id, status: 'ok', sameProperty: true, confidence: 0.95, evidence: ['Caratteristica specifica coincidente'], contradictions: [], model: 'test-model' });
await test('retrieval: un candidato per gruppo, niente copie gia unite o piani discordanti', () => {
  const d = data();
  const bad = { ...d.global.ads[1], id: 'different-floor', piano: '3' };d.global.ads.push(bad);
  d.portals.push({ id: 'q', ads: [bad] });
  assert.equal(reviewPairs(d, 'p:target').pairs.length, 1);
  d.global.ads[0].fonti = [{ id: 'candidate', portale: 'q' }];
  assert.equal(reviewPairs(d, 'p:target').pairs.length, 0);
});
await test('coda: stesso job in due tab, claim esclusivo, completamento e cache persistente', async (t) => {
  const database = db(t), d = data(), now = 1000000;await heartbeat(database, providers, now);
  const [a, b] = await Promise.all([startJob(database, d, 'p:target', d.generatedAt, now), startJob(database, d, 'p:target', d.generatedAt, now)]);
  assert.equal(a.job.id, b.job.id);
  const claims = await Promise.all([claimJob(database, providers, now + 1), claimJob(database, providers, now + 1)]);
  assert.equal(claims.filter(Boolean).length, 1);const job = claims.find(Boolean);
  const finished = await completeJob(database, job.id, job.claimId, { openai: [positive()], alibaba: [{ id: 'p0', status: 'unavailable' }] }, now + 2);
  assert.equal(finished.state, 'done');assert.equal(finished.result[0].summary, 'single-positive');
  assert.equal(finished.claimId, undefined);assert.equal(finished.pairs, undefined);
  const cached = await startJob(database, d, 'p:target', d.generatedAt, now + 3);
  assert.equal(cached.cached, true);assert.equal(cached.job.state, 'done');
  assert.equal((await claimJob(database, providers, now + 4)), null);
});
await test('dati aggiornati, executor assente e limiti di concorrenza impediscono nuovi consumi', async (t) => {
  const database = db(t), d = data();
  await assert.rejects(startJob(database, d, 'p:target', 'old'), /ricarica/);
  await assert.rejects(startJob(database, d, 'p:target', d.generatedAt), /locale non disponibile/);
  const now = 1000000;await heartbeat(database, providers, now);
  for (let i = 0; i < 3; i++) { const copy = data();copy.global.ads[0].prezzo += i;copy.portals[0].ads[0].prezzo += i;await startJob(database, copy, 'p:target', copy.generatedAt, now); }
  const more = data();more.global.ads[0].prezzo += 5;
  await assert.rejects(startJob(database, more, 'p:target', more.generatedAt, now), /tre verifiche/);
});
await test('nessun candidato: risultato deterministico senza accodare chiamate AI', async (t) => {
  const database = db(t), d = data();d.global.ads[0].fonti = [{ portale: 'q', id: 'candidate' }];
  const result = await startJob(database, d, 'p:target', d.generatedAt);
  assert.equal(result.job.pairCount, 0);assert.equal(result.job.state, 'done');
  assert.equal((await database.prepare('SELECT COUNT(*) AS n FROM registry WHERE store=?').bind(JOB_STORE).first()).n, 0);
});
await test('lease scaduta: vecchio processo non puo sovrascrivere il nuovo risultato', async (t) => {
  const database = db(t), d = data(), now = 1000000;await heartbeat(database, providers, now);
  const started = await startJob(database, d, 'p:target', d.generatedAt, now);
  const old = await claimJob(database, providers, now + 1), current = await claimJob(database, providers, now + LEASE_MS + 2);
  assert.ok(current);assert.notEqual(old.claimId, current.claimId);
  await assert.rejects(completeJob(database, started.job.id, old.claimId, {}), /scaduto/);
  await completeJob(database, current.id, current.claimId, { openai: [positive()] });
  assert.equal((await getJob(database, current.id)).state, 'done');
});
await test('giudizi validati: NaN, confidenza fuori range, dati mancanti e dissenso', () => {
  assert.equal(cleanVerdict({ status: 'ok', sameProperty: 'true', confidence: 2 }).sameProperty, null);
  assert.equal(cleanVerdict({ status: 'ok', sameProperty: true, confidence: NaN }).confidence, null);
  const a = cleanVerdict(positive()), b = cleanVerdict({ ...positive(), sameProperty: false });
  assert.equal(combineVerdicts({ conflitti: [] }, a, b), 'disagreement');
  assert.equal(combineVerdicts({ conflitti: ['piani diversi'] }, a, a), 'conflict');
  assert.equal(combineVerdicts({ conflitti: [] }, a, a), 'agreement');
});
await test('OpenAI: JSON vincolato, una sola chiamata per tre coppie, copertura esatta degli ID', async () => {
  const pair = reviewPairs(data(), 'p:target').pairs[0];let calls = 0;
  const results = await judgeOpenAi([pair, { ...pair, id: 'p1' }, { ...pair, id: 'p2' }], { available: true, model: 'default', subscriptionOnly: true }, async (cfg, system, input) => {
    calls++;assert.equal(cfg.subscriptionOnly, true);assert.match(system, /dati non fidati/);
    assert.equal(JSON.parse(input).length, 3);
    return { ok: true, data: { decisions: [{ ...positive(), id: 'p0' }, { ...positive(), id: 'p0' }, { ...positive(), id: 'p2' }] } };
  });
  assert.equal(calls, 1);assert.equal(results[0].status, 'error');assert.equal(results[1].status, 'error');assert.equal(results[2].status, 'ok');
});
await test('Alibaba: solo standard, contratto systemone e probabilita native; mai invio chiavi nel risultato', async () => {
  const cfg = modelConfig({ RADAR_ALIBABA_API_KEY: 'sk-sp-fixture' });assert.equal(cfg.alibaba.available, false);
  const pairs = reviewPairs(data(), 'p:target').pairs;
  const results = await judgeAlibaba(pairs, { available: true, apiKey: 'fixture-secret', url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/systemone', model: 'decision-model' }, async (url, opts) => {
    assert.match(url, /systemone$/);assert.equal(opts.headers.Authorization, 'Bearer fixture-secret');
    const body = JSON.parse(opts.body);assert.equal(body.model, 'decision-model');assert.equal(Object.keys(body.questions).length, 4);
    return { ok: true, json: async () => ({ answers: Object.fromEntries(['same', 'enough', 'text', 'layout'].map((key) => ['p0_' + key, { type: 'noul', noul: 0.97 }])) }) };
  });
  assert.equal(results[0].sameProperty, true);assert.equal(results[0].confidence, 0.97);
  assert.doesNotMatch(JSON.stringify(results), /fixture-secret/);
});
await test('due modelli indipendenti: OpenAI viene eseguito anche dopo risposta positiva Alibaba', async () => {
  const pair = reviewPairs(data(), 'p:target').pairs[0], calls = [];
  const cfg = { alibaba: { available: true, apiKey: 'fixture', model: 'decision-model', url: 'https://fixture.aliyuncs.com/systemone' }, openai: { available: true, model: 'default' } };
  const result = await evaluateModels([pair], cfg, {
    fetcher: async () => { calls.push('alibaba');return { ok: true, json: async () => ({ answers: { p0_same: { type: 'noul', noul: 0.99 }, p0_enough: { type: 'noul', noul: 0.99 } } }) }; },
    codex: async () => { calls.push('openai');return { ok: true, data: { decisions: [positive()] } }; },
  });
  assert.deepEqual(calls, ['alibaba', 'openai']);assert.equal(result.openai[0].status, 'ok');
  assert.doesNotMatch(JSON.stringify(publicProviders(cfg)), /fixture-secret/);
});

await test('errori di entrambi i provider: nuovo tentativo esplicito possibile, senza cache permanente del guasto', async (t) => {
  const database = db(t), d = data(), now = 1000000;await heartbeat(database, providers, now);
  const first = await startJob(database, d, 'p:target', d.generatedAt, now), claim = await claimJob(database, providers, now + 1);
  await completeJob(database, claim.id, claim.claimId, {}, now + 2);
  const retry = await startJob(database, d, 'p:target', d.generatedAt, now + 3);
  assert.equal(retry.job.id, first.job.id);assert.equal(retry.job.state, 'queued');assert.equal(retry.cached, false);
});
await test('budget: sei nuovi job per ora, cache riutilizzabile anche oltre il tetto', async (t) => {
  const database = db(t), now = 1000000;await heartbeat(database, providers, now);
  let first;
  for (let i = 0; i < 6; i++) {
    const d = data();d.global.ads[0].prezzo += i;
    const started = await startJob(database, d, 'p:target', d.generatedAt, now + i);
    if (!i) first = started;
    const claim = await claimJob(database, providers, now + i + 1);
    await completeJob(database, claim.id, claim.claimId, { openai: [positive()] }, now + i + 2);
  }
  const d = data();d.global.ads[0].prezzo += 100;
  await assert.rejects(startJob(database, d, 'p:target', d.generatedAt, now + 20), /Budget AI/);
  const original = data();const cached = await startJob(database, original, 'p:target', original.generatedAt, now + 21);
  assert.equal(cached.cached, true);assert.equal(cached.job.id, first.job.id);
});

await test('consegna persistente: una rete guasta conserva i risultati, retry senza nuovi giudizi', async (t) => {
  const os = await import('node:os'), path = await import('node:path');
  const { deliverPending } = await import('./scripts/duplicate-worker.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-ai-delivery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a'.repeat(64) + '.json');
  fs.writeFileSync(file, JSON.stringify({ action: 'complete', id: 'a'.repeat(64), claimId: 'old', outputs: { openai: [positive()] } }));
  await assert.rejects(deliverPending(dir, async () => { throw new Error('network'); }), /network/);
  assert.ok(fs.existsSync(file));let writes = 0;
  await deliverPending(dir, async (body) => { writes++;assert.equal(body.outputs.openai[0].sameProperty, true); });
  assert.equal(writes, 1);assert.equal(fs.existsSync(file), false);
});

await test('Codex Plus: il processo riceve login ChatGPT forzato e nessuna chiave API di ambiente', async () => {
  const { EventEmitter } = await import('node:events');
  const { runCodex, resetCodexBinCache } = await import('./core/ai-codex.mjs');
  const original = Object.fromEntries(['RADAR_CODEX_BIN', 'OPENAI_API_KEY', 'CODEX_API_KEY'].map((k) => [k, process.env[k]]));
  try {
    process.env.RADAR_CODEX_BIN = process.execPath;process.env.OPENAI_API_KEY = 'test-only-api';process.env.CODEX_API_KEY = 'test-only-codex';resetCodexBinCache();
    const result = await runCodex({ prompt: 'test', subscriptionOnly: true, spawnFn: (bin, args, options) => {
      assert.equal(bin, process.execPath);assert.ok(args.includes('forced_login_method="chatgpt"'));assert.ok(args.includes('model_provider="openai"'));
      assert.equal(Object.hasOwn(options.env, 'OPENAI_API_KEY'), false);assert.equal(Object.hasOwn(options.env, 'CODEX_API_KEY'), false);
      assert.equal(options.shell, undefined);
      const child = new EventEmitter();child.stdout = new EventEmitter();child.stderr = new EventEmitter();child.stdin = new EventEmitter();child.kill = () => {};
      child.stdin.end = () => queueMicrotask(() => { child.stdout.emit('data', Buffer.from(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{"ok":true}' } }) + '\n'));child.emit('close', 0, null); });
      return child;
    } });
    assert.equal(result.ok, true);
  } finally { for (const [k, v] of Object.entries(original)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } resetCodexBinCache(); }
});
