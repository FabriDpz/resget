// Date del portale: rendering, ordinamento, URL ed export, senza servizi esterni.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { parseSiteData } from './core/site-validation.mjs';

const data = parseSiteData(fs.readFileSync('site/data.js', 'utf8'));
const seed = data.global.ads.find((a) => a.comune === 'Bologna' && a.esito === 'Selezionato');
assert.ok(seed);
const ads = [
  { id: 'old', pubblicatoIl: '2026-01-15', aggiornatoIl: '2026-12-10' },
  { id: 'new', pubblicatoIl: '2026-12-02T10:00:00+01:00', aggiornatoIl: '2026-02-20' },
  { id: 'missing', pubblicatoIl: '', aggiornatoIl: null },
  { id: 'invalid', pubblicatoIl: '2026-02-30', aggiornatoIl: '<script>bad</script>' },
  { id: 'dead', pubblicatoIl: '2026-12-01', aggiornatoIl: '2026-12-02', verificaOrigine: { esito: 'morto' } },
  { id: 'pending-alternative', alternativaDaVerificare: true, verificaOrigine: { esito: 'sconosciuto' } },
].map((a) => ({ ...structuredClone(seed), fonti: [], ledger: { firstSeen: '2026-01-01', lastSeen: '2026-12-20' },
  url: 'https://example.test/' + a.id, titolo: 'Date test ' + a.id, ...a }));
const fixture = { ...data, global: { ...data.global, ads },
  portals: [{ id: seed.portale, name: 'Test', active: true, ads }],
  colli: { ads: [] }, leadAffitti: [], opportunitaAffitti: [], novita: null };
const browser = await chromium.launch({ headless: true });
try {
  await test('date annuncio: colonne, sort asc/desc con assenti in fondo, dettaglio, URL e CSV', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://radar.test') return route.abort();
      if (url.pathname.startsWith('/api/')) {
        const json = url.pathname === '/api/marks' ? { ok: true, registri: { scarto: {}, preferito: {}, visitato: {}, accettato: {} } }
          : url.pathname === '/api/pipeline' ? { ok: true, pipeline: {} } : { enabled: false };
        return route.fulfill({ json });
      }
      if (url.pathname === '/data.js') return route.fulfill({ contentType: 'text/javascript', body: 'window.RADAR_DATA=' + JSON.stringify(fixture) + ';' });
      const name = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
      const dir = ['scarti-core.js', 'motivi-scarto-core.js', 'dup-core.js', 'scarti-identita.js', 'reason-codes-core.js'].includes(name) ? 'core' : 'site-src';
      const file = path.join(import.meta.dirname, dir, name);
      if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ path: file, contentType: name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html' });
    });
    try {
      await page.goto('http://radar.test/#/global/tutti');
      await page.waitForSelector('#tbl tbody tr.row');
      assert.equal(await page.locator('tr.row[data-id="dead"]').count(), 0, 'annuncio non disponibile escluso dalle liste operative');
      await page.evaluate(() => { window.openedAds = []; window.open = (url) => { window.openedAds.push(url); return { opener: null }; }; });
      await page.locator('#btn-open-ads').click();
      assert.deepEqual((await page.evaluate(() => window.openedAds)).sort(), ['old', 'new', 'missing', 'invalid'].map((id) => 'https://example.test/' + id).sort());
      const ids = () => page.locator('#tbl tbody tr.row').evaluateAll((rows) => rows.map((r) => r.dataset.id));
      const order = async (expected) => assert.deepEqual(await ids(), expected);
      const pub = page.locator('#tbl th[data-key="pub"]');
      const upd = page.locator('#tbl th[data-key="aggiornatoIl"]');
      assert.equal(await pub.textContent(), 'Data inserimento');
      assert.equal(await upd.textContent(), 'Ultima modifica');
      assert.match(await page.locator('tr.row[data-id="new"]').innerText(), /02\/12\/2026/);
      assert.equal(await page.locator('tr.row[data-id="missing"] time').count(), 0);
      assert.match(await page.locator('tr.row[data-id="invalid"]').innerText(), /n\/d/);
      await pub.click();
      await order(['old', 'new', 'missing', 'invalid']);
      await pub.click();
      await order(['new', 'old', 'missing', 'invalid']);
      await upd.click();
      await order(['new', 'old', 'missing', 'invalid']);
      await upd.click();
      await order(['old', 'new', 'missing', 'invalid']);
      await page.waitForURL(/sort=aggiornatoIl/);
      await page.reload();
      await page.waitForSelector('#tbl tbody tr.row');
      await order(['old', 'new', 'missing', 'invalid']);
      assert.match(page.url(), /sort=aggiornatoIl/);
      await page.locator('tr.row[data-id="old"] td').nth(2).click();
      await page.waitForSelector('tr.detail');
      assert.match(await page.locator('tr.detail').innerText(), /Data inserimento: 15\/01\/2026/);
      assert.match(await page.locator('tr.detail').innerText(), /Ultima modifica: 10\/12\/2026/);
      const downloading = page.waitForEvent('download');
      await page.locator('#btn-csv').click();
      const csv = fs.readFileSync(await (await downloading).path(), 'utf8');
      assert.match(csv, /Data inserimento;Ultima modifica/);
      assert.match(csv, /2026-01-15;2026-12-10/);
      for (const view of ['big', 'sma', 'mic', 'selezionati', 'pipeline', 'novita', 'multi', 'scarti', 'preferiti', 'oggi', 'esclusi', 'lead', 'affitto']) {
        await page.goto('http://radar.test/#/global/' + view);
        await page.waitForSelector('#tbl th[data-key="aggiornatoIl"]');
        assert.equal(await page.locator('#tbl th[data-key="pub"]').count(), 1, view);
      }
      for (const view of ['colliSel', 'colliQuasi', 'colliTutti']) {
        await page.goto('http://radar.test/#/colli/' + view);
        await page.waitForSelector('#tbl th[data-key="aggiornatoIl"]');
        assert.equal(await page.locator('#tbl th[data-key="pub"]').count(), 1, view);
      }
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });
} finally { await browser.close(); }
