// Offline browser checks: only fixture assets and mocked APIs, never real D1.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { referenzaScarto } from './core/scarti.mjs';
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const fonti = JSON.parse(read('test-fixtures/dup-fonti.json'));
let browser;
beforeEach(async () => { browser = await chromium.launch({ headless: true }); });
afterEach(async () => { await browser?.close(); });
function fixture() {
  const base = { comune: 'Bologna', titolo: 'Bilocale in Via delle Fonti 22', indirizzo: 'Via delle Fonti 22',
    prezzo: 149000, superficieMq: 60, camere: 1, locali: 2, piano: '2', esito: 'Selezionato', esitoSma: 'Escluso', esitoMic: 'Escluso' };
  const a = { ...base, id: 'target', portale: 'caasa', url: 'https://caasa.test/annunci/target', idsOrigine: [{ portale: 'idealista', id: '222222' }] };
  const source = { ...base, id: '222222', portale: 'idealista', url: 'https://idealista.it/immobile/222222/' };
  const uncertain = { ...base, id: 'other-floor', portale: 'trovacasa', piano: '3', url: 'https://trovacasa.test/annunci/other' };
  return { generatedAt: '2026-12-14T11:21:56Z', source: 'browser-fixture', deferred: [], colli: null,
    global: { ads: [a, source, uncertain], totaleLordo: 3, duplicatiRimossi: 0, multiPortale: 0 },
    portals: [a, source, uncertain].map((ad) => ({ id: ad.portale, name: ad.portale, active: true, ads: [structuredClone(ad)] })) };
}
async function session(t, { data = fixture(), mobile = false, reject = false, offline = false, aiScenario = null, initialScarti = null } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 } });
  t.after(() => context.close());
  const page = await context.newPage(), errors = [], writes = [];
  const registri = { scarto: reject ? { 'idealista:222222': { data: '2026-12-10', motivo: 'Vincolo verificato', categorie: ['vincoli'], prezzo: 149000 } } : {},
    visitato: reject ? {} : { 'idealista:222222': { data: '2026-12-10' } }, preferito: {}, accettato: {} };
  const state = { fail: offline, registri, writes };
  if (initialScarti) registri.scarto = initialScarti;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (route) => {
    const request = route.request(), url = new URL(request.url()), p = url.pathname;
    if (p === '/api/duplicates' && aiScenario) {
      const available = { available: true, model: 'default' };
      if (request.method() === 'GET' && !url.searchParams.get('id')) return route.fulfill({ json: { online: true, providers: { alibaba: { available: false, message: 'Chiave standard richiesta' }, openai: available } } });
      if (request.method() === 'POST') writes.push({ path: p, op: request.postDataJSON() });
      const negative = aiScenario === 'negative';
      const ai = { status: 'ok', model: 'Codex test', sameProperty: !negative, confidence: 0.96, evidence: ['Distribuzione interna e caratteristiche specifiche coincidenti'], contradictions: [] };
      const pair = { id: 'p0', aKey: 'caasa:target', bKey: 'idealista:222222', deterministic: { score: 1 },
        summary: negative ? 'different' : 'single-positive', alibaba: { status: 'unavailable', model: 'decision-model', message: 'Chiave standard richiesta', confidence: null, evidence: [], contradictions: [] }, openai: ai };
      return route.fulfill({ json: { job: { id: 'a'.repeat(64), state: 'done', pairCount: 1, result: [pair] }, cached: false } });
    }
    if (p.startsWith('/api/')) {
      if (request.method() === 'POST') {
        const op = request.postDataJSON(); writes.push({ path: p, op });
        if (p === '/api/marks' && op.op === 'save') for (const k of op.keys) registri[op.kind][k] = { ...op.entry };
        if (p === '/api/marks' && op.op === 'delete') for (const k of op.keys) delete registri[op.kind][k];
      }
      if (p === '/api/marks' && state.fail) return route.fulfill({ status: 503, json: { error: 'offline' } });
      const body = p === '/api/marks' ? { ok: true, registri } : p === '/api/pipeline' ? { ok: true, pipeline: {} } : {};
      return route.fulfill({ status: 200, json: body });
    }
    if (/^\/(?:data|catalog-[a-f0-9]+)\.js$/.test(p)) return route.fulfill({ contentType: 'application/javascript', body: 'window.RADAR_DATA=' + JSON.stringify(data) + ';' });
    const name = p === '/' ? 'index.html' : p.slice(1);
    if (!/^[\w.-]+$/.test(name)) return route.fulfill({ status: 404 });
    const core = ['dup-core.js', 'scarti-core.js', 'scarti-identita.js', 'motivi-scarto-core.js', 'reason-codes-core.js'].includes(name);
    const file = (core ? 'core/' : 'site-src/') + name;
    if (!fs.existsSync(path.join(ROOT, file))) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'application/javascript', body: read(file) });
  });
  const marksLoaded = page.waitForResponse((r) => r.url().endsWith('/api/marks'));
  await page.goto('http://radar.test/');
  await marksLoaded;
  if (mobile) await page.locator('#nav-toggle').click();
  await page.locator('[data-portal="global"][data-view="tutti"]').click();
  t.after(() => assert.deepEqual(errors, [], 'nessun errore JavaScript'));
  return { page, state, context, errors };
}
async function openTarget(page) {
  const row = page.locator('#tbl tbody tr.row').filter({ hasText: 'target' });
  await row.click();
  await page.locator('#tbl tbody tr.detail [data-dup-check]').first().click();
  await page.locator('#dup-body .dup-review-status').filter({ hasText: 'Stati aggiornati' }).waitFor();
}
await test('Fonti 22: riepilogo cinque fonti, pannello leggibile e ricerca selettiva', async (t) => {
  const { page, state } = await session(t, { data: fonti });
  const row = page.locator('#tbl tbody tr.row').filter({ hasText: '37775451' }); await row.click();
  assert.match(await page.locator('#tbl tbody tr.detail').innerText(), /Gia raggruppato con altri 5 annunci/);
  await page.locator('#tbl tbody tr.detail [data-dup-check]').first().click();
  await page.locator('#dup-body .dup-review-status').filter({ hasText: 'Stati aggiornati' }).waitFor();
  const grouped = page.locator('.dup-group').filter({ has: page.locator('summary', { hasText: 'Gia raggruppati' }) });
  assert.equal(await grouped.locator('article').count(), 5);
  assert.equal(state.writes.length, 0);
  await page.screenshot({ path: path.join(ROOT, 'logs/dup-review-fonti.png'), fullPage: true });
  await page.locator('#dup-close').click();
  await page.locator('#q').fill('via delle fonti 22'); await page.locator('#btn-dup-search').click();
  assert.equal(await page.locator('#dup-body .dup-row').count(), 3);
});
await test('fonte visitata: nessuna scrittura prima della conferma; scarta solo copia comprovata', async (t) => {
  const { page, state } = await session(t); await openTarget(page);
  assert.equal(await page.locator('[data-dup-discard]').count(), 1);
  assert.match(await page.locator('#dup-body').innerText(), /piani diversi/);
  assert.equal(state.writes.length, 0); assert.equal(await page.locator('#dup-apply').isDisabled(), true);
  await page.locator('[data-dup-discard]').check(); await page.locator('#dup-apply').click();
  await page.locator('.dup-review-status').filter({ hasText: 'scartate e sincronizzate' }).waitFor();
  assert.equal(state.writes.length, 1);const { op } = state.writes[0];
  assert.equal(op.kind, 'scarto'); assert.deepEqual(op.keys, ['caasa:target']);
  assert.deepEqual(op.entry.categorie, ['duplicato']); assert.match(op.entry.motivo, /gia visitato/);
  assert.ok(state.registri.visitato['idealista:222222']); assert.ok(!state.registri.scarto['trovacasa:other-floor']);
  assert.equal(state.writes.some((w) => w.path === '/api/pipeline'), false);
});
await test('fonte scartata: scarto con motivo originale e riferimento', async (t) => {
  const { page, state } = await session(t, { reject: true }); await openTarget(page);
  await page.locator('[data-dup-discard]').check(); await page.locator('#dup-apply').click();
  await page.locator('.dup-review-status').filter({ hasText: 'scartate e sincronizzate' }).waitFor();
  assert.match(state.writes[0].op.entry.motivo, /Motivo originale: Vincolo verificato/);
});
await test('stato sorgente cambiato prima della conferma: nessuna scrittura e nuova verifica richiesta', async (t) => {
  const { page, state } = await session(t); await openTarget(page);
  await page.locator('[data-dup-discard]').check(); delete state.registri.visitato['idealista:222222'];
  await page.locator('#dup-apply').click();
  await page.locator('.dup-review-status').filter({ hasText: 'Gli stati sono cambiati' }).waitFor();
  assert.equal(state.writes.length, 0);
});
await test('server non disponibile prima della conferma: nessuna scrittura', async (t) => {
  const { page, state } = await session(t); await openTarget(page);
  await page.locator('[data-dup-discard]').check(); state.fail = true; await page.locator('#dup-apply').click();
  await page.locator('.dup-review-status').filter({ hasText: 'Stati non aggiornabili' }).waitFor();
  assert.equal(state.writes.length, 0); assert.equal(await page.locator('#dup-apply').isDisabled(), true);
});
await test('mobile: confronto senza overflow, chiusura con Escape e focus restituito', async (t) => {
  const { page, state } = await session(t, { mobile: true }); await openTarget(page);
  assert.equal(await page.evaluate(() => document.querySelector('#dup-body').scrollWidth <= document.querySelector('#dup-body').clientWidth), true);
  await page.screenshot({ path: path.join(ROOT, 'logs/dup-review-mobile.png'), fullPage: true });
  await page.keyboard.press('Escape'); assert.equal(await page.locator('#dup-modal').isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-dup-check')), true);
  assert.equal(state.writes.length, 0);
});

await test('AI: giudizi separati e conferma umana prima di proporre lo scarto', async (t) => {
  const d = fixture(); delete d.global.ads[0].idsOrigine; delete d.portals[0].ads[0].idsOrigine;
  const { page, state } = await session(t, { data: d, aiScenario: 'positive' }); await openTarget(page);
  assert.equal(await page.locator('[data-dup-discard]').count(), 0);
  await page.locator('#dup-ai-start').click();
  await page.locator('[data-dup-ai-confirm]').waitFor();
  assert.equal(state.writes.filter((w) => w.path === '/api/marks').length, 0);
  assert.match(await page.locator('#dup-ai-region').innerText(), /OpenAI/);
  assert.equal(await page.locator('[data-dup-discard]').count(), 0);
  await page.locator('[data-dup-ai-confirm]').check();
  assert.equal(await page.locator('[data-dup-discard]').count(), 1);
  await page.locator('[data-dup-discard]').check(); await page.locator('#dup-apply').click();
  await page.locator('.dup-review-status').filter({ hasText: 'scartate e sincronizzate' }).waitFor();
  const save = state.writes.find((w) => w.path === '/api/marks');
  assert.match(save.op.entry.motivo, /confermata dall.operatore dopo confronto AI/);
});
await test('AI contrario: blocca propagazione anche con prova deterministica favorevole', async (t) => {
  const { page, state } = await session(t, { aiScenario: 'negative' }); await openTarget(page);
  assert.equal(await page.locator('[data-dup-discard]').count(), 1);
  await page.locator('#dup-ai-start').click();
  await page.locator('#dup-ai-region').filter({ hasText: 'I modelli indicano immobili diversi' }).waitFor();
  assert.equal(await page.locator('[data-dup-ai-confirm]').count(), 0);
  assert.equal(await page.locator('[data-dup-discard]').count(), 0);
  assert.equal(state.writes.filter((w) => w.path === '/api/marks').length, 0);
});

await test('nuovo scrape: scarto riconosciuto senza la vecchia fonte; ripristino elimina il vecchio mark', async (t) => {
  const d = fixture(), old = { ...d.global.ads[1], fonti: [{ portale: 'p', id: 'old-alias' }] };
  d.global.ads = [d.global.ads[0], d.global.ads[2]];
  d.portals = d.portals.filter((p) => p.id !== 'idealista');
  d.global.totaleLordo = 2;
  const saved = { data: '2026-12-10', motivo: 'Vincolo gia verificato', categorie: ['vincoli'], identita: referenzaScarto(old) };
  const { page, state, errors } = await session(t, { data: d, initialScarti: { 'idealista:222222': saved, 'p:old-alias': saved } });
  assert.equal(await page.locator('#tbl tbody tr.row').filter({ hasText: 'target' }).count(), 0);
  await page.locator('[data-portal="global"][data-view="scarti"]').click();
  await page.locator('#tbl tbody tr.row').filter({ hasText: 'target' }).waitFor();
  await page.locator('[data-ripristina="target"]').first().click();
  const restored = page.waitForResponse((r) => r.url().endsWith('/api/marks') && r.request().method() === 'POST');
  await page.locator('#conf-modal [data-conf-scelta="ok"]').click();
  await restored;
  assert.equal(Object.keys(state.registri.scarto).length, 0);
  const op = state.writes.find((w) => w.path === '/api/marks' && w.op.op === 'delete').op;
  assert.ok(op.keys.includes('idealista:222222') && op.keys.includes('p:old-alias'));
  await page.locator('[data-portal="global"][data-view="tutti"]').click();
  await page.locator('#tbl tbody tr.row').filter({ hasText: 'target' }).waitFor();
  assert.deepEqual(errors, []);
});
