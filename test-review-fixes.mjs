// Regressioni della code review: database in memoria, client reale in VM, nessuna rete.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { dbLike, createRequest, redeemToken, saveAnswer, getRequest } from './core/crm-db.mjs';
import { kvStore } from './core/registry-store.mjs';
import { saveMark, listMarks } from './core/marks-db.mjs';
import { saveFase, listPipeline } from './core/pipeline-db.mjs';
import { pianoSync, copiaStore } from './scripts/sync-dev.mjs';
import { makeSiteCookie, adminAccess } from './core/site-auth.mjs';
import { onRequestPost as answerApi } from './functions/agent-api/answer.js';
import { appPage } from './core/crm-page.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function freshDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) sqlite.exec(fs.readFileSync(`migrations/${f}`, 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}
async function fixture() {
  const base = freshDb();
  const created = await createRequest(base.db, {
    items: [{ id: '1', portale: 'subito', titolo: 'Test', prezzo: 100000, url: 'https://example.test/1' }],
    clientRequestId: 'review', origin: 'https://radar.test', recipient: 'Supporter',
  });
  const redeemed = await redeemToken(base.db, created.token);
  const cookie = `radar_agent=${redeemed.session}`;
  return { ...base, created, itemId: created.items[0].id, cookie,
    request: new Request('https://radar.test/agent-api/answer', { headers: { Cookie: cookie } }) };
}

await test('KV: modifiche durante il flush, anche sullo stesso oggetto, restano pendenti', async () => {
  const { db } = freshDb();
  const started = deferred(), release = deferred(); let delay = true;
  const slow = { ...db, async batch(stmts) { if (delay) { delay = false; started.resolve(); await release.promise; } return db.batch(stmts); } };
  const store = kvStore(slow, 'vision'); await store.load();
  const value = { n: 1 }; store.set('a', value);
  const first = store.flush(); await started.promise;
  value.n = 2; store.set('a', value); store.set('b', { n: 3 });
  release.resolve(); await first;
  assert.equal(store.pending(), 2);
  await store.flush();
  const back = await kvStore(db, 'vision').load();
  assert.deepEqual(back, { a: { n: 2 }, b: { n: 3 } });
});

await test('KV: errore e flush concorrenti non perdono la coda, incluso delete', async () => {
  const { db } = freshDb(); let fail = true;
  const flaky = { ...db, async batch(stmts) { if (fail) { fail = false; throw Error('offline'); } return db.batch(stmts); } };
  const store = kvStore(flaky, 'vision'); await store.load(); store.set('a', 1);
  await assert.rejects(store.flush(), /offline/); assert.equal(store.pending(), 1);
  await Promise.all([store.flush(), store.flush()]);
  store.delete('a'); store.set('b', 2);
  await Promise.all([store.flush(), store.flush()]);
  assert.deepEqual(await kvStore(db, 'vision').load(), { b: 2 });
});

await test('sync: copia solo gli store umani e preserva AI e ledger di sviluppo', async () => {
  const prod = freshDb(), dev = freshDb();
  await dev.db.prepare('INSERT INTO registry VALUES (?, ?, ?, ?)').bind('vision', 'p:1', '{"ok":true}', 1).run();
  await dev.db.prepare('INSERT INTO blobs VALUES (?, ?, ?, ?)').bind('ledger', 0, '{"history":true}', 1).run();
  await prod.db.prepare('INSERT INTO registry VALUES (?, ?, ?, ?)').bind('settings', 'x', '2', 1).run();
  assert.deepEqual(pianoSync().stores, ['settings', 'filters_learned']);
  for (const store of pianoSync().stores) await copiaStore(prod.db, dev.db, store);
  assert.equal(dev.sqlite.prepare("SELECT v FROM registry WHERE store='vision'").get().v, '{"ok":true}');
  assert.equal(dev.sqlite.prepare("SELECT v FROM blobs WHERE store='ledger'").get().v, '{"history":true}');
  assert.equal(dev.sqlite.prepare("SELECT v FROM registry WHERE store='settings'").get().v, '2');
  for (const name of ['vision', 'ai_cache', 'ledger', 'run_reports']) {
    assert.throws(() => pianoSync([name]), /non ammesso/);
    await assert.rejects(copiaStore(prod.db, dev.db, name), /vietata/);
  }
});

