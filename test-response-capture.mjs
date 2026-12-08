// Test cattura passiva response JSON (core/response-capture.mjs).
// Mock di page = EventEmitter; nessuna rete, nessun browser.
// Uso: node test-response-capture.mjs

import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import { attachResponseCapture } from './core/response-capture.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`✅ ${name}`); };
const tick = () => new Promise((r) => setImmediate(r));

function mockPage() {
  const ee = new EventEmitter();
  ee.off = ee.removeListener.bind(ee);
  return ee;
}
function mockResponse(url, { contentType = 'application/json', body = { ok: true }, jsonThrows = false } = {}) {
  return {
    url: () => url,
    headers: () => ({ 'content-type': contentType }),
    json: async () => { if (jsonThrows) throw new Error('body non disponibile'); return body; },
  };
}

await ok('filtro urlPattern: solo gli URL che matchano vengono catturati', async () => {
  const page = mockPage();
  const cap = attachResponseCapture(page, { urlPattern: /api|graphql/i });
  page.emit('response', mockResponse('https://x.it/api/list', { body: { a: 1 } }));
  page.emit('response', mockResponse('https://x.it/static/app.js'));
  page.emit('response', mockResponse('https://x.it/graphql', { body: { b: 2 } }));
  await tick();
  assert.equal(cap.entries.length, 2);
  assert.deepEqual(cap.entries.map((e) => e.body), [{ a: 1 }, { b: 2 }]);
  assert.ok(cap.entries.every((e) => typeof e.at === 'number' && e.url));
  cap.stop();
});

await ok('filtro content-type: solo JSON (anche application/problem+json, charset)', async () => {
  const page = mockPage();
  const cap = attachResponseCapture(page, { urlPattern: /api/i });
  page.emit('response', mockResponse('https://x.it/api/a', { contentType: 'text/html' }));
  page.emit('response', mockResponse('https://x.it/api/b', { contentType: 'application/json; charset=utf-8', body: { j: 1 } }));
  page.emit('response', mockResponse('https://x.it/api/c', { contentType: 'application/problem+json', body: { j: 2 } }));
  page.emit('response', mockResponse('https://x.it/api/d', { contentType: '' }));
  await tick();
  assert.deepEqual(cap.entries.map((e) => e.body), [{ j: 1 }, { j: 2 }]);
  cap.stop();
});

await ok('bounded size: maxEntries scarta i più vecchi', async () => {
  const page = mockPage();
  const cap = attachResponseCapture(page, { urlPattern: /api/i, maxEntries: 3 });
  for (let i = 0; i < 6; i++) {
    page.emit('response', mockResponse(`https://x.it/api/${i}`, { body: { i } }));
    await tick(); // ordine deterministico
  }
  assert.equal(cap.entries.length, 3);
  assert.deepEqual(cap.entries.map((e) => e.body.i), [3, 4, 5]);
  cap.stop();
});

await ok('errori json assorbiti: response.json() che throw non rompe né cattura', async () => {
  const page = mockPage();
  const cap = attachResponseCapture(page, { urlPattern: /api/i });
  page.emit('response', mockResponse('https://x.it/api/bad', { jsonThrows: true }));
  page.emit('response', mockResponse('https://x.it/api/good', { body: { g: 1 } }));
  // response malformata: url() che throw
  page.emit('response', { url: () => { throw new Error('page closed'); }, headers: () => ({}), json: async () => ({}) });
  await tick();
  assert.equal(cap.entries.length, 1);
  assert.deepEqual(cap.entries[0].body, { g: 1 });
  cap.stop();
});

await ok('stop() rimuove il listener e è idempotente', async () => {
  const page = mockPage();
  const cap = attachResponseCapture(page, { urlPattern: /api/i });
  page.emit('response', mockResponse('https://x.it/api/1'));
  await tick();
  assert.equal(cap.entries.length, 1);
  assert.equal(page.listenerCount('response'), 1);
  cap.stop();
  cap.stop(); // idempotente
  assert.equal(page.listenerCount('response'), 0);
  page.emit('response', mockResponse('https://x.it/api/2'));
  await tick();
  assert.equal(cap.entries.length, 1); // nessuna cattura dopo stop
});

await ok('pattern con flag g non è stateful (match ripetuti sullo stesso URL)', async () => {
  const page = mockPage();
  const cap = attachResponseCapture(page, { urlPattern: /api/gi });
  page.emit('response', mockResponse('https://x.it/api/x', { body: { k: 1 } }));
  await tick();
  page.emit('response', mockResponse('https://x.it/api/x', { body: { k: 2 } }));
  await tick();
  assert.equal(cap.entries.length, 2);
  cap.stop();
});

console.log(`\n${n} test passati ✅`);