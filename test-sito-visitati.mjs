// Verifica runtime (Playwright headless) dello stato "visitato" (🏠) sul sito
// GENERATO. Da D33 il registro vive su D1: il test guida l'UI sul worker
// locale (`npm run cf:dev`, porta 8789) dopo login, così le scritture sono reali.
//
// Unificazione 2026-11: «Visitati» NON è più una voce di navigazione. Il 🏠 è
// uno stadio della pipeline e si consulta nella vista Pipeline con il filtro
// Fase = «Visitato». Il ripristino è il bivio a due scelte «Rimetti in gioco»
// (segnato per sbaglio → toglie il segno; trattativa chiusa → chiude la riga
// di pipeline conservando lo storico). Ogni cambio di stato chiede conferma.
//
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
// Idem per la pipeline: il test scrive fasi su annunci reali del D1 condiviso
// (le righe pre-esistenti restano, ma la riga toccata va rimessa com'era).
const pipeSnapshot = (await (await fetch(`${BASE}/api/pipeline`, { headers: { Cookie: cookieHdr } })).json()).pipeline || {};
// deleteMark accetta al massimo 50 chiavi per scrittura: si inviano a blocchi.
const delMarks = async (kind, keys) => {
  for (let i = 0; i < keys.length; i += 50) {
    const res = await fetch(`${BASE}/api/marks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHdr },
      body: JSON.stringify({ op: 'delete', kind, keys: keys.slice(i, i + 50) }),
    });
    if (!res.ok) console.error(`delete ${kind} fallito: ${res.status}`);
  }
};
for (const kind of ['scarto', 'preferito', 'visitato']) {
  const keys = Object.keys(marksSnapshot[kind] || {});
  if (keys.length) await delMarks(kind, keys);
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
// D55: il test provoke di proposito un 409 (passaggio «Visitato» → «Chiuso»
// rifiutato dal server) per verificare il comportamento del client. Il browser
// logga ogni risposta 409 come console error: va escluso dal collettore.
const atteso409 = (txt) => /status of 409/.test(txt) || /TRANSIZIONE_NON_VALIDA/.test(txt);
page.on('pageerror', (e) => errors.push(String(e)));
// La chat online può non essere configurata sul worker di test (pre-esistente).
page.on('console', (m) => {
  const txt = m.text();
  if (m.type() !== 'error') return;
  if (txt.includes('/api/chat/status') || atteso409(txt)) return;
  errors.push('console: ' + txt);
});

// Le azioni di stato passano da #conf-modal: il test conferma o annulla
// cliccando la voce data-conf-scelta (o «Annulla»).
const conferma = async (scelta = 'ok') => {
  await page.waitForSelector('#conf-modal:not(.hidden) [data-conf-scelta]', { timeout: 15000 });
  await page.locator(`#conf-modal [data-conf-scelta="${scelta}"]`).click();
  await page.waitForFunction(() => document.querySelector('#conf-modal')?.classList.contains('hidden'), null, { timeout: 15000 });
};
const annullaConf = async () => {
  await page.waitForSelector('#conf-modal:not(.hidden) [data-conf-annulla]', { timeout: 15000 });
  await page.locator('#conf-modal .crm-ghost[data-conf-annulla]').click();
  await page.waitForFunction(() => document.querySelector('#conf-modal')?.classList.contains('hidden'), null, { timeout: 15000 });
};

const gotoView = async (hash) => {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
  await page.waitForTimeout(250);
};
// D64: la tabella pagina a 100 righe, quindi il numero di `tr.row` nel DOM è
// quello della pagina corrente. Il totale degli annunci filtrati sta in #count.
const totRows = (st) => Number((String(st.count).match(/^(\d+) annunci/) || [0, 0])[1]);
const stato = () => page.evaluate(() => ({
  rows: document.querySelectorAll('#tbl tbody tr.row').length,
  detail: !!document.querySelector('#tbl tbody tr.detail'),
  count: document.querySelector('#count').textContent,
  navVisitati: !!document.querySelector('#portal-nav [data-view="visitati"]'),
  navPipe: !!document.querySelector('#portal-nav [data-view="pipeline"]'),
  lblVisitati: !!document.querySelector('#lbl-visitati') || !!document.querySelector('#chk-visitati'),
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

// --- 1. la voce «Visitati» non esiste più; esiste la Pipeline
const s0 = await stato();
t('partenza: registro vuoto', s0.reg.length === 0, JSON.stringify(s0.reg));
t('unificazione: nessuna voce di navigazione «visitati»', s0.navVisitati === false);
t('unificazione: la voce Pipeline c\'è', s0.navPipe === true);
t('unificazione: nessun toggle #chk-visitati in topbar', s0.lblVisitati === false);
await gotoView('#/global/tutti');
const s0b = await stato();
const baseRows = totRows(s0b);
t('partenza: la vista Tutti ha annunci', baseRows > 1, `righe=${baseRows} (pagina=${s0b.rows})`);

// --- 2. 🏠 chiede conferma, poi esce dalla lista
const visId = await page.locator('#tbl tbody tr.row .visita-btn').first().getAttribute('data-visita');
await page.locator('#tbl tbody tr.row .visita-btn').first().click();
await page.waitForSelector('#conf-modal:not(.hidden)', { timeout: 15000 });
const m1 = await page.evaluate(() => ({
  testo: document.querySelector('#conf-modal .conf-testo')?.textContent || '',
  righe: document.querySelectorAll('#tbl tbody tr.row').length,
  detail: !!document.querySelector('#tbl tbody tr.detail'),
}));
t('🏠 apre la conferma (non agisce subito)', m1.righe === s0b.rows, `${m1.righe} vs ${s0b.rows}`);
t('🏠 la conferma spiega la fase «Visitato»', m1.testo.includes('Visitato'), m1.testo.slice(0, 120));
await annullaConf();
const s1a = await stato();
t('🏠 annullato: nessun mark scritto', s1a.reg.length === 0, JSON.stringify(s1a.reg));
t('🏠 annullato: la riga resta in lista', totRows(s1a) === baseRows, `${totRows(s1a)} vs ${baseRows}`);

await page.locator('#tbl tbody tr.row .visita-btn').first().click();
await conferma('ok');
await page.waitForTimeout(400);
const s1 = await stato();
t('clic 🏠 NON apre il dettaglio', !s1.detail);
t('🏠 scrive la cache radar-cache-visitati', s1.reg.length >= 1 && s1.reg.some((k) => k.endsWith(':' + visId)), s1.reg.slice(0, 3).join(', '));
t('🏠 toglie subito la riga dalla lista', totRows(s1) === baseRows - 1, `${totRows(s1)} vs ${baseRows - 1}`);
t('🏠: nota nel contatore che rimanda alla Pipeline', s1.count.includes('visitati') && s1.count.includes('Pipeline'), s1.count.slice(0, 200));
// Chiavi del cluster dell'annuncio marcato (servono per ripristinare i registri
// via API più avanti, dopo che l'UI li avrà rimossi).
const keysReg = s1.reg.slice();
t('il visitato NON finisce negli scarti', s1.scarti.length === 0, JSON.stringify(s1.scarti));

// --- 3. la sincronizzazione server: la fase 'visitato' finisce in pipeline
const pipe = await (await fetch(`${BASE}/api/pipeline`, { headers: { Cookie: cookieHdr } })).json();
const pipeRows = pipe.pipeline && typeof pipe.pipeline === 'object' ? Object.values(pipe.pipeline) : [];
t('sync 🏠 → pipeline: esiste una riga in fase «visitato»',
  pipeRows.some((r) => r && r.fase === 'visitato'), JSON.stringify(pipeRows.slice(0, 2)).slice(0, 300));

// --- 4. vista Pipeline + filtro Fase «Visitato» = il vecchio «Visitati»
await gotoView('#/global/pipeline');
const v1 = await page.evaluate(() => ({
  ids: Array.from(document.querySelectorAll('#tbl tbody tr.row .visita-btn')).map((b) => b.dataset.visita),
  fasi: Array.from(document.querySelectorAll('#tbl tbody tr.row td:nth-child(4)')).map((td) => td.textContent.trim()),
  bottoneReset: !!document.querySelector('#tbl tbody tr.row [data-nonvisitato]'),
  hash: location.hash,
}));
t('Pipeline: il visitato compare tra le trattative', v1.ids.length >= 1, JSON.stringify(v1.ids));
t('Pipeline: la riga del visitato è quella marcata', v1.ids.includes(visId), JSON.stringify(v1.ids));
t('Pipeline: fase mostrata «Visitato»', v1.fasi.some((f) => f.includes('Visitato')), JSON.stringify(v1.fasi));
t('Pipeline: bottone «Rimetti in gioco» sulla riga visitata', v1.bottoneReset === true);
t('Pipeline: hash condivisibile', v1.hash === '#/global/pipeline', v1.hash);

// filtro Fase via selettore: solo le righe «Visitato»
const optVal = await page.evaluate(() => {
  const sel = document.querySelector('#f-extra');
  return Array.from(sel.options).find((o) => o.textContent.trim() === 'Visitato')?.value || '';
});
t('Pipeline: il filtro Fase espone l\'opzione «Visitato»', optVal !== '', optVal);
if (optVal) {
  await page.evaluate((v) => { location.hash = `#/global/pipeline?extra=${encodeURIComponent(v)}`; }, optVal);
  await page.waitForTimeout(500);
  const v2 = await page.evaluate(() => ({
    fasi: Array.from(document.querySelectorAll('#tbl tbody tr.row td:nth-child(4)')).map((td) => td.textContent.trim()),
    rows: document.querySelectorAll('#tbl tbody tr.row').length,
    filtro: document.querySelector('#f-extra')?.value || '',
  }));
  t('filtro Fase=Visitato: restano solo righe «Visitato»', v2.rows > 0 && v2.fasi.every((f) => f.includes('Visitato')), JSON.stringify(v2));
  t('filtro Fase=Visitato: la riga marcata c\'è', v2.rows >= 1, String(v2.rows));
  t('filtro Fase=Visitato: selettore allineato all\'URL', v2.filtro === optVal, v2.filtro);
  await page.evaluate(() => { location.hash = '#/global/pipeline'; });
  await page.waitForTimeout(350);
}

// --- 5. «Rimetti in gioco»: bivio a due scelte, con annullamento possibile
await page.locator('#tbl tbody tr.row [data-nonvisitato]').first().click();
await page.waitForSelector('#conf-modal:not(.hidden) [data-conf-scelta]', { timeout: 15000 });
const bivio = await page.evaluate(() => ({
  scelte: Array.from(document.querySelectorAll('#conf-modal [data-conf-scelta]')).map((b) => b.dataset.confScelta),
  testi: Array.from(document.querySelectorAll('#conf-modal [data-conf-scelta]')).map((b) => b.textContent.trim()),
}));
t('Rimetti in gioco: bivio «sbaglio» / «chiuso»', bivio.scelte.join(',') === 'sbaglio,chiuso', JSON.stringify(bivio.scelte));
t('Rimetti in gioco: le due scelte sono etichettate', bivio.testi[0].includes('sbaglio') && bivio.testi[1].includes('chiusa'), JSON.stringify(bivio.testi));
await annullaConf();
const v3 = await page.evaluate(() => ({
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-visitati') || '{}')).length,
  rows: document.querySelectorAll('#tbl tbody tr.row').length,
}));
t('Rimetti in gioco annullato: nessun cambiamento', v3.reg >= 1 && v3.rows >= 1, JSON.stringify(v3));

// D55: «chiuso» si raggiunge SOLO da «risposta». La riga creata dal 🏠 è in
// fase «visitato», quindi il clic su «Trattativa chiusa» viene rifiutato dal
// server con 409 (toast, fase invariata). Poi si porta la riga in «risposta»
// via API (visitato → offerta → risposta, un livello per volta) e si ripete il
// clic: qui il passaggio è ammesso e la riga diventa «Chiuso».
const apiPipe = async (body) => {
  const r = await fetch(`${BASE}/api/pipeline`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieHdr },
    body: JSON.stringify(body),
  });
  if (!r.ok) console.error(`apiPipe ${body.op} ${body.v?.fase || ''}: ${r.status} ${await r.text()}`);
  return r;
};
const waitToast = () => page.waitForSelector('#ads-toast', { timeout: 10000 })
  .then(() => page.locator('#ads-toast').textContent());
const phaseRow = () => page.evaluate(() => ({
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-visitati') || '{}')),
  fasi: Array.from(document.querySelectorAll('#tbl tbody tr.row td:nth-child(4)')).map((td) => td.textContent.trim()),
}));

// 5a. clic su «Trattativa chiusa» dalla fase «Visitato»: 409 atteso
await page.locator('#tbl tbody tr.row [data-nonvisitato]').first().click();
await conferma('chiuso');
const toast409 = await waitToast();
const v4a = await phaseRow();
t('D55: da «Visitato» il passaggio a «Chiuso» è rifiutato (409)', toast409.includes('Passaggio non ammesso'), toast409.slice(0, 200));
t('D55: il rifiuto lascia la fase «Visitato»', v4a.fasi.some((f) => f.includes('Visitato')) && !v4a.fasi.some((f) => f.includes('Chiuso')), JSON.stringify(v4a.fasi));
t('D55: il 🏠 viene tolto comunque', v4a.reg.length === 0, JSON.stringify(v4a.reg));

// 5b. percorso positivo: riga in «risposta» (visitato → offerta → risposta).
// Le chiavi sono quelle del cluster dell'annuncio marcato al punto 2.
if (keysReg.length) {
  const pipeOra = (await (await fetch(`${BASE}/api/pipeline`, { headers: { Cookie: cookieHdr } })).json()).pipeline || {};
  const entry = keysReg.map((k) => pipeOra[k]).find(Boolean) || null;
  const v = { data: new Date().toISOString().slice(0, 10), url: entry?.url || '', titolo: entry?.titolo || '' };
  await apiPipe({ op: 'save', keys: keysReg, v: { ...v, fase: 'offerta' } });
  await apiPipe({ op: 'save', keys: keysReg, v: { ...v, fase: 'risposta' } });
  await page.reload({ waitUntil: 'load', timeout: 180000 });
  await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
  await page.waitForTimeout(600);
  await gotoView('#/global/pipeline');
  // La riga è ora in «Risposta»: resta «visitato» (mark) → bottone presente.
  await page.locator('#tbl tbody tr.row [data-nonvisitato]').first().click();
  await conferma('chiuso');
  await page.waitForTimeout(600);
  const v4b = await phaseRow();
  t('«Trattativa chiusa» (da «Risposta»): la pipeline resta, in fase «Chiuso»', v4b.fasi.some((f) => f.includes('Chiuso')), JSON.stringify(v4b.fasi));
  await gotoView('#/global/tutti');
  const v5 = await stato();
  t('«Trattativa chiusa»: l\'annuncio è tornato in Tutti', totRows(v5) === baseRows, `${totRows(v5)} vs ${baseRows}`);
} else {
  t('«Trattativa chiusa» (da «Risposta»): la pipeline resta, in fase «Chiuso»', false, 'nessuna chiave visitato in cache');
  t('«Trattativa chiusa»: l\'annuncio è tornato in Tutti', false, 'nessuna chiave visitato in cache');
}

// --- 6. secondo giro: «Segnato per sbaglio» elimina anche la riga di pipeline
await page.locator('#tbl tbody tr.row .visita-btn').first().click();
await conferma('ok');
await page.waitForTimeout(400);
await gotoView('#/global/pipeline');
await page.locator('#tbl tbody tr.row [data-nonvisitato]').first().click();
await conferma('sbaglio');
await page.waitForTimeout(600);
const v6 = await page.evaluate(() => ({
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-visitati') || '{}')).length,
  pipe: Object.keys(JSON.parse(localStorage.getItem('radar-pipeline-cache') || '{}')).length,
}));
t('«Segnato per sbaglio»: il 🏠 viene tolto', v6.reg === 0, String(v6.reg));

// --- 6b. 🏠 senza riga di pipeline (sync persa, altro dispositivo): non c'è
// una trattativa da chiudere, quindi il bivio non ha senso — resta la conferma
// semplice. Si simula stubbando la GET della pipeline a vuoto.
await gotoView('#/global/tutti');
await page.locator('#tbl tbody tr.row .visita-btn').first().click();
await conferma('ok');
await page.waitForTimeout(400);
await page.route('**/api/pipeline**', async (route) => {
  if (route.request().method() === 'GET') {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, fasi: [], pipeline: {} }) });
  } else {
    await route.continue();
  }
});
await page.reload({ waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
await page.waitForTimeout(600);
await gotoView('#/global/pipeline');
await page.locator('#tbl tbody tr.row [data-nonvisitato]').first().click();
await page.waitForSelector('#conf-modal:not(.hidden) [data-conf-scelta]', { timeout: 15000 });
const orfano = await page.evaluate(() => ({
  scelte: Array.from(document.querySelectorAll('#conf-modal [data-conf-scelta]')).map((b) => b.dataset.confScelta),
  descr: document.querySelectorAll('#conf-modal .conf-descr').length,
}));
t('🏠 senza pipeline: conferma semplice, non il bivio', orfano.scelte.join(',') === 'ok' && orfano.descr === 0, JSON.stringify(orfano));
await conferma('ok');
await page.waitForTimeout(500);
const orfanoDopo = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('radar-cache-visitati') || '{}')).length);
t('🏠 senza pipeline: il segno viene tolto', orfanoDopo === 0, String(orfanoDopo));
await page.unroute('**/api/pipeline**');

