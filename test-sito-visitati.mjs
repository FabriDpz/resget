// Verifica runtime (Playwright headless) dello stato "visitato" (🏠) sul sito
// GENERATO. Da D33 il registro vive su D1: il test guida l'UI sul worker
// locale (`npm run cf:dev`, porta 8789) dopo login, così le scritture sono reali.
//
// Il visitato NON è uno scarto: non chiede un motivo, non entra nelle liste
// operative e si ripristina dalla vista dedicata o dal toggle in topbar.
// Uso: node test-sito-visitati.mjs  (exit 0 = tutto verde)
import { chromium } from 'playwright';

const BASE = process.env.SITE_TEST_BASE || 'http://127.0.0.1:8789';
const PASSWORD = process.env.CRM_PASSWORD || 'iolasotuno';
const url = `${BASE}/`;

const login = await fetch(`${BASE}/__login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: `password=${encodeURIComponent(PASSWORD)}`,
  redirect: 'manual',
});
if (login.status !== 303) {
  console.error(`worker non pronto su ${BASE} (login: ${login.status}). Avvia: npm run cf:dev`);
  process.exit(2);
}
const cookies = (login.headers.getSetCookie?.() || []).map((raw) => {
  const [pair] = raw.split(';');
  const eq = pair.indexOf('=');
  return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), url: BASE };
});
const cookieHdr = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
// Stato pulito SENZA distruggere dati (D37: il worker dev è collegato al D1
// remoto condiviso). Snapshot → azzeramento → ripristino finale.
const marksSnapshot = (await (await fetch(`${BASE}/api/marks`, { headers: { Cookie: cookieHdr } })).json()).registri || {};
for (const kind of ['scarto', 'preferito', 'visitato']) {
  const keys = Object.keys(marksSnapshot[kind] || {});
  if (keys.length) {
    await fetch(`${BASE}/api/marks`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieHdr }, body: JSON.stringify({ op: 'delete', kind, keys }) });
  }
}
const ripristinaSnapshot = async () => {
  for (const kind of ['scarto', 'preferito', 'visitato']) {
    for (const [k, entry] of Object.entries(marksSnapshot[kind] || {})) {
      await fetch(`${BASE}/api/marks`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieHdr }, body: JSON.stringify({ op: 'save', kind, keys: [k], entry }) });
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
// La chat online può non essere configurata sul worker di test (pre-esistente).
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('/api/chat/status')) errors.push('console: ' + m.text()); });

const gotoView = async (hash) => {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
  await page.waitForTimeout(250);
};
const stato = () => page.evaluate(() => ({
  rows: document.querySelectorAll('#tbl tbody tr.row').length,
  detail: !!document.querySelector('#tbl tbody tr.detail'),
  count: document.querySelector('#count').textContent,
  navN: document.querySelector('#portal-nav [data-view="visitati"] .n')?.textContent || '',
  lblHidden: document.querySelector('#lbl-visitati')?.className.includes('hidden'),
  chk: document.querySelector('#chk-visitati')?.checked,
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-visitati') || '{}')),
  scarti: Object.keys(JSON.parse(localStorage.getItem('radar-cache-scarti') || '{}')),
}));

await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });

// Partenza deterministica: server già azzerato sopra, cache locale pulita.
await page.evaluate(() => { localStorage.removeItem('radar-cache-visitati'); localStorage.removeItem('radar-cache-scarti'); });
await page.reload({ waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
await page.waitForTimeout(500);

// --- 1. stato iniziale: nessun visitato, toggle nascosto, badge nav senza numero
await gotoView('#/global/tutti');
const s0 = await stato();
t('partenza: registro vuoto', s0.reg.length === 0, JSON.stringify(s0.reg));
t('partenza: toggle "mostra visitati" nascosto', s0.lblHidden === true);
t('partenza: badge nav 🏠 senza conteggio', s0.navN === '', s0.navN);
t('partenza: nessuna nota 🏠 nel contatore', !s0.count.includes('🏠'), s0.count.slice(0, 160));
const baseRows = s0.rows;
t('partenza: la vista Tutti ha annunci', baseRows > 1, `righe=${baseRows}`);

// --- 2. marcatura dalla riga: esce dalla lista e non apre il dettaglio
const visId = await page.locator('#tbl tbody tr.row .visita-btn').first().getAttribute('data-visita');
await page.locator('#tbl tbody tr.row .visita-btn').first().click();
await page.waitForTimeout(350);
const s1 = await stato();
t('clic 🏠 NON apre il dettaglio', !s1.detail);
t('🏠 scrive la cache radar-cache-visitati', s1.reg.length >= 1 && s1.reg.some((k) => k.endsWith(':' + visId)), s1.reg.slice(0, 3).join(', '));
t('🏠 toglie subito la riga dalla lista', s1.rows === baseRows - 1, `${s1.rows} vs ${baseRows - 1}`);
t('🏠 aggiorna il badge nav', s1.navN === '1', s1.navN);
t('nota 🏠 nel contatore', s1.count.includes('visitati nascosti'), s1.count.slice(0, 200));
t('toggle "mostra visitati" ora visibile', s1.lblHidden === false);
t('il visitato NON finisce negli scarti', s1.scarti.length === 0, JSON.stringify(s1.scarti));

// --- 3. toggle "mostra visitati": la riga riappare senza uscire dalla vista dedicata
await page.locator('#chk-visitati').check();
await page.waitForTimeout(350);
const s2 = await stato();
t('toggle attivo: la riga visitata riappare', s2.rows === baseRows, `${s2.rows} vs ${baseRows}`);
t('toggle attivo: il checkbox resta flaggato', s2.chk === true);
t('toggle attivo: il contatore lo dichiara', s2.count.includes('toggle attivo'), s2.count.slice(0, 200));
await page.locator('#chk-visitati').uncheck();
await page.waitForTimeout(350);
const s3 = await stato();
t('toggle spento: la riga sparisce di nuovo', s3.rows === baseRows - 1, String(s3.rows));

// --- 4. vista Visitati: colonna "Visitato il" + bottone di ripristino
await gotoView('#/global/visitati');
const v1 = await page.evaluate((id) => ({
  rows: document.querySelectorAll('#tbl tbody tr.row').length,
  ids: Array.from(document.querySelectorAll('#tbl tbody tr.row .visita-btn')).map((b) => b.dataset.visita),
  allOn: Array.from(document.querySelectorAll('#tbl tbody tr.row .visita-btn')).every((b) => b.classList.contains('on')),
  headData: Array.from(document.querySelectorAll('#tbl thead th')).some((th) => th.textContent.includes('Visitato il')),
  btn: !!document.querySelector('#tbl tbody tr.row [data-nonvisitato]'),
  hash: location.hash,
  count: document.querySelector('#count').textContent,
  lblHidden: document.querySelector('#lbl-visitati')?.className.includes('hidden'),
}), visId);
t('vista Visitati: contiene solo l\'annuncio marcato', v1.rows === 1 && v1.ids[0] === visId, JSON.stringify(v1.ids));
t('vista Visitati: il 🏠 di riga è attivo', v1.allOn === true);
t('vista Visitati: colonna "Visitato il"', v1.headData === true);
t('vista Visitati: bottone "Rimetti in gioco"', v1.btn === true);
t('hash condivisibile #/global/visitati', v1.hash === '#/global/visitati', v1.hash);
t('vista Visitati: nota esplicativa nel contatore', v1.count.includes('già visti di persona'), v1.count.slice(0, 200));
t('vista Visitati: toggle nascosto (siamo nella vista dedicata)', v1.lblHidden === true);
t('vista Visitati: nessun errore di rendering', errors.length === 0, errors.slice(0, 3).join(' | '));

// --- 5. "Rimetti in gioco" dalla vista dedicata: la riga esce e torna nei giochi
await page.locator('#tbl tbody tr.row [data-nonvisitato]').click();
await page.waitForTimeout(400);
const v2 = await page.evaluate(() => ({
  rows: document.querySelectorAll('#tbl tbody tr.row').length,
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-visitati') || '{}')),
  navN: document.querySelector('#portal-nav [data-view="visitati"] .n')?.textContent || '',
}));
t('Rimetti in gioco: la riga esce dalla vista Visitati', v2.rows === 0, `righe=${v2.rows}`);
t('Rimetti in gioco: registro svuotato', v2.reg.length === 0, JSON.stringify(v2.reg));
t('Rimetti in gioco: badge nav azzerato', v2.navN === '', v2.navN);
await gotoView('#/global/tutti');
const v3 = await stato();
t('dopo il ripristino l\'annuncio è tornato in Tutti', v3.rows === baseRows, `${v3.rows} vs ${baseRows}`);

// --- 6. persistenza dopo reload + dettaglio della vista dedicata
await page.locator('#tbl tbody tr.row .visita-btn').first().click();
await page.waitForTimeout(350);
await page.reload({ waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
await page.evaluate(() => { location.hash = '#/global/visitati'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
await page.waitForTimeout(300);
const p1 = await page.evaluate((id) => ({
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-visitati') || '{}')).length,
  navN: document.querySelector('#portal-nav [data-view="visitati"] .n')?.textContent || '',
  righeVisitati: Array.from(document.querySelectorAll('#tbl tbody tr.row .visita-btn')).map((b) => b.dataset.visita),
}), visId);
t('reload: il visitato persiste (da D1)', p1.reg >= 1, String(p1.reg));
t('reload: badge nav ricostruito', p1.navN === '1', p1.navN);
t('reload: l\'annuncio compare nella vista Visitati', p1.righeVisitati.length === 1 && p1.righeVisitati[0] === visId, JSON.stringify(p1.righeVisitati));
await page.evaluate(() => { location.hash = '#/global/tutti'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
await page.waitForTimeout(250);
const p2 = await page.evaluate((id) => ({
  inLista: Array.from(document.querySelectorAll('#tbl tbody tr.row .visita-btn')).some((b) => b.dataset.visita === id),
}), visId);
t('reload: resta fuori dalle liste operative', p2.inLista === false);

// --- 7. dettaglio della vista Visitati: box 🏠 attivo + "Rimetti in gioco"
await page.evaluate(() => { location.hash = '#/global/visitati'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 60000 });
await page.waitForTimeout(250);
await page.locator('#tbl tbody tr.row').first().click();
await page.waitForSelector('#tbl tbody tr.detail .btn-visita', { timeout: 30000 });
const d1 = await page.evaluate(() => ({
  label: document.querySelector('#tbl tbody tr.detail .btn-visita').textContent,
  on: document.querySelector('#tbl tbody tr.detail .btn-visita').className.includes('on'),
  motivoObbligatorio: !!document.querySelector('#tbl tbody tr.detail .scarto-testo[required]'),
  editor: !!document.querySelector('#tbl tbody tr.detail .scarto-editor'),
}));
t('dettaglio: box 🏠 attivo e etichettato "Visitato"', d1.on === true && d1.label.includes('Visitato'), d1.label);
t('dettaglio: il visitato non chiede un motivo (non è un rifiuto)', d1.motivoObbligatorio === false);
t('dettaglio: l\'editor di scarto resta disponibile accanto al 🏠', d1.editor === true);

// --- 9. fronte Colli: vista Visitati raggiungibile e vuota, nessun errore
await page.evaluate(() => { location.hash = '#/colli/visitati'; });
await page.waitForTimeout(600);
const colli = await page.evaluate(() => ({
  hash: location.hash,
  title: document.querySelector('#view-title')?.textContent || '',
  err: document.querySelectorAll('#tbl tbody tr.row').length,
}));
t('Colli: #/colli/visitati raggiungibile', colli.hash === '#/colli/visitati', JSON.stringify(colli));
t('Colli: la vista non mostra annunci GLOBAL', colli.err === 0, `righe=${colli.err}`);

// --- 10. errori runtime complessivi
t('nessun errore JS a runtime', errors.length === 0, errors.slice(0, 4).join(' | '));

// Pulizia + ripristino dello snapshot iniziale (D37: D1 dev condiviso).
const regFin = await (await fetch(`${BASE}/api/marks`, { headers: { Cookie: cookieHdr } })).json();
for (const kind of ['scarto', 'preferito', 'visitato']) {
  const keys = Object.keys(regFin.registri?.[kind] || {});
  if (keys.length) {
    await fetch(`${BASE}/api/marks`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieHdr }, body: JSON.stringify({ op: 'delete', kind, keys }) });
  }
}
await ripristinaSnapshot();
await browser.close();
console.log(`\nRISULTATO: ${ok} ok, ${ko} ko`);
process.exit(ko ? 1 : 0);