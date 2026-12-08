// Test offline della vision AI: nessuna rete, nessun Ollama, fetch mockato.
// La cache reale ai-cache.json NON viene toccata (nessuna chiamata a
// loadCache/saveCache: solo visionCacheKey, funzione pura).
//   node test-ai-vision.mjs
import assert from 'node:assert/strict';
import { aiVisionJson, aiJson, visionCacheKey, chatUrl } from './core/ai.mjs';
import { loadAiConfig, VISION_MODELS } from './core/ai-config.mjs';

let ok = 0, ko = 0;
const check = async (name, fn) => {
  try { await fn(); ok++; console.log(`  OK   ${name}`); }
  catch (e) { ko++; console.log(`  FAIL ${name}: ${e.message}`); }
};

const realFetch = global.fetch;
const cfg = loadAiConfig({ provider: 'ollama', model: VISION_MODELS[0] });
const IMG_URL = 'https://example.com/foto1.jpg';
const IMG_URL2 = 'https://example.com/foto2.jpg';
const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

const imgResp = () => ({
  ok: true, status: 200,
  headers: new Headers({ 'content-type': 'image/jpeg' }),
  arrayBuffer: async () => PNG_BYTES.buffer,
});
const chatResp = (content, usage = { prompt_tokens: 10, completion_tokens: 5 }) => ({
  ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content } }], usage }),
  text: async () => content,
});

// Mock fetch: mappa URL → risposta; cattura le chiamate chat per ispezione.
function mockFetch(routes) {
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const r = routes[String(url)];
    if (!r) return { ok: false, status: 404, text: async () => 'not found', headers: new Headers() };
    return typeof r === 'function' ? r() : r;
  };
  return calls;
}

console.log('— aiVisionJson: download + chiamata multipart —');

await check('(a) immagine ok + JSON valido → ok:true e data', async () => {
  const calls = mockFetch({
    [IMG_URL]: imgResp(),
    [chatUrl(cfg)]: chatResp('{"datato":true,"confidence":0.9,"evidenza":"cucina anni 70"}'),
  });
  const r = await aiVisionJson(cfg, 'SYSTEM', 'testo utente', [IMG_URL]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { datato: true, confidence: 0.9, evidenza: 'cucina anni 70' });
  assert.deepEqual(r.usage, { prompt_tokens: 10, completion_tokens: 5 });
  assert.deepEqual(r.imagesUsed, [IMG_URL]);
  // Ispezione del body multipart inviato al modello.
  const chat = calls.find((c) => c.url === chatUrl(cfg));
  const body = JSON.parse(chat.opts.body);
  assert.equal(body.temperature, 0);
  assert.equal(body.max_tokens, 220);
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.equal(body.reasoning_effort, 'none'); // provider ollama
  const content = body.messages[1].content;
  assert.equal(Array.isArray(content), true);
  assert.deepEqual(content[0], { type: 'text', text: 'testo utente' });
  assert.equal(content[1].type, 'image_url');
  assert.match(content[1].image_url.url, /^data:image\/jpeg;base64,/);
});

await check('(b) immagine 404 saltata, le altre passano', async () => {
  mockFetch({
    [IMG_URL]: { ok: false, status: 404, text: async () => '', headers: new Headers() },
    [IMG_URL2]: imgResp(),
    [chatUrl(cfg)]: chatResp('{"datato":false,"confidence":0.8,"evidenza":"finiture moderne"}'),
  });
  const r = await aiVisionJson(cfg, 'S', 'u', [IMG_URL, IMG_URL2]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.imagesUsed, [IMG_URL2]);
});

await check('content-type non immagine rifiutato', async () => {
  mockFetch({
    [IMG_URL]: { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }), arrayBuffer: async () => PNG_BYTES.buffer },
  });
  const r = await aiVisionJson(cfg, 'S', 'u', [IMG_URL]);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'nessuna immagine scaricabile');
});

await check('immagine > 2MB rifiutata', async () => {
  const big = new Uint8Array(2 * 1024 * 1024 + 1);
  mockFetch({
    [IMG_URL]: { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/png' }), arrayBuffer: async () => big.buffer },
  });
  const r = await aiVisionJson(cfg, 'S', 'u', [IMG_URL]);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'nessuna immagine scaricabile');
});

await check('(c) tutte le immagini fallite → ok:false, nessuna chiamata chat', async () => {
  const calls = mockFetch({});
  const r = await aiVisionJson(cfg, 'S', 'u', [IMG_URL, IMG_URL2]);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'nessuna immagine scaricabile');
  assert.equal(calls.some((c) => c.url === chatUrl(cfg)), false);
});

