// Browser regression with delayed/failed API responses. No real D1 writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const root = import.meta.dirname;
const server = http.createServer((req, res) => {
  const asset = new URL(req.url, 'http://localhost').pathname;
  if (asset.startsWith('/api/')) { res.writeHead(500).end('API must be intercepted by the test.'); return; }
  const name = asset === '/' ? 'index.html' : asset.slice(1);
  const file = path.resolve(root, ['scarti-identita.js', 'reason-codes-core.js'].includes(name) ? 'core' : ['app.js', 'style.css'].includes(name) ? 'site-src' : 'site', name);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ headless: true });
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

async function fixture() {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], writes = [];
  const registry = { scarto: {}, preferito: {}, visitato: {}, accettato: {} };
  let pending = null;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url());
    const json = (body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'GET') {
      if (url.pathname === '/api/marks') return json({ ok: true, registri: registry });
      if (url.pathname === '/api/pipeline') return json({ ok: true, pipeline: {} });
      return json({ ok: true, enabled: false });
    }
    const op = request.postDataJSON();
    writes.push({ path: url.pathname, op });
    const gate = pending; pending = null;
    if (gate) {
      gate.started.resolve();
      const result = await gate.release.promise;
      if (result === 'network') return route.abort('failed');
    }
    if (url.pathname === '/api/marks') {
      for (const key of op.keys || []) {
        if (op.op === 'save') registry[op.kind][key] = op.entry;
        else delete registry[op.kind][key];
      }
    }
    return json({ ok: true });
  });
  await page.goto(base + '/#/global/tutti', { waitUntil: 'domcontentloaded' });
  await page.locator('#tbl tr.row').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(100);
  const hold = () => {
    pending = { started: deferred(), release: deferred() };
    return pending;
  };
  const busy = async (selector) => {
    const button = page.locator(selector);
    await page.waitForFunction((s) => document.querySelector(s)?.getAttribute('aria-busy') === 'true', selector);
    assert.equal(await button.isDisabled(), true);
    assert.equal(await button.evaluate((b) => getComputedStyle(b, '::before').animationName), 'button-progress');
  };
  return { page, context, writes, registry, errors, hold, busy };
}

try {
  await test('scarto dal dettaglio: anello fino alla risposta, niente doppi invii; ripristino attende il backend', async () => {
    const f = await fixture();
    try {
      await f.page.locator('#tbl tr.row').first().locator('td:not(.svc)').first().click();
      await f.page.locator('#tbl tr.detail .scarto-fold summary').click();
      await f.page.locator('#tbl tr.detail [data-motivo]').fill('Asta giudiziaria dichiarata nel testo');
      await f.page.locator('#tbl tr.detail [data-scarta]').click();
      const gate = f.hold();
      await f.page.locator('#conf-modal [data-conf-scelta]').click();
      await gate.started.promise;
      await f.busy('#conf-modal [data-conf-scelta]');
      await f.page.locator('#conf-modal [data-conf-scelta]').dispatchEvent('click');
      await f.page.keyboard.press('Escape');
      assert.equal(await f.page.locator('#conf-modal').isVisible(), true);
      assert.equal(f.writes.filter((w) => w.op.kind === 'scarto').length, 1);
      gate.release.resolve();
      await f.page.locator('#conf-modal').waitFor({ state: 'hidden' });
      assert.equal(Object.values(f.registry.scarto)[0].motivo, 'Asta giudiziaria dichiarata nel testo');
      await f.page.goto(base + '/#/global/scarti', { waitUntil: 'domcontentloaded' });
      await f.page.locator('#tbl tr.row [data-ripristina]').first().click();
      const restore = f.hold();
      await f.page.locator('#conf-modal [data-conf-scelta]').click();
      await restore.started.promise;
      await f.busy('#conf-modal [data-conf-scelta]');
      restore.release.resolve();
      await f.page.locator('#conf-modal').waitFor({ state: 'hidden' });
      assert.equal(Object.keys(f.registry.scarto).length, 0);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  await test('scarto dalla riga: indicatore nella modale motivo; errore di rete conserva motivo e outbox', async () => {
    const f = await fixture();
    try {
      await f.page.locator('#tbl tr.row [data-scarta]').first().click();
      await f.page.locator('#conf-modal [data-conf-scelta]').click();
      await f.page.locator('#motivo-modal [data-motivo]').fill('Distribuzione inadatta al frazionamento');
      const gate = f.hold();
      await f.page.locator('#motivo-modal [data-motivo-conferma]').click();
      await gate.started.promise;
      await f.busy('#motivo-modal [data-motivo-conferma]');
      gate.release.resolve('network');
      await f.page.locator('#motivo-modal').waitFor({ state: 'hidden' });
      await f.page.locator('#marks-sync').waitFor();
      assert.match(await f.page.locator('#marks-sync').textContent(), /Connessione non disponibile/);
      const outbox = await f.page.evaluate(() => JSON.parse(localStorage.getItem('radar-outbox')));
      assert.equal(outbox.length, 1);
      assert.equal(outbox[0].op.entry.motivo, 'Distribuzione inadatta al frazionamento');
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  await test('preferito: anello durante il salvataggio e pulsante riabilitato dopo la risposta', async () => {
    const f = await fixture();
    try {
      const gate = f.hold();
      const selector = '#tbl tr.row:first-child [data-pref]';
      await f.page.locator(selector).click();
      await gate.started.promise;
      await f.busy(selector);
      gate.release.resolve();
      await f.page.waitForFunction((s) => !document.querySelector(s)?.hasAttribute('aria-busy'), selector);
      assert.equal(await f.page.locator(selector).isDisabled(), false);
      assert.equal(Object.keys(f.registry.preferito).length > 0, true);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  await test('salvataggio fase: indicatore nel pulsante Salva fase fino alla risposta', async () => {
    const f = await fixture();
    try {
      await f.page.locator('#tbl tr.row').first().locator('td:not(.svc)').first().click();
      const gate = f.hold();
      await f.page.locator('#tbl tr.detail [data-pipe-save]').click();
      await f.page.locator('#conf-modal [data-conf-scelta]').click();
      await gate.started.promise;
      await f.busy('#tbl tr.detail [data-pipe-save]');
      gate.release.resolve();
      await f.page.waitForFunction(() => !document.querySelector('[data-pipe-save][aria-busy="true"]'));
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
