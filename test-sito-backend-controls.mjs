// Delayed backend responses for every application area; all APIs are mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import { chromium } from 'playwright';
import { parseSiteData } from './core/site-validation.mjs';
import { appPage, introPage } from './core/crm-page.mjs';
import { loginPageHtml } from './core/site-auth.mjs';

const root = import.meta.dirname;
const data = parseSiteData(fs.readFileSync('site/data.js', 'utf8'));
data.global.ads = data.global.ads.filter((a) => a.comune === 'Bologna' && a.esito === 'Selezionato').slice(0, 6);
const keys = new Set(data.global.ads.map((a) => a.portale + ':' + a.id));
data.portals.forEach((p) => { p.ads = p.ads.filter((a) => keys.has(a.portale + ':' + a.id)); });
if (data.colli) data.colli.ads = [];
const agentHtml = appPage({ title: 'Test' });
const introHtml = introPage({ title: 'Test', count: 1, expiresAt: Date.now() + 3600000 });
const loginHtml = loginPageHtml();
for (const html of [agentHtml, introHtml, loginHtml]) {
  for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
}
const server = http.createServer((request, response) => {
  const asset = new URL(request.url, 'http://localhost').pathname;
  if (asset === '/valutazione') { response.setHeader('Content-Type', 'text/html'); response.end(agentHtml); return; }
  if (asset.startsWith('/v/')) { response.setHeader('Content-Type', 'text/html'); response.end(introHtml); return; }
  if (asset === '/test-login') { response.setHeader('Content-Type', 'text/html'); response.end(loginHtml); return; }
  if (/^\/(?:data|catalog-[a-f0-9]+)\.js$/.test(asset)) { response.setHeader('Content-Type', 'text/javascript'); response.end('window.RADAR_DATA=' + JSON.stringify(data)); return; }
  if (asset.startsWith('/api/') || asset.startsWith('/agent-api/')) { response.writeHead(500).end('Unmocked API'); return; }
  const name = asset === '/' ? 'index.html' : asset.slice(1);
  const file = path.resolve(root, ['scarti-identita.js', 'reason-codes-core.js'].includes(name) ? 'core' : ['app.js', 'style.css'].includes(name) ? 'site-src' : 'site', name);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { response.writeHead(404).end(); return; }
  response.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
  response.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch();
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

async function fixture(location = '/#/global/tutti') {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('dialog', (dialog) => dialog.accept());
  const errors = [], calls = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let gate;
  let settings = { snapshotRetention: 2 };
  const agentState = { requestId: 'req1', expiresAt: Date.now() + 3600000, tally: { accetta: 0, scarta: 0, mancanti: 1 },
    items: [{ id: 'item1', title: 'Immobile di prova', url: 'https://example.test/annunci/1', esito: null, note: '', tags: [], rev: 0 }] };
  await page.route('**/*', async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/agent-api/') && url.pathname !== '/__login') return route.continue();
    const body = request.method() === 'POST' && request.headers()['content-type']?.includes('json') ? request.postDataJSON() : {};
    const call = { url, method: request.method(), body };
    calls.push(call);
    let status = 200;
    if (gate?.predicate(call)) {
      const current = gate; gate = null;
      current.started.resolve();
      status = (await current.release.promise)?.status || 200;
    }
    const json = (value) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (url.pathname === '/__login') return route.fulfill({ contentType: 'text/html', body: loginHtml });
    if (url.pathname === '/api/marks') return json({ ok: true, registri: { scarto: {}, preferito: {}, visitato: {}, accettato: {} } });
    if (url.pathname === '/api/pipeline') return json({ ok: true, pipeline: {} });
    if (url.pathname === '/api/chat/status') return json({ enabled: true });
    if (url.pathname === '/api/chat') return json({ action: 'answer', commento: 'Risposta', rows: [] });
    if (url.pathname === '/api/duplicates') {
      if (request.method() === 'POST') return json({ job: { id: 'job1', state: 'running', pairCount: 0 } });
      if (url.searchParams.has('id')) return json({ job: { id: 'job1', state: 'done', pairCount: 0, result: [] } });
      return json({ providers: [] });
    }
    if (url.pathname.startsWith('/api/crm')) {
      if (request.method() === 'POST') return json({ ok: true, id: 'req1', url: 'https://example.test/v/test', count: 1 });
      if (url.pathname.endsWith('/requests/req1')) return json({ request: { id: 'req1', title: 'Test' }, items: [], tally: {} });
      return json({ requests: [{ id: 'req1', title: 'Test', itemCount: 1, total: { mancanti: 1 }, createdAt: Date.now(), expiresAt: Date.now() + 3600000 }] });
    }
    if (url.pathname === '/api/admin-local/bundle' || url.searchParams.get('view')?.startsWith('dump-')) return route.fulfill({ status, contentType: 'application/octet-stream', body: 'test backup' });
    if (url.pathname === '/api/admin') {
      if (body.op === 'settings') Object.assign(settings, body.patch);
      const view = url.searchParams.get('view');
      if (view === 'accesso') return json({ operatore: 'proprietario', ammessi: ['proprietario'] });
      if (view === 'settings') return json({ defaults: { snapshotRetention: 2 }, settings });
      if (view === 'filters-learned') return json({ regole: [{ id: 'rule1', stato: 'attiva', pattern: 'test', evidenze: [] }] });
      return json({ ok: true, runs: [], jobs: [], tabelle: [], rimossi: [] });
    }
    if (url.pathname === '/agent-api/state') return json(agentState);
    if (url.pathname === '/agent-api/answer') {
      agentState.items[0] = { ...agentState.items[0], ...body };
      agentState.tally = { accetta: body.esito === 'accetta' ? 1 : 0, scarta: body.esito === 'scarta' ? 1 : 0, mancanti: body.esito ? 0 : 1 };
      return json({ item: body, tally: agentState.tally });
    }
    return json({ ok: true });
  });
  await page.goto(base + location, { waitUntil: 'domcontentloaded' });
  const hold = (predicate) => (gate = { predicate, started: deferred(), release: deferred() });
  async function check(selector, predicate, result) {
    const pending = hold(predicate);
    const button = page.locator(selector).first();
    await button.click({ noWaitAfter: true });
    await pending.started.promise;
    await page.waitForFunction((s) => document.querySelector(s)?.getAttribute('aria-busy') === 'true', selector);
    assert.equal(await button.evaluate((b) => getComputedStyle(b, '::before').animationName), 'button-progress');
    const n = calls.filter(predicate).length;
    await button.dispatchEvent('click');
    assert.equal(calls.filter(predicate).length, n, 'no duplicate backend request');
    pending.release.resolve(result);
    await page.waitForFunction((s) => !document.querySelector(s)?.hasAttribute('aria-busy'), selector);
  }
  return { page, context, errors, calls, hold, check };
}

try {
  await test('Admin: refresh, snapshot, impostazioni, regole e download mantengono il progress fino alla risposta', async () => {
    const f = await fixture('/#/global/admin');
    try {
      await f.page.locator('#adm-set-save').waitFor();
      const admin = (view) => (c) => c.url.pathname === '/api/admin' && c.url.searchParams.get('view') === view;
      await f.check('#adm-cru-refresh', admin('cruscotto'));
      await f.check('#adm-sync-refresh', admin('sync'));
      await f.check('#adm-fl-refresh', admin('filters-learned'));
      await f.check('#adm-snapshot', (c) => c.body.op === 'snapshot');
      await f.page.locator('[data-adm-set="snapshotRetention"]').fill('3');
      await f.check('#adm-set-save', (c) => c.body.op === 'settings');
      const flGate = f.hold((c) => c.body.op === 'filters-learned');
      await f.page.locator('[data-fl-act="revoca"]').click({ noWaitAfter: true });
      await f.page.locator('#conf-modal [data-conf-scelta]').click({ noWaitAfter: true });
      await flGate.started.promise;
      assert.equal(await f.page.locator('[data-fl-act="revoca"]').getAttribute('aria-busy'), 'true');
      assert.equal(await f.page.locator('[data-fl-act="revoca"]').evaluate((b) => getComputedStyle(b, '::before').animationName), 'button-progress');
      flGate.release.resolve();
      await f.page.waitForFunction(() => {
        const b = document.querySelector('[data-fl-act="revoca"]');
        return b && !b.hasAttribute('aria-busy');
      });
      await f.check('[data-backend-download="radar-backup.sql"]', admin('dump-sql'));
      await f.check('[data-backend-download="radar-backup.json"]', admin('dump-json'));
      await f.check('#adm-bundle', (c) => c.url.pathname === '/api/admin-local/bundle');
      await f.check('#adm-snapshot', (c) => c.body.op === 'snapshot', { status: 500 });
      assert.equal(await f.page.locator('#adm-snapshot').isDisabled(), false);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  await test('Valutazioni: aggiornamento, apertura richiesta, riemissione e revoca hanno progress e protezione doppio invio', async () => {
    const f = await fixture('/#/global/valutazioni');
    try {
      await f.page.locator('#crm-refresh').waitFor();
      await f.check('#crm-refresh', (c) => c.url.pathname === '/api/crm/requests');
      await f.check('[data-req="req1"]', (c) => c.url.pathname === '/api/crm/requests/req1');
      await f.check('#crm-d-revoke', (c) => c.url.pathname.endsWith('/revoke'));
      await f.page.locator('[data-req="req1"]').click();
      await f.check('#crm-d-reissue', (c) => c.url.pathname.endsWith('/reissue'));
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  await test('Duplicati: progress persiste nei ridisegni e durante il job AI', async () => {
    const f = await fixture();
    try {
      await f.page.locator('#tbl tr.row').first().locator('td:not(.svc)').first().click();
      await f.check('[data-dup-check]', (c) => c.url.pathname === '/api/duplicates' && c.method === 'GET');
      await f.check('#dup-refresh', (c) => c.url.pathname === '/api/duplicates' && c.method === 'GET');
      await f.check('#dup-ai-start', (c) => c.body.action === 'start');
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  await test('Duplicati: chiusura durante il caricamento non blocca la verifica successiva', async () => {
    const f = await fixture();
    try {
      await f.page.locator('#tbl tr.row').first().locator('td:not(.svc)').first().click();
      const first = f.hold((c) => c.url.pathname === '/api/duplicates');
      await f.page.locator('[data-dup-check]').first().click({ noWaitAfter: true });
      await first.started.promise;
      await f.page.locator('#dup-close').click();
      first.release.resolve();
      await f.page.waitForFunction(() => !document.querySelector('[data-dup-check][aria-busy]'));
      await f.check('#tbl [data-dup-check]', (c) => c.url.pathname === '/api/duplicates' && c.method === 'GET');
      await f.page.locator('#dup-refresh').waitFor();
      assert.equal(await f.page.locator('#dup-refresh').isDisabled(), false);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  await test('Chat: anello durante la risposta; Stop resta utilizzabile', async () => {
    const f = await fixture();
    try {
      await f.page.locator('#btn-chat').click();
      await f.page.locator('#chat-input').fill('Cerca un appartamento');
      const pending = f.hold((c) => c.url.pathname === '/api/chat');
      await f.page.locator('#chat-send').click();
      await pending.started.promise;
      assert.equal(await f.page.locator('#chat-send').getAttribute('aria-busy'), 'true');
      assert.equal(await f.page.locator('#chat-send').isEnabled(), true);
      await f.page.locator('#chat-send').click();
      pending.release.resolve();
      await f.page.waitForFunction(() => !document.querySelector('#chat-send').hasAttribute('aria-busy'));
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  await test('Accesso e valutatore: progress su login, attivazione, scelta, categoria e conclusione', async () => {
    const f = await fixture('/test-login');
    try {
      await f.page.locator('#pw').fill('test');
      const loginState = deferred();
      await f.page.exposeFunction('captureLoginProgress', (value) => loginState.resolve(value));
      await f.page.evaluate(() => document.querySelector('form').addEventListener('submit', () => {
        const button = document.querySelector('button[type="submit"]');
        window.captureLoginProgress({ busy: button.getAttribute('aria-busy'), disabled: button.disabled });
      }));
      const login = f.hold((c) => c.url.pathname === '/__login');
      await f.page.locator('button[type="submit"]').click({ noWaitAfter: true });
      assert.deepEqual(await loginState.promise, { busy: 'true', disabled: true });
      await login.started.promise;
      login.release.resolve();
      await f.page.waitForURL(base + '/__login');
      await f.page.goto(base + '/v/testtoken');
      await f.check('#start', (c) => c.url.pathname === '/agent-api/redeem');
      await f.page.locator('#btn-scarta').waitFor();
      await f.check('#btn-scarta', (c) => c.url.pathname === '/agent-api/answer');
      await f.check('#tags [data-tag="altro"]', (c) => c.url.pathname === '/agent-api/answer');
      await f.page.locator('#sum').click();
      await f.check('#close', (c) => c.url.pathname === '/agent-api/close');
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  await test('Sidebar: anche le viste che caricano dati dal backend indicano l’attesa', async () => {
    const f = await fixture();
    try {
      await f.page.locator('#tbl tr.row').first().waitFor();
      await f.check('.nav-item[data-portal="global"][data-view="valutazioni"]', (c) => c.url.pathname === '/api/crm/requests');
      await f.check('.nav-item[data-view="admin"]', (c) => c.url.pathname === '/api/admin' && c.url.searchParams.get('view') === 'accesso');
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
