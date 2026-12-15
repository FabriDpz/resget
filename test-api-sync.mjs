// Client reale in VM: rete, timer e localStorage controllati, nessuna attesa reale.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src = fs.readFileSync('site-src/app.js', 'utf8');
const slice = (start, end) => { const a = src.indexOf(start), b = src.indexOf(end, a); assert.ok(a >= 0 && b > a); return src.slice(a, b); };
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const response = (status = 200, body = { ok: true }) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
function client(fetchImpl, storage = new Map(), protocol = 'https:') {
  const timers = new Map(); let timerId = 0, reloads = 0;
  const banner = { innerHTML: '', classList: { toggle() {} } };
  const login = { disabled: false, listeners: {}, classList: { toggle() {}, remove() {} }, setAttribute() {}, removeAttribute() {},
    addEventListener(type, cb) { this.listeners[type] = cb; } };
  const retry = { addEventListener() {} };
  const context = vm.createContext({ Promise, AbortController, setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; }, clearTimeout: (id) => timers.delete(id),
    fetch: fetchImpl, location: { protocol, reload: () => { reloads++; } },
    localStorage: { getItem: (k) => storage.get(k) || null, setItem: (k, v) => storage.set(k, v) },
    $: (q) => q === '#marks-sync' ? banner : q === '#marks-login' && banner.innerHTML.includes('id="marks-login"') ? login : q === '#marks-retry' && banner.innerHTML.includes('id="marks-retry"') ? retry : null,
    esc: (s) => String(s), loadMarks: async () => {}, loadPipeline: async () => {}, render: () => {}, pipeCacheSave: () => {}, pipeCacheLoad: () => null,
    invalidaDerivazioni: () => {},
  });
  vm.runInContext([
    slice('  const API_TIMEOUT_MS =', '  // ------------------------------------------------- registri azioni'),
    'const MARKS = { loaded: false, failed: false, queue: Promise.resolve() }; let PIPE = { loaded: false, failed: false, byKey: {}, queue: Promise.resolve() };',
    slice('  const OUTBOX_LS =', "  window.addEventListener('online'"),
    slice('  function marksBanner()', '  // Riprova:'),
    slice('  function pipeFetch(', '  // Cache locale di sola lettura'),
    slice('  const pipeRifiuto =', '  async function loadPipeline('),
    'globalThis.api = { apiFetch, marksFetch, pipeFetch, marksPush, pipePush, outboxRead, outboxRetry, marksBanner, syncMessage, syncLogin, SYNC, MARKS, PIPE };',
  ].join('\n'), context);
  return { api: context.api, context, storage, timers, banner, login, reloads: () => reloads,
    expire() { const [id, timer] = timers.entries().next().value || []; assert.ok(timer, 'timer attivo'); timers.delete(id); timer.fn(); } };
}
const operation = (kind = 'preferito') => ({ op: 'save', kind, keys: ['p:1'], entry: {} });

await test('successo: credenziali same-origin, signal, body e timer ripulito', async () => {
  let options;
  const c = client(async (url, opts) => { assert.equal(url, '/api/marks'); options = opts; return response(200, { ok: true, keys: ['p:1'] }); });
  const res = await c.api.marksFetch('', { method: 'POST', body: '{}' });
  assert.equal(res.ok, true); assert.equal(res.body.ok, true); assert.equal(options.credentials, 'same-origin');
  assert.equal(options.method, 'POST'); assert.equal(options.signal.aborted, false); assert.equal(c.timers.size, 0);
});

await test('fetch sospesa: timeout a 15 secondi e abort della richiesta', async () => {
  let signal;
  const c = client((url, opts) => { signal = opts.signal; return new Promise(() => {}); });
  const pending = c.api.marksFetch('');
  assert.equal([...c.timers.values()][0].ms, 15000);
  c.expire(); const res = await pending;
  assert.equal(res.errorKind, 'timeout'); assert.equal(res.status, 0); assert.equal(signal.aborted, true);
  assert.match(c.api.syncMessage(), /15 secondi/); assert.equal(c.timers.size, 0);
});

await test('anche la lettura del JSON rientra nel tempo massimo', async () => {
  const reading = deferred(); let signal;
  const c = client(async (url, opts) => { signal = opts.signal; return { status: 200, ok: true, json: () => { reading.resolve(); return new Promise(() => {}); } }; });
  const pending = c.api.pipeFetch(''); await reading.promise;
  c.expire(); const res = await pending;
  assert.equal(res.errorKind, 'timeout'); assert.equal(signal.aborted, true); assert.equal(c.timers.size, 0);
});

await test('errore di rete e risposta non JSON distinti dal timeout', async () => {
  const offline = client(async () => { throw TypeError('network'); });
  assert.equal((await offline.api.marksFetch('')).errorKind, 'network');
  assert.match(offline.api.syncMessage(), /Connessione non disponibile/); assert.equal(offline.timers.size, 0);
  const malformed = client(async () => ({ status: 200, ok: true, json: async () => { throw SyntaxError('HTML'); } }));
  assert.equal((await malformed.api.marksFetch('')).errorKind, 'response'); assert.equal(malformed.timers.size, 0);
});