await test('CRM: scarta, accetta e annulla dell’agente conservano lo scarto manuale', async () => {
  const { db, request, itemId } = await fixture();
  await saveMark(db, 'scarto', ['subito:1'], { motivo: 'Giudizio manuale', origine: 'manuale', chi: 'proprietario' });
  for (const [rev, esito] of [[1, 'scarta'], [2, 'accetta'], [3, null]]) {
    await saveAnswer(db, request, { itemId, esito, note: 'Agente', rev });
    const entry = (await listMarks(db)).scarto['subito:1'];
    assert.equal(entry.origine, 'manuale'); assert.equal(entry.motivo, 'Giudizio manuale'); assert.equal(entry.chi, 'proprietario');
  }
  assert.deepEqual((await listMarks(db)).accettato, {});
  assert.deepEqual(await listPipeline(db), {});
  // Anche il percorso di backfill saveMark rispetta la precedenza manuale.
  await saveMark(db, 'scarto', ['subito:1'], { motivo: 'Backfill', origine: 'agente' });
  assert.equal((await listMarks(db)).scarto['subito:1'].motivo, 'Giudizio manuale');
});

await test('API agente: campo omesso conserva, null annulla esito, marks e pipeline agente', async () => {
  const { db, itemId, cookie } = await fixture();
  const call = (body) => answerApi({ request: new Request('https://radar.test/agent-api/answer', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId, ...body }),
  }), env: { CRM_DB: db } });
  await call({ esito: 'accetta', rev: 1 });
  const omitted = await (await call({ note: 'solo nota', rev: 2 })).json();
  assert.equal(omitted.item.esito, 'accetta');
  const cleared = await (await call({ esito: null, rev: 3 })).json();
  assert.equal(cleared.item.esito, null); assert.equal(cleared.tally.mancanti, 1);
  assert.deepEqual((await listMarks(db)).accettato, {}); assert.deepEqual(await listPipeline(db), {});
});

await test('CRM: revisione vecchia in ritardo non sovrascrive risposta, marks e pipeline', async () => {
  const f = await fixture(); const started = deferred(), release = deferred(); let first = true;
  const slow = { ...f.db, async batch(stmts) { if (first) { first = false; started.resolve(); await release.promise; } return f.db.batch(stmts); } };
  const old = saveAnswer(slow, f.request, { itemId: f.itemId, esito: 'scarta', note: 'OLD', rev: 100 });
  await started.promise;
  await saveAnswer(slow, f.request, { itemId: f.itemId, esito: 'accetta', note: 'NEW', rev: 200 });
  release.resolve(); const stale = await old;
  assert.equal(stale.reason, 'stale'); assert.equal(stale.item.rev, 200);
  const actual = (await getRequest(f.db, f.created.request.id)).items[0];
  assert.equal(actual.note, 'NEW');
  assert.deepEqual((await listMarks(f.db)).scarto, {});
  assert.equal((await listMarks(f.db)).accettato['subito:1'].motivo, 'NEW');
  assert.equal((await listPipeline(f.db))['subito:1'].fase, 'selezionato');
});

await test('CRM: patch concorrente con campi omessi usa i valori effettivi del database', async () => {
  const f = await fixture(); const started = deferred(), release = deferred(); let first = true;
  const slow = { ...f.db, async batch(stmts) { if (first) { first = false; started.resolve(); await release.promise; } return f.db.batch(stmts); } };
  const patch = saveAnswer(slow, f.request, { itemId: f.itemId, note: 'nota patch', rev: 300 });
  await started.promise;
  await saveAnswer(slow, f.request, { itemId: f.itemId, esito: 'scarta', tags: ['zona'], rev: 200 });
  release.resolve(); const result = await patch;
  assert.equal(result.item.esito, 'scarta'); assert.deepEqual(result.item.tags, ['zona']);
  const mark = (await listMarks(f.db)).scarto['subito:1'];
  assert.equal(mark.motivo, 'nota patch'); assert.deepEqual(mark.categorie, ['zona']);
});

