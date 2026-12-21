// Verifica runtime (Playwright headless) di D63 sul sito: pulsante «Inserisci
// appuntamento» nella scheda immobile, modale data/ora/note, salvataggio
// dell'orario e pulsante «Invia mail al supporter» (mailto lato client).
// Nessun D1 reale: /api/pipeline è intercettato con un archivio in memoria.
//
// Uso: node test-sito-appuntamento.mjs  (exit 0 = tutto verde)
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

const fixture = async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], writes = [];
  const store = {};
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url());
    const json = (body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'GET') {
      if (url.pathname === '/api/marks') return json({ ok: true, registri: { scarto: {}, preferito: {}, visitato: {}, accettato: {} } });
      if (url.pathname === '/api/pipeline') return json({ ok: true, pipeline: store });
      return json({ ok: true, enabled: false });
    }
    const op = request.postDataJSON();
    writes.push(op);
    if (url.pathname === '/api/pipeline' && op.op === 'save') {
      for (const k of op.keys || []) store[k] = { ...(store[k] || {}), ...op.v };
    }
    return json({ ok: true });
  });
  await page.goto(base + '/#/global/tutti', { waitUntil: 'domcontentloaded' });
  await page.locator('#tbl tr.row').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(100);
  const apriDettaglio = async () => {
    if (!(await page.locator('#tbl tr.detail').count())) {
      await page.locator('#tbl tr.row').first().locator('td:not(.svc)').first().click();
      await page.locator('#tbl tr.detail').waitFor({ timeout: 8000 });
    }
  };
  return { page, context, writes, store, errors, apriDettaglio };
};

try {
  await test('appuntamento: selezionato senza pulsante; contattato → modale → ora salvata → mail al supporter', async () => {
    const f = await fixture();
    try {
      await f.apriDettaglio();
      // Nessuna entry: il form propone «selezionato», dove l'appuntamento non ha senso.
      assert.equal(await f.page.locator('#tbl tr.detail [data-pipe-app]').count(), 0, 'nessun pulsante appuntamento in fase selezionato');

      // Salva la fase «contattato»: da qui in poi il pulsante dedicato esiste.
      await f.page.locator('#tbl tr.detail [data-pipe-fase]').selectOption('contattato');
      await f.page.locator('#tbl tr.detail [data-pipe-save]').click();
      await f.page.waitForSelector('#conf-modal:not(.hidden) [data-conf-scelta]', { timeout: 8000 });
      await f.page.locator('#conf-modal [data-conf-scelta="ok"]').click();
      await f.page.waitForFunction(() => document.querySelector('#conf-modal')?.classList.contains('hidden'), null, { timeout: 8000 });
      await f.page.locator('#tbl tr.detail [data-pipe-app]').waitFor({ timeout: 8000 });
      assert.equal(await f.page.locator('#tbl tr.detail [data-pipe-mail]').count(), 0, 'niente mail senza appuntamento');

      // Apre la modale, compila data/ora/note e conferma.
      await f.page.locator('#tbl tr.detail [data-pipe-app]').click();
      await f.page.waitForSelector('#app-modal:not(.hidden)', { timeout: 8000 });
      await f.page.locator('#app-modal [data-app-data]').fill('2026-12-20');
      await f.page.locator('#app-modal [data-app-ora]').fill('15:30');
      await f.page.locator('#app-modal [data-app-note]').fill('Citofono Rossi');
      await f.page.locator('#app-modal [data-app-save]').click();
      // La fase cambia (contattato → appuntamento): conferma a due passi.
      await f.page.waitForSelector('#conf-modal:not(.hidden) [data-conf-scelta]', { timeout: 8000 });
      await f.page.locator('#conf-modal [data-conf-scelta="ok"]').click();
      await f.page.waitForFunction(() => document.querySelector('#tbl tr.detail [data-pipe-mail]'), null, { timeout: 8000 });

      const salvataggio = f.writes.filter((w) => w.op === 'save').at(-1);
      assert.equal(salvataggio.v.fase, 'appuntamento', 'fase salvata');
      assert.equal(salvataggio.v.data, '2026-12-20', 'data salvata');
      assert.equal(salvataggio.v.ora, '15:30', 'ora salvata');
      assert.equal(salvataggio.v.note, 'Citofono Rossi', 'note salvate');
      assert.ok(f.store[salvataggio.keys[0]].ora === '15:30', 'ora nel registro');

      // Il pulsante mail compare ora; il click genera un mailto col destinatario fisso.
      await f.page.evaluate(() => {
        window.__mailto = [];
        const orig = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () { window.__mailto.push(this.getAttribute('href')); return orig.call(this); };
      });
      await f.page.locator('#tbl tr.detail [data-pipe-mail]').click();
      const hrefs = await f.page.evaluate(() => window.__mailto || []);
      assert.equal(hrefs.length, 1, 'un solo mailto generato');
      assert.ok(hrefs[0].startsWith('mailto:francescobrunopianoro@gmail.com?'), 'destinatario fisso supporter');
      const dec = decodeURIComponent(hrefs[0]);
      assert.ok(dec.includes('2026-12-20'), 'data nel corpo');
      assert.ok(dec.includes('15:30'), 'ora nel corpo');
      assert.ok(dec.includes('Citofono Rossi'), 'note nel corpo');
      assert.ok(dec.includes('dalpozzo.business@gmail.com'), 'mittente informativo');
      assert.equal(await f.page.evaluate(() => document.querySelectorAll('#app-modal:not(.hidden)').length), 0, 'modale chiusa dopo il salvataggio');
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  await test('modale appuntamento: data vuota o ora mancante bloccano il salvataggio con messaggio', async () => {
    const f = await fixture();
    try {
      await f.apriDettaglio();
      await f.page.locator('#tbl tr.detail [data-pipe-fase]').selectOption('contattato');
      await f.page.locator('#tbl tr.detail [data-pipe-save]').click();
      await f.page.waitForSelector('#conf-modal:not(.hidden) [data-conf-scelta]', { timeout: 8000 });
      await f.page.locator('#conf-modal [data-conf-scelta="ok"]').click();
      await f.page.locator('#tbl tr.detail [data-pipe-app]').waitFor({ timeout: 8000 });
      await f.page.locator('#tbl tr.detail [data-pipe-app]').click();
      await f.page.waitForSelector('#app-modal:not(.hidden)', { timeout: 8000 });
      // Ora mancante: il salvataggio si ferma e la modale resta aperta.
      await f.page.locator('#app-modal [data-app-data]').fill('2026-12-21');
      await f.page.locator('#app-modal [data-app-ora]').fill('');
      await f.page.locator('#app-modal [data-app-save]').click();
      await f.page.waitForFunction(() => (document.querySelector('#app-modal [data-app-err]')?.textContent || '').includes('orario'), null, { timeout: 8000 });
      assert.equal(await f.page.locator('#app-modal:not(.hidden)').count(), 1, 'modale ancora aperta');
      // Annulla chiude senza salvare nulla in più.
      const prima = f.writes.length;
      await f.page.locator('#app-modal .crm-ghost[data-app-annulla]').click();
      await f.page.waitForFunction(() => document.querySelector('#app-modal')?.classList.contains('hidden'), null, { timeout: 8000 });
      assert.equal(f.writes.length, prima, 'nessuna scrittura su annulla');
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