await check('(d) risposta non-JSON → ok:false', async () => {
  mockFetch({
    [IMG_URL]: imgResp(),
    [chatUrl(cfg)]: chatResp('non sono json, mi dispiace'),
  });
  const r = await aiVisionJson(cfg, 'S', 'u', [IMG_URL]);
  assert.equal(r.ok, false);
  assert.match(r.error, /JSON non valido/);
});

await check('maxImages limita le immagini scaricate', async () => {
  const calls = mockFetch({
    [IMG_URL]: imgResp(),
    [IMG_URL2]: imgResp(),
    [chatUrl(cfg)]: chatResp('{"datato":null,"confidence":0.2,"evidenza":"solo esterni"}'),
  });
  const r = await aiVisionJson(cfg, 'S', 'u', [IMG_URL, IMG_URL2], { maxImages: 1 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.imagesUsed, [IMG_URL]);
  assert.equal(calls.filter((c) => c.url.startsWith('https://example.com/')).length, 1);
});

await check('HTTP errore dal modello → ok:false, mai throw', async () => {
  mockFetch({
    [IMG_URL]: imgResp(),
    [chatUrl(cfg)]: { ok: false, status: 500, text: async () => 'boom', headers: new Headers() },
  });
  const r = await aiVisionJson(cfg, 'S', 'u', [IMG_URL]);
  assert.equal(r.ok, false);
  assert.match(r.error, /HTTP 500/);
});

console.log('— visionCacheKey: stabile e sensibile ai parametri —');
const ad = { portale: 'subito', id: '123', titolo: 'T', descrizione: 'D' };
const base = () => visionCacheKey(ad, [IMG_URL], 'datato', 'qwen2.5vl:7b', 'ollama', 'SYSTEM');

await check('(e) stabile a parità di input', async () => {
  assert.equal(base(), base());
});
await check('cambia se cambiano gli URL', async () => {
  assert.notEqual(base(), visionCacheKey(ad, [IMG_URL2], 'datato', 'qwen2.5vl:7b', 'ollama', 'SYSTEM'));
});
await check('cambia se cambia il modello', async () => {
  assert.notEqual(base(), visionCacheKey(ad, [IMG_URL], 'datato', 'llava:7b', 'ollama', 'SYSTEM'));
});
await check('cambia se cambia il system', async () => {
  assert.notEqual(base(), visionCacheKey(ad, [IMG_URL], 'datato', 'qwen2.5vl:7b', 'ollama', 'ALTRO SYSTEM'));
});
await check('cambia con provider/task/annuncio', async () => {
  assert.notEqual(base(), visionCacheKey(ad, [IMG_URL], 'datato', 'qwen2.5vl:7b', 'deepseek', 'SYSTEM'));
  assert.notEqual(base(), visionCacheKey(ad, [IMG_URL], 'altro', 'qwen2.5vl:7b', 'ollama', 'SYSTEM'));
  assert.notEqual(base(), visionCacheKey({ ...ad, id: '999' }, [IMG_URL], 'datato', 'qwen2.5vl:7b', 'ollama', 'SYSTEM'));
});

console.log('— VISION_MODELS e config —');
await check('VISION_MODELS suggeriti esportati', async () => {
  // qwen3.5:4b è il default (installato, vision verificata live 08/12/2026).
  assert.deepEqual(VISION_MODELS, ['qwen3.5:4b', 'qwen2.5vl:7b', 'llava:7b', 'minicpm-v']);
});
await check('loadAiConfig accetta i modelli vision con ollama', async () => {
  for (const m of VISION_MODELS) {
    const c = loadAiConfig({ provider: 'ollama', model: m });
    assert.equal(c.model, m);
    assert.equal(c.enabled, true);
  }
});

console.log('— Regressione: aiJson esistente invariato —');
await check('(f) aiJson mock: contratto {ok,data,usage} invariato', async () => {
  const calls = mockFetch({
    [chatUrl(cfg)]: chatResp('{"privato":true,"confidence":0.95}'),
  });
  const r = await aiJson(cfg, 'SYSTEM', 'utente');
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { privato: true, confidence: 0.95 });
  const body = JSON.parse(calls[0].opts.body);
  // user content resta una stringa semplice, non multipart.
  assert.equal(typeof body.messages[1].content, 'string');
  assert.equal(body.messages[1].content, 'utente');
  assert.equal(body.reasoning_effort, 'none');
});

global.fetch = realFetch;
console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko ? 1 : 0);