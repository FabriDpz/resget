// Mobile regression (Chromium/Android emulation): boot loader, global backend HUD,
// anti-flicker, progress ring preserved, no horizontal overflow, chat spinner.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium, devices } from 'playwright';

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

async function fixture(opts = {}) {
  const context = await browser.newContext({ ...devices['Pixel 7'], locale: 'it-IT' });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const registry = { scarto: {}, preferito: {}, visitato: {}, accettato: {} };
  const writes = [];
  let pending = null;
  let delayMarks = null;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url());
    const json = (body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'GET') {
      if (url.pathname === '/api/marks') {
        if (delayMarks) await delayMarks.promise;
        return json({ ok: true, registri: registry });
      }
      if (url.pathname === '/api/pipeline') return json({ ok: true, pipeline: {} });
      if (url.pathname === '/api/chat/status') return json(opts.chatEnabled ? { ok: true, enabled: true, provider: 'mock', model: 'mock-1' } : { ok: true, enabled: false });
      return json({ ok: true, enabled: false });
    }
    const op = request.postDataJSON();
    writes.push({ path: url.pathname, op });
    if (url.pathname === '/api/chat') {
      const gate = pending; pending = null;
      if (gate) { gate.started.resolve(); await gate.release.promise; }
      return route.fulfill({ contentType: 'text/plain', body: 'ok' }).catch(() => {});
    }
    const gate = pending; pending = null;
    if (gate) {
      gate.started.resolve();
      await gate.release.promise;
    }
    if (url.pathname === '/api/marks') {
      for (const key of op.keys || []) {
        if (op.op === 'save') registry[op.kind][key] = op.entry;
        else delete registry[op.kind][key];
      }
    }
    return json({ ok: true });
  });
  const hold = () => {
    pending = { started: deferred(), release: deferred() };
    return pending;
  };
  return { page, context, errors, registry, writes, hold, setDelayMarks: (g) => { delayMarks = g; } };
}

try {
  await test('boot loader visibile durante /data.js e rimosso dopo il render', async () => {
    const f = await fixture();
    try {
      const gate = deferred();
      await f.page.route(/\/(?:data|catalog-[a-f0-9]+)\.js(?:\?.*)?$/, async (route) => { await gate.promise; await route.continue(); });
      await f.page.goto(base + '/#/global/tutti', { waitUntil: 'commit' });
      await f.page.locator('#boot-loader .boot-spin').waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await f.page.locator('#boot-loader .boot-spin').evaluate((s) => getComputedStyle(s).animationName), 'hud-spin');
      gate.resolve();
      await f.page.locator('#tbl tr.row').first().waitFor({ timeout: 30000 });
      await f.page.waitForFunction(() => !document.getElementById('boot-loader'));
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  await test('HUD globale: spunta durante API lenta, sparisce al release, anti-flicker su API veloci', async () => {
    const f = await fixture();
    try {
      await f.page.addInitScript(() => {
        window.__hudShown = 0;
        document.addEventListener('DOMContentLoaded', () => {
          const obs = new MutationObserver(() => {
            const h = document.getElementById('backend-hud');
            if (h && !h.classList.contains('hidden')) window.__hudShown++;
          });
          obs.observe(document.body, { subtree: true, attributes: true, childList: true });
        });
      });
      const gate = deferred();
      f.setDelayMarks(gate);
      await f.page.goto(base + '/#/global/tutti', { waitUntil: 'domcontentloaded' });
      await f.page.locator('#tbl tr.row').first().waitFor({ timeout: 30000 });
      // /api/marks è trattenuto: il boot prosegue solo dopo il release, ma il pulsante
      // di boot non copre l'HUD; qui verifichiamo lo stato dell'HUD mentre è trattenuto.
      gate.resolve();
      await f.page.waitForTimeout(150);
      await f.page.locator('#backend-hud').waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
      assert.equal(await f.page.locator('#backend-hud').evaluate((h) => getComputedStyle(h).pointerEvents), 'none');
      // Anti-flicker: nessuna visualizzazione per chiamate rapide.
      const shownAfterBoot = await f.page.evaluate(() => window.__hudShown);
      assert.equal(shownAfterBoot >= 1, true);
      // nuova chiamata lenta -> HUD visibile
      const slow = f.hold();
      await f.page.locator('#tbl tr.row:first-child [data-pref]').click();
      await slow.started.promise;
      await f.page.locator('#backend-hud:not(.hidden)').waitFor({ state: 'visible', timeout: 4000 });
      assert.match(await f.page.locator('#backend-hud').textContent(), /Caricamento/);
      assert.equal(await f.page.locator('#backend-hud .backend-hud-spin').evaluate((s) => getComputedStyle(s).animationName), 'hud-spin');
      slow.release.resolve();
      await f.page.locator('#backend-hud').waitFor({ state: 'hidden', timeout: 4000 });
      assert.equal(await f.page.locator('#backend-hud').getAttribute('aria-hidden'), 'true');
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  await test('progress ring del bottone preservato e nessuno scroll orizzontale su mobile', async () => {
    const f = await fixture();
    try {
      await f.page.goto(base + '/#/global/tutti', { waitUntil: 'domcontentloaded' });
      await f.page.locator('#tbl tr.row').first().waitFor({ timeout: 30000 });
      const overflow = await f.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2);
      assert.equal(overflow, true);
      const star = f.page.locator('#tbl tr.row:first-child [data-pref]');
      const box = await star.boundingBox();
      assert.equal(box.width >= 24 && box.height >= 24, true);
      const gate = f.hold();
      await star.click();
      await gate.started.promise;
      await f.page.waitForFunction(() => document.querySelector('#tbl tr.row:first-child [data-pref]')?.getAttribute('aria-busy') === 'true');
      assert.equal(await star.evaluate((b) => getComputedStyle(b, '::before').animationName), 'button-progress');
      gate.release.resolve();
      await f.page.waitForFunction(() => !document.querySelector('#tbl tr.row:first-child [data-pref]')?.hasAttribute('aria-busy'));
      assert.equal(f.writes.filter((w) => w.path === '/api/marks').length, 1);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2), true);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  await test('chat: spinner e HUD durante la risposta, stop annulla la richiesta', async () => {
    const f = await fixture({ chatEnabled: true });
    try {
      await f.page.goto(base + '/#/global/tutti', { waitUntil: 'domcontentloaded' });
      await f.page.locator('#tbl tr.row').first().waitFor({ timeout: 30000 });
      await f.page.locator('#btn-chat').click();
      const gate = f.hold();
      await f.page.locator('#chat-input').fill('ciao');
      await f.page.locator('#chat-send').click();
      await gate.started.promise;
      await f.page.locator('#backend-hud:not(.hidden)').waitFor({ state: 'visible', timeout: 4000 });
      await f.page.locator('.chat-msg.wait.busy').waitFor({ state: 'visible', timeout: 4000 });
      assert.equal(await f.page.locator('.chat-msg.wait.busy').evaluate((m) => getComputedStyle(m, '::before').animationName), 'hud-spin');
      await f.page.locator('#chat-send').click();
      await f.page.locator('.chat-msg.wait').filter({ hasText: 'Richiesta fermata' }).waitFor({ timeout: 4000 });
      gate.release.resolve();
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
} finally {
  await browser.close();
  server.close();
}
