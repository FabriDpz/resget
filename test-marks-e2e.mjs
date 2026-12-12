// ---------------------------------------------------------------------------
// Collaudo HTTP end-to-end dei registri azioni (D33) su `wrangler pages dev`
// (porta 8789) + migrazione one-shot dal vecchio localStorage col browser.
//
//   node test-marks-e2e.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';

const BASE = process.env.CRM_BASE || 'http://127.0.0.1:8789';
const PASSWORD = process.env.CRM_PASSWORD || 'iolasotuno';
const RUN = Date.now().toString(36);

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (err) { failed++; console.error(`  FAIL ${name}\n       ${err.message}`); process.exitCode = 1; }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// Login: cookie firmato del gate.
const login = await fetch(`${BASE}/__login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: `password=${encodeURIComponent(PASSWORD)}`,
  redirect: 'manual',
});
assert(login.status === 303, `worker non pronto (login ${login.status}): npm run cf:dev`);
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const api = (body) => fetch(`${BASE}/api/marks`, {
  method: body ? 'POST' : 'GET',
  headers: { 'Content-Type': 'application/json', Cookie: cookie },
  body: body ? JSON.stringify(body) : undefined,
});

console.log('API e gate');
await test('senza cookie: 401 (il gate copre /api/marks)', async () => {
  const r = await fetch(`${BASE}/api/marks`);
  assert(r.status === 401, 'status=' + r.status);
});
await test('save + GET: la voce torna dal server', async () => {
  const k = `test${RUN}:1`;
  const s = await api({ op: 'save', kind: 'scarto', keys: [k], entry: { motivo: 'e2e', categorie: ['zona'], url: 'https://e2e.example/1' } });
  assert(s.ok, 'save fallita');
  const g = await (await api()).json();
  assert(g.registri.scarto[k]?.motivo === 'e2e', 'voce assente');
  await api({ op: 'delete', kind: 'scarto', keys: [k] });
});
await test('op ignota e kind ignoto: 400', async () => {
  assert((await api({ op: 'drop' })).status === 400, 'op drop accettata');
  assert((await api({ op: 'save', kind: 'admin', keys: ['p:1'], entry: {} })).status === 400, 'kind admin accettato');
});
await test('delete per URL rimuove anche id diversi', async () => {
  const k = `test${RUN}:2`;
  // URL confrontabile (D36): ≥2 segmenti di path, non un redirect generico.
  await api({ op: 'save', kind: 'visitato', keys: [k], entry: { url: `https://e2e.example/annunci/${RUN}` } });
  await api({ op: 'delete', kind: 'visitato', keys: [`altro${RUN}:9`], url: `https://e2e.example/annunci/${RUN}` });
  const g = await (await api()).json();
  assert(!g.registri.visitato[k], 'voce rimasta');
});

await test('origine agente preservata; delete con origine non tocca i manuali (D37)', async () => {
  const kA = `test${RUN}:ag`, kM = `test${RUN}:man`;
  await api({ op: 'save', kind: 'scarto', keys: [kA], entry: { motivo: 'nota agente', origine: 'agente', url: `https://e2e.example/annunci/${RUN}ag` } });
  await api({ op: 'save', kind: 'scarto', keys: [kM], entry: { motivo: 'mio', url: `https://e2e.example/annunci/${RUN}man` } });
  let g = await (await api()).json();
  assert(g.registri.scarto[kA]?.origine === 'agente', 'origine agente persa');
  assert(g.registri.scarto[kM]?.origine === 'manuale', 'default manuale errato');
  await api({ op: 'delete', kind: 'scarto', keys: [kA, kM], origine: 'agente' });
  g = await (await api()).json();
  assert(!g.registri.scarto[kA], 'agente rimasto');
  assert(g.registri.scarto[kM], 'manuale cancellato');
  await api({ op: 'delete', kind: 'scarto', keys: [kM] });
});

console.log('Migrazione one-shot dal localStorage (browser)');
await test('vecchie chiavi importate su D1, rimosse dal browser, non reimportate', async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const [name, value] = cookie.split('=');
  await ctx.addCookies([{ name, value, url: BASE }]);
  const page = await ctx.newPage();
  const legacyId = `legacy${RUN}`;
  await page.addInitScript((id) => {
    localStorage.setItem('radar-scarti', JSON.stringify({ [`wikicasa:${id}`]: { motivo: 'vecchio scarto locale', data: '2026-12-01', url: `https://legacy.example/${id}`, titolo: 'Legacy' } }));
    localStorage.removeItem('radar-marks-migrated');
  }, legacyId);
  await page.goto(`${BASE}/#/global/tutti`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
  await page.waitForTimeout(1500);
  const g = await (await api()).json();
  assert(g.registri.scarto[`wikicasa:${legacyId}`]?.motivo === 'vecchio scarto locale', 'legacy non importato');
  const ls = await page.evaluate(() => ({ old: localStorage.getItem('radar-scarti'), flag: localStorage.getItem('radar-marks-migrated') }));
  assert(ls.old === null, 'vecchia chiave non rimossa');
  assert(ls.flag === '1', 'flag migrazione assente');
  // Secondo giro: il flag evita reimport (ricreo la vecchia chiave a mano).
  await page.evaluate((id) => { localStorage.setItem('radar-scarti', JSON.stringify({ [`subito:${id}`]: { motivo: 'non deve migrare' } })); }, legacyId);
  await page.reload({ waitUntil: 'load', timeout: 180000 });
  await page.waitForTimeout(1500);
  const g2 = await (await api()).json();
  assert(!g2.registri.scarto[`subito:${legacyId}`], 'reimport nonostante il flag');
  await api({ op: 'delete', kind: 'scarto', keys: [`wikicasa:${legacyId}`] });
  await browser.close();
});

console.log(`\n${passed} verifiche superate, ${failed} fallite.`);
