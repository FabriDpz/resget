// Exercise the real Pages endpoint in an isolated project, using in-memory D1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { dbLike } from './core/crm-db.mjs';
import { packCatalog } from './core/catalog-codec.mjs';
async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-dup-api-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of ['functions/api/duplicates.js', 'core/dup-ai-jobs.mjs', 'core/dup-core.js', 'core/site-auth.mjs', 'core/published-data.mjs', 'core/catalog-codec.mjs']) {
    const dest = path.join(dir, f);fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(new URL('./' + f, import.meta.url), dest);
  }
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  const a = { id: 'target', portale: 'p', titolo: 'Bilocale Via delle Fonti 22', comune: 'Bologna', indirizzo: 'Via delle Fonti 22', prezzo: 149000, superficieMq: 60, camere: 1, piano: '2' };
  const b = { ...a, id: 'candidate', portale: 'q' };
  const data = { generatedAt: '2026-12-14T12:00:00Z', global: { ads: [a, b] }, portals: [{ id: 'p', ads: [a] }, { id: 'q', ads: [b] }] };
  fs.writeFileSync(path.join(dir, 'data.mjs'), 'export const RADAR_DATA=' + JSON.stringify(data));
  const api = await import(pathToFileURL(path.join(dir, 'functions/api/duplicates.js')));
  const sqlite = new DatabaseSync(':memory:');t.after(() => sqlite.close());
  sqlite.exec(fs.readFileSync(new URL('./migrations/0007_registry.sql', import.meta.url), 'utf8'));
  const env = { CRM_DB: dbLike(sqlite), DUP_WORKER_TOKEN: 'test-worker-secret', ASSETS: { fetch: async (req) => Response.json(
    new URL(req.url).pathname === '/catalog-manifest.json' ? { asset: '/catalog-00000000000000000000.json', datiOk: true } : packCatalog(data)) } };
  const post = (body, token = '') => api.onRequestPost({ env, request: new Request('https://radar.test/api/duplicates', { method: 'POST', headers: { 'X-Dup-Worker-Token': token }, body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  return { api, env, post, data };
}
await test('API: solo il processo autorizzato puo dichiarare disponibilita e completare giudizi', async (t) => {
  const { post, data } = await setup(t);
  const capabilities = { action: 'claim', providers: { openai: { available: true, model: 'default' } } };
  assert.equal((await post(capabilities)).status, 403);
  assert.equal((await post(capabilities, 'wrong')).status, 403);
  assert.equal((await post(capabilities, 'test-worker-secret')).status, 200);
  const started = await post({ action: 'start', key: 'p:target', stamp: data.generatedAt });
  assert.equal(started.status, 202);const pub = await started.json();assert.equal(pub.job.pairs, undefined);assert.equal(pub.job.claimId, undefined);
  const claimed = await post(capabilities, 'test-worker-secret'), { job } = await claimed.json();
  assert.equal(job.pairs.length, 1);assert.ok(job.claimId);
  assert.equal((await post({ action: 'complete', id: job.id, claimId: job.claimId, outputs: {} })).status, 403);
  assert.equal((await post({ action: 'complete', id: job.id, claimId: job.claimId, outputs: {} }, 'test-worker-secret')).status, 200);
});
await test('API: payload errati, grandezze e riferimenti fuori dal corpus rifiutati', async (t) => {
  const { post, data, api, env } = await setup(t);
  for (const body of ['null', '[]', '{', 'x'.repeat(60001)]) assert.ok((await post(body)).status >= 400);
  assert.equal((await post({ action: 'start', key: 'p:missing', stamp: data.generatedAt })).status, 409);
  const invalid = await api.onRequestGet({ env, request: new Request('https://radar.test/api/duplicates?id=bad') });assert.equal(invalid.status, 400);
  const missing = await api.onRequestGet({ env, request: new Request('https://radar.test/api/duplicates?id=' + 'a'.repeat(64)) });assert.equal(missing.status, 404);
});