// --- 7. persistenza dopo reload: il visitato resta fuori dalle liste
await gotoView('#/global/tutti');
await page.locator('#tbl tbody tr.row .visita-btn').first().click();
await conferma('ok');
await page.waitForTimeout(400);
await page.reload({ waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
await page.waitForTimeout(600);
await gotoView('#/global/pipeline');
const p1 = await page.evaluate(() => ({
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-visitati') || '{}')).length,
  fasi: Array.from(document.querySelectorAll('#tbl tbody tr.row td:nth-child(4)')).map((td) => td.textContent.trim()),
}));
t('reload: il visitato persiste (da D1)', p1.reg >= 1, String(p1.reg));
t('reload: ricompare nella Pipeline come «Visitato»', p1.fasi.some((f) => f.includes('Visitato')), JSON.stringify(p1.fasi));
await gotoView('#/global/tutti');
const p2 = await page.evaluate((id) => ({
  inLista: Array.from(document.querySelectorAll('#tbl tbody tr.row .visita-btn')).some((b) => b.dataset.visita === id),
}), visId);
t('reload: resta fuori dalle liste operative', p2.inLista === false);

// --- 8. dettaglio: il box 🏠 è attivo e non chiede un motivo
await gotoView('#/global/pipeline');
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

// --- 9. link legacy #/global/visitati: degrada sulla pipeline filtrata
await page.evaluate(() => { location.hash = '#/global/visitati'; });
await page.waitForTimeout(700);
const legacy = await page.evaluate(() => ({
  hash: location.hash,
  titolo: document.querySelector('#view-title')?.textContent || '',
  filtro: document.querySelector('#f-extra')?.value || '',
}));
t('link legacy #/global/visitati: porta alla Pipeline', legacy.titolo.includes('Pipeline'), JSON.stringify(legacy));
t('link legacy: filtro Fase già impostato su «Visitato»', legacy.filtro.toLowerCase().includes('visitato'), legacy.filtro);
await page.evaluate(() => { location.hash = '#/colli/visitati'; });
await page.waitForTimeout(700);
const colli = await page.evaluate(() => ({
  hash: location.hash,
  titolo: document.querySelector('#view-title')?.textContent || '',
}));
t('Colli: #/colli/visitati non rompe (fallback dashboard)', !colli.titolo.includes('Visitati'), JSON.stringify(colli));

// --- 10. errori runtime complessivi
t('nessun errore JS a runtime', errors.length === 0, errors.slice(0, 4).join(' | '));

// Pulizia + ripristino dello snapshot iniziale (D37: D1 dev condiviso).
const regFin = await (await fetch(`${BASE}/api/marks`, { headers: { Cookie: cookieHdr } })).json();
for (const kind of ['scarto', 'preferito', 'visitato']) {
  const keys = Object.keys(regFin.registri?.[kind] || {});
  if (keys.length) await delMarks(kind, keys);
}
await ripristinaSnapshot();
// Ripristino della pipeline (D37): le righe toccate dal test vengono
// riportate esattamente com'erano. `op:'delete'` prima di `op:'save'` perché
// un save su una riga in fase avanzata sarebbe soggetto a D55 e rifiutato.
const pipeFin = (await (await fetch(`${BASE}/api/pipeline`, { headers: { Cookie: cookieHdr } })).json()).pipeline || {};
const chiaviToccate = [...new Set([...Object.keys(pipeSnapshot), ...Object.keys(pipeFin)])]
  .filter((k) => JSON.stringify(pipeSnapshot[k] || null) !== JSON.stringify(pipeFin[k] || null));
for (let i = 0; i < chiaviToccate.length; i += 50) {
  const blocco = chiaviToccate.slice(i, i + 50);
  await fetch(`${BASE}/api/pipeline`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieHdr },
    body: JSON.stringify({ op: 'delete', keys: blocco }),
  });
  for (const k of blocco) {
    const e = pipeSnapshot[k];
    if (!e) continue;
    const v = {
      fase: e.fase, data: e.data, note: e.note || '', url: e.url || '', titolo: e.titolo || '',
      ora: e.ora || '', visitaEsito: e.visitaEsito || '', offerta: e.offerta || undefined,
    };
    await fetch(`${BASE}/api/pipeline`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieHdr },
      body: JSON.stringify({ op: 'save', keys: [k], v }),
    });
  }
}
await browser.close();
console.log(`\nRISULTATO: ${ok} ok, ${ko} ko`);
process.exit(ko ? 1 : 0);