await test('401 riconosciuto senza leggere il corpo: niente altre richieste prima del login', async () => {
  let calls = 0, bodyRead = false;
  const c = client(async () => { calls++; return { status: 401, ok: false, json: () => { bodyRead = true; return new Promise(() => {}); } }; });
  const res = await c.api.marksFetch('');
  assert.equal(res.status, 401); assert.equal(res.errorKind, 'auth'); assert.equal(bodyRead, false); assert.equal(c.api.SYNC.authRequired, true);
  assert.equal((await c.api.pipeFetch('')).status, 401); assert.equal(calls, 1); assert.equal(c.timers.size, 0);
  c.api.marksBanner();
  assert.match(c.banner.innerHTML, /Sessione scaduta/); assert.match(c.banner.innerHTML, /Accedi di nuovo/);
  assert.doesNotMatch(c.banner.innerHTML, /offline|ritorno della rete|id="marks-retry"/);
  assert.equal(typeof c.login.listeners.click, 'function');
});

await test('HTTP 403 non viene scambiato per sessione scaduta', async () => {
  const c = client(async () => response(403, { error: 'Non autorizzato' }));
  const res = await c.api.pipeFetch('');
  assert.equal(res.status, 403); assert.equal(res.errorKind, 'http'); assert.equal(c.api.SYNC.authRequired, false); assert.equal(res.body.error, 'Non autorizzato');
});

await test('un successo concorrente non cancella il 401 ricevuto da un’altra API', async () => {
  const release = deferred(), started = deferred();
  const c = client(async (url) => { if (url === '/api/pipeline') { started.resolve(); return release.promise; } return response(401); });
  const success = c.api.pipeFetch(''); await started.promise;
  await c.api.marksFetch(''); release.resolve(response()); await success;
  assert.equal(c.api.SYNC.authRequired, true); assert.match(c.api.syncMessage(), /Sessione scaduta/);
});

await test('salvataggio scaduto e successivi marks/pipeline conservati in outbox, nessun replay automatico', async () => {
  let calls = 0;
  const c = client(async () => { calls++; return response(401); });
  await c.api.marksPush(operation());
  await c.api.pipePush({ op: 'save', keys: ['p:1'], v: { fase: 'contattato' } });
  await c.api.marksPush({ op: 'delete', kind: 'preferito', keys: ['p:1'] });
  assert.equal(calls, 1); assert.equal(c.api.outboxRead().length, 3);
  const before = c.storage.get('radar-outbox');
  await c.api.outboxRetry();
  assert.equal(calls, 1); assert.equal(c.storage.get('radar-outbox'), before);
});

await test('timeout sblocca la coda e il replay successivo mantiene l’ordine', async () => {
  const started = deferred(); let calls = 0;
  const storage = new Map();
  const c = client(() => { calls++; started.resolve(); return new Promise(() => {}); }, storage);
  const pending = c.api.marksPush(operation()); await started.promise; c.expire();
  assert.equal((await pending).errorKind, 'timeout');
  await c.api.marksPush({ op: 'delete', kind: 'preferito', keys: ['p:1'] });
  assert.equal(calls, 1); assert.equal(c.api.outboxRead().length, 2);
  const sent = [];
  const recovered = client(async (url, opts) => { sent.push(JSON.parse(opts.body).op); return response(); }, storage);
  await recovered.api.outboxRetry();
  assert.deepEqual(sent, ['save', 'delete']); assert.equal(recovered.api.outboxRead().length, 0);
});

await test('dopo il nuovo login vengono riprese anche le azioni sospese per 401', async () => {
  const storage = new Map();
  const expired = client(async () => response(401), storage);
  await expired.api.marksPush(operation());
  const recovered = client(async () => response(), storage);
  await recovered.api.outboxRetry();
  assert.equal(recovered.api.outboxRead().length, 0); assert.equal(recovered.api.SYNC.authRequired, false);
});

await test('login attende entrambe le code, incluse azioni accodate durante l’attesa', async () => {
  const c = client(async () => response());
  const marks = deferred(), pipeline = deferred(), extra = deferred();
  c.api.MARKS.queue = marks.promise; c.api.PIPE.queue = pipeline.promise;
  c.api.SYNC.authRequired = true; c.api.marksBanner();
  const login = c.api.syncLogin();
  assert.equal(c.login.disabled, true);
  assert.equal(c.reloads(), 0);
  c.api.MARKS.queue = marks.promise.then(() => extra.promise);
  marks.resolve(); pipeline.resolve();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(c.reloads(), 0); extra.resolve(); await login;
  assert.equal(c.reloads(), 1);
});

await test('401 su lettura conserva cache e registri, senza applicare registri vuoti', async () => {
  const c = client(async () => response(401)); let applied = 0;
  c.context.applyRegistri = () => { applied++; };
  vm.runInContext(slice('  async function loadMarks()', '  const isScartato ='), c.context);
  await vm.runInContext('loadMarks()', c.context);
  assert.equal(applied, 0); assert.equal(c.api.MARKS.failed, true);
  c.api.PIPE.byKey['p:1'] = { fase: 'contattato' };
  vm.runInContext(slice('  async function loadPipeline()', '  // Entry pipeline'), c.context);
  await vm.runInContext('loadPipeline()', c.context);
  assert.equal(c.api.PIPE.byKey['p:1'].fase, 'contattato'); assert.equal(c.api.PIPE.failed, true);
});

await test('file:// mantiene il comportamento statico e non tenta richieste', async () => {
  const c = client(() => { throw Error('fetch non prevista'); }, new Map(), 'file:');
  assert.equal((await c.api.marksFetch('')).errorKind, 'static');
  assert.equal((await c.api.pipeFetch('')).errorKind, 'static'); assert.equal(c.timers.size, 0);
});