await test('pipeline: esito visita omesso si conserva, stringa vuota lo cancella', async () => {
  const { db } = freshDb();
  await saveFase(db, ['subito:1'], { fase: 'visitato', visitaEsito: 'scartare' });
  await saveFase(db, ['subito:1'], { fase: 'visitato', note: 'correzione' });
  assert.equal((await listPipeline(db))['subito:1'].visitaEsito, 'scartare');
  await saveFase(db, ['subito:1'], { fase: 'visitato', visitaEsito: '' });
  assert.equal((await listPipeline(db))['subito:1'].visitaEsito, '');
});

const app = fs.readFileSync('site-src/app.js', 'utf8');
const slice = (s, start, end) => { const a = s.indexOf(start), b = s.indexOf(end, a); assert.ok(a >= 0 && b > a); return s.slice(a, b); };
function outboxVm() {
  let items = [];
  const context = vm.createContext({ location: { protocol: 'https:' }, outboxRead: () => structuredClone(items), outboxWrite: (v) => { items = v; } });
  vm.runInContext(slice(app, '  function outboxEnqueue(', '  function pipePost('), context);
  return { context, items: () => items };
}
await test('outbox: save/delete/save e tutte le fasi pipeline conservano ordine e payload', () => {
  const { context, items } = outboxVm();
  vm.runInContext(`outboxEnqueue('marks',{op:'save',kind:'preferito',keys:['p:1']});
    outboxEnqueue('marks',{op:'delete',kind:'preferito',keys:['p:1']});
    outboxEnqueue('marks',{op:'save',kind:'preferito',keys:['p:1']});
    outboxEnqueue('pipeline',{op:'save',keys:['p:1'],v:{fase:'contattato'}});
    outboxEnqueue('pipeline',{op:'save',keys:['p:1'],v:{fase:'appuntamento'}});`, context);
  assert.deepEqual(items().map((i) => i.op.op), ['save', 'delete', 'save', 'save', 'save']);
  assert.deepEqual(items().slice(3).map((i) => i.op.v.fase), ['contattato', 'appuntamento']);
});

await test('outbox: un nuovo salvataggio non scavalca le azioni già pendenti', async () => {
  const { context, items } = outboxVm();
  Object.assign(context, { SYNC: { authRequired: false }, MARKS: { queue: Promise.resolve() }, PIPE: { queue: Promise.resolve() }, outboxCount: () => items().length,
    marksFetch: () => { throw Error('POST anticipata'); }, pipeFetch: () => { throw Error('POST anticipata'); },
    marksBanner: () => {}, pipeCacheSave: () => {}, pipeRifiuto: () => false });
  vm.runInContext(slice(app, '  function marksPush(', '  // Riprova:'), context);
  vm.runInContext(slice(app, '  function pipePush(', '  async function loadPipeline('), context);
  vm.runInContext("outboxEnqueue('marks',{op:'delete',kind:'preferito',keys:['p:1']})", context);
  await vm.runInContext("marksPush({op:'save',kind:'preferito',keys:['p:1']})", context);
  await vm.runInContext("pipePush({op:'save',keys:['p:1'],v:{fase:'visitato'}})", context);
  assert.deepEqual(items().map((i) => i.api), ['marks', 'marks', 'pipeline']);
});

await test('migrazione legacy: POST fallita conserva i dati, il retry completa flag e pulizia', async () => {
  const data = new Map([['legacy', JSON.stringify({ 'p:1': { motivo: 'manuale' } })]]);
  let fail = true, applied;
  const context = vm.createContext({
    localStorage: { getItem: (k) => data.get(k) || null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) },
    marksFetch: async (path, opts) => opts?.method === 'POST' && fail ? { ok: false, status: 500 } : { ok: true, body: { registri: { scarto: opts ? { 'p:1': { motivo: 'manuale' } } : {} } } },
    LEGACY_LS: { scarto: 'legacy' }, MIGRATED_LS: 'migrated', leggiRegistro: (k) => JSON.parse(data.get(k) || '{}'),
    applyRegistri: (r) => { applied = r; }, MARKS: {}, marksBanner: () => {}, render: () => {}, outboxRetry: () => {},
  });
  vm.runInContext(slice(app, '  async function loadMarks()', '  const isScartato ='), context);
  await vm.runInContext('loadMarks()', context);
  assert.equal(data.has('legacy'), true); assert.equal(data.has('migrated'), false);
  assert.equal(applied.scarto['p:1'].motivo, 'manuale'); assert.equal(context.MARKS.failed, true);
  fail = false; await vm.runInContext('loadMarks()', context);
  assert.equal(data.has('legacy'), false); assert.equal(data.get('migrated'), '1'); assert.equal(context.MARKS.failed, false);
});

await test('autosave reale: conserva testo digitato in attesa e serializza la modifica seguente', async () => {
  const page = appPage({ title: 'Review' });
  const code = slice(page, '  function save(id, retry)', '  function flushAll()');
  const S = { pending: { item: { esito: 'accetta', note: 'OLD', tags: [], rev: 0 } }, saved: {}, busy: {}, inflight: {}, errors: {}, state: {} };
  const responses = [], payloads = [], secondStarted = deferred(); let scheduled = 0;
  const context = vm.createContext({ S, Promise, Date, answerOf: (id) => S.saved[id] || { rev: 0 },
    isDirty: (id) => JSON.stringify([S.pending[id].note, S.pending[id].esito]) !== JSON.stringify([S.saved[id]?.note, S.saved[id]?.esito]),
    markStatus: () => {}, paintHeader: () => {}, paintDots: () => {}, schedule: () => { scheduled++; },
    fetch: (url, opts) => { payloads.push(JSON.parse(opts.body)); const d = deferred(); responses.push(d); if (responses.length === 2) secondStarted.resolve(); return d.promise; },
  });
  vm.runInContext(code, context);
  const first = vm.runInContext("save('item', false)", context);
  S.pending.item.note = 'NEW'; S.pending.item.rev = 0;
  const second = vm.runInContext("save('item', false)", context);
  assert.equal(payloads.length, 1, 'una sola richiesta in volo per scheda');
  responses[0].resolve({ status: 200, json: async () => ({ item: { ...payloads[0] } }) });
  await first; await secondStarted.promise;
  assert.equal(S.pending.item.note, 'NEW'); assert.equal(scheduled, 1);
  assert.equal(payloads[1].note, 'NEW'); assert.ok(payloads[1].rev > payloads[0].rev);
  responses[1].resolve({ status: 200, json: async () => ({ item: { ...payloads[1] } }) });
  await second;
  assert.equal(S.saved.item.note, 'NEW'); assert.equal(S.pending.item.note, 'NEW');
});

await test('Admin: password distinta obbligatoria anche per il ruolo proprietario', async () => {
  const cookie = (await makeSiteCookie('shared')).split(';')[0];
  const req = (headers = {}) => new Request('https://radar.test/api/admin', { headers: { Cookie: cookie, ...headers } });
  for (const ADMIN_PASSWORD of [undefined, 'shared']) {
    const access = await adminAccess(req(), { CHAT_PASSWORD: 'shared', ADMIN_PASSWORD });
    assert.equal(access.ok, false); assert.equal(access.status, 503);
  }
  const env = { CHAT_PASSWORD: 'shared', ADMIN_PASSWORD: 'separate' };
  assert.equal((await adminAccess(req(), env)).status, 403);
  assert.equal((await adminAccess(req({ 'X-Admin-Auth': 'separate' }), env)).ok, true);
});
