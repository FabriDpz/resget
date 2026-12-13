// ---------------------------------------------------------------------------
// D37 — Ponte valutazione → scarti, verifica UI end-to-end sul worker dev
// (npm run dev, D1 radar-crm-dev remoto):
//   1. uno scarto origine='agente' (via API, come lo scriverebbe il ponte)
//      nasconde l'annuncio dalle liste operative e compare in vista Scarti
//      col badge 🤝 e la nota come motivo;
//   2. il 🗑 di riga lo ripristina;
//   3. delete con origine='agente' non tocca gli scarti manuali.
// I dati reali del D1 dev sono preservati (snapshot → test → ripristino).
// Uso: node test-sito-scarti-agente.mjs
// ---------------------------------------------------------------------------
import { chromium } from 'playwright';

const BASE = process.env.SITE_TEST_BASE || 'http://127.0.0.1:8789';
const PASSWORD = process.env.CRM_PASSWORD || 'iolasotuno';

const login = await fetch(`${BASE}/__login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: `password=${encodeURIComponent(PASSWORD)}`,
  redirect: 'manual',
});
if (login.status !== 303) {
  console.error(`worker non pronto su ${BASE} (login: ${login.status}). Avvia: npm run dev`);
  process.exit(2);
}
const cookies = (login.headers.getSetCookie?.() || []).map((raw) => {
  const [pair] = raw.split(';');
  const eq = pair.indexOf('=');
  return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), url: BASE };
});
const cookieHdr = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
const api = (body) => fetch(`${BASE}/api/marks`, {
  method: body ? 'POST' : 'GET',
  headers: { 'Content-Type': 'application/json', Cookie: cookieHdr },
  body: body ? JSON.stringify(body) : undefined,
});

// Snapshot dei registri reali: il test non deve distruggerli (D1 condiviso).
const snapshot = (await (await api()).json()).registri || {};
const cleanup = async () => {
  const now = (await (await api()).json()).registri || {};
  for (const kind of ['scarto', 'preferito', 'visitato']) {
    const keys = Object.keys(now[kind] || {});
    if (keys.length) await api({ op: 'delete', kind, keys });
  }
  for (const kind of ['scarto', 'preferito', 'visitato']) {
    for (const [k, entry] of Object.entries(snapshot[kind] || {})) {
      await api({ op: 'save', kind, keys: [k], entry });
    }
  }
};

let ok = 0, ko = 0;
const t = (name, cond, extra = '') => {
  if (cond) { ok++; console.log(`✅ ${name}`); }
  else { ko++; console.log(`❌ ${name}${extra ? ' — ' + extra : ''}`); }
};

const browser = await chromium.launch();
const context = await browser.newContext();
await context.addCookies(cookies);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('/api/chat/status')) errors.push('console: ' + m.text()); });

try {
  await page.goto(`${BASE}/#/global/tutti`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });

  // Annuncio reale della vista, non già scartato/visitato.
  const target = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#tbl tbody tr.row')].find((r) => r.querySelector('.scarta-btn[data-scarta]'));
    if (!tr) return null;
    const btn = tr.querySelector('.scarta-btn[data-scarta]');
    return { id: btn.dataset.scarta };
  });
  t('vista Tutti: trovata una riga non scartata', Boolean(target), JSON.stringify(target));
  if (!target) throw new Error('nessuna riga disponibile');

  // Chiave reale dell'annuncio (portale:id) dal dataset.
  const key = await page.evaluate((id) => {
    const a = (window.RADAR_DATA?.global?.ads || []).find((x) => String(x.id) === String(id));
    return a ? `${a.portale}:${a.id}` : null;
  }, target.id);
  t('chiave portale:id risolta dal dataset', Boolean(key), String(key));

  const NOTA = 'nota di collaudo D37: piano terra, soffitti bassi';
  await api({ op: 'save', kind: 'scarto', keys: [key], entry: { motivo: NOTA, categorie: ['piano'], data: '2026-12-12', url: '', titolo: 'Collaudo D37', origine: 'agente' } });

  // 1. Reload: il client rilegge i registri dal server (loadMarks).
  await page.reload({ waitUntil: 'load', timeout: 180000 });
  await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
  await page.waitForTimeout(800);
  const gone = await page.evaluate((id) => !document.querySelector(`#tbl tbody tr.row .scarta-btn[data-scarta="${CSS.escape(id)}"]`), target.id);
  t('scarto agente: la riga esce dalla vista Tutti', gone, target.id);

  // 2. Vista Scarti: badge 🤝 e nota come motivo.
  await page.evaluate(() => { location.hash = '#/global/scarti'; });
  await page.waitForSelector('#tbl tbody tr.row', { timeout: 60000 });
  const inScarti = await page.evaluate((id) => {
    const btn = document.querySelector(`#tbl tbody tr.row .scarta-btn[data-ripristina="${CSS.escape(id)}"]`);
    if (!btn) return { found: false };
    const tr = btn.closest('tr');
    return {
      found: true,
      daAgente: btn.classList.contains('da-agente'),
      mark: Boolean(btn.querySelector('.agente-mark')),
      badge: tr.textContent.includes('🤝 supporter'),
      nota: tr.textContent.includes('piano terra, soffitti bassi'),
      title: btn.title,
    };
  }, target.id);
  t('vista Scarti: la riga agente è presente', inScarti.found, JSON.stringify(inScarti));
  t('vista Scarti: bottone marcato da-agente con 🤝', inScarti.daAgente && inScarti.mark, JSON.stringify(inScarti));
  t('vista Scarti: badge 🤝 supporter nella colonna Motivo', inScarti.badge === true, JSON.stringify(inScarti));
  t('vista Scarti: la nota dell\'agente è il motivo', inScarti.nota === true, JSON.stringify(inScarti));
  t('tooltip dedicato allo scarto del supporter', String(inScarti.title || '').includes('supporter'), String(inScarti.title));

  // 3. Dettaglio: badge nell'editor (clic sulla riga, non sui bottoni).
  await page.evaluate((id) => {
    const btn = document.querySelector(`#tbl tbody tr.row .scarta-btn[data-ripristina="${CSS.escape(id)}"]`);
    const tr = btn?.closest('tr');
    if (tr) tr.querySelector('td:nth-child(6)')?.click();
  }, target.id);
  await page.waitForTimeout(600);
  const editorBadge = await page.evaluate(() => Boolean(document.querySelector('.scarto-agente-badge')));
  t('dettaglio: badge 🤝 supporter nell\'editor', editorBadge);

  // 4. Ripristino dalla vista Scarti (il ↩ chiede prima la conferma).
  await page.evaluate((id) => {
    document.querySelector(`#tbl tbody tr.row .scarta-btn[data-ripristina="${CSS.escape(id)}"]`)?.click();
  }, target.id);
    await page.waitForSelector('#conf-modal:not(.hidden)', { timeout: 15000 });
    await page.locator('#conf-modal [data-conf-scelta="ok"]').click();
    await page.waitForFunction(() => document.querySelector('#conf-modal')?.classList.contains('hidden'), null, { timeout: 15000 });
  await page.waitForTimeout(800);
  const restored = await page.evaluate((id) => !document.querySelector(`#tbl tbody tr.row .scarta-btn[data-ripristina="${CSS.escape(id)}"]`), target.id);
  t('ripristino: la riga agente esce dagli Scarti', restored, target.id);
  const regAfter = (await (await api()).json()).registri;
  t('ripristino: registro senza la chiave agente', !regAfter.scarto?.[key], key);

  // 5. delete con origine='agente' non tocca i manuali (via API).
  await api({ op: 'save', kind: 'scarto', keys: ['collaudo:man'], entry: { motivo: 'mio', data: '2026-12-12', url: '', titolo: '' } });
  await api({ op: 'save', kind: 'scarto', keys: ['collaudo:ag'], entry: { motivo: 'suo', data: '2026-12-12', url: '', titolo: '', origine: 'agente' } });
  await api({ op: 'delete', kind: 'scarto', keys: ['collaudo:man', 'collaudo:ag'], origine: 'agente' });
  const regMix = (await (await api()).json()).registri;
  t('delete origine=agente: manuale preservato', Boolean(regMix.scarto?.['collaudo:man']));
  t('delete origine=agente: agente rimosso', !regMix.scarto?.['collaudo:ag']);

  t('nessun errore JS a runtime', errors.length === 0, errors.slice(0, 4).join(' | '));
} finally {
  await cleanup();
  await browser.close();
}
console.log(`\nRISULTATO: ${ok} ok, ${ko} ko`);
process.exit(ko ? 1 : 0);
