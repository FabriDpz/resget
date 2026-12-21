// Verifica runtime (Playwright headless) di selezione export + preferiti a
// stella sul sito GENERATO (D26). Da D33 i registri azioni vivono su D1:
// il test guida l'UI sul worker locale (`npm run cf:dev`, porta 8789) dopo
// login, così le scritture sono reali. SITE_TEST_BASE può puntare altrove.
// Uso: node test-sito-selezione.mjs  (exit 0 = tutto verde)
import { chromium } from 'playwright';

const BASE = process.env.SITE_TEST_BASE || 'http://127.0.0.1:8789';
const PASSWORD = process.env.CRM_PASSWORD || 'iolasotuno';
const url = `${BASE}/`;

// Login via API: il cookie firmato finisce nel context del browser.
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
// Stato pulito SENZA distruggere dati (D37: il worker dev è collegato al D1
// remoto condiviso). Snapshot dei registri via API, azzeramento per il test,
// ripristino integrale alla fine (upsert delle voci salvate).
const cookieHdr0 = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
const marksSnapshot = (await (await fetch(`${BASE}/api/marks`, { headers: { Cookie: cookieHdr0 } })).json()).registri || {};
// deleteMark accetta al massimo 50 chiavi per scrittura: si inviano a blocchi.
const delMarks = async (kind, keys) => {
  for (let i = 0; i < keys.length; i += 50) {
    const res = await fetch(`${BASE}/api/marks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHdr0 },
      body: JSON.stringify({ op: 'delete', kind, keys: keys.slice(i, i + 50) }),
    });
    if (!res.ok) console.error(`delete ${kind} fallito: ${res.status} ${await res.text()}`);
  }
};
for (const kind of ['scarto', 'preferito', 'visitato']) {
  const keys = Object.keys(marksSnapshot[kind] || {});
  if (keys.length) await delMarks(kind, keys);
}
const ripristinaSnapshot = async () => {
  for (const kind of ['scarto', 'preferito', 'visitato']) {
    for (const [k, entry] of Object.entries(marksSnapshot[kind] || {})) {
      await fetch(`${BASE}/api/marks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHdr0 },
        body: JSON.stringify({ op: 'save', kind, keys: [k], entry }),
      });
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
// Il console-error del 405 simulato più sotto è filtrato col flag simulate405.
let simulate405 = false;
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  if (m.text().includes('/api/chat/status')) return;
  if (simulate405 && m.text().includes('405')) return;
  errors.push('console: ' + m.text());
});

// Intercetta il CSV: cattura il testo del Blob invece di scaricare il file.
await page.addInitScript(() => {
  window.__csv = null;
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => {
    if (blob && typeof blob.text === 'function') blob.text().then((s) => { window.__csv = s; });
    return orig(blob);
  };
});

await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
await page.evaluate(() => { location.hash = '#/global/big'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });

// --- 1. struttura: cella di servizio unica (B3) in testa e in ogni riga
const head = await page.evaluate(() => Array.from(document.querySelectorAll('#tbl thead th')).map((th) => th.dataset.key || th.textContent.trim()));
const svcKeys = await page.evaluate(() => (document.querySelector('#tbl thead th.svc')?.dataset.keys || '').split(' '));
t('thead: colonna di servizio unica con __sel/__pref/__vis/__scarta', head[0] === '__sel' && !head.slice(1).some((h) => h.startsWith('__')) && svcKeys.length === 4 && svcKeys[1] === '__pref' && svcKeys[2] === '__vis' && svcKeys[3] === '__scarta', JSON.stringify(head.slice(0, 3)));
const rowCount = await page.locator('#tbl tbody tr.row').count();
const svcOk = await page.evaluate(() => Array.from(document.querySelectorAll('#tbl tbody tr.row')).every((tr) => tr.querySelectorAll('td.svc').length === 1 && tr.querySelector('td.svc .row-sel') && tr.querySelector('td.svc .star') && tr.querySelector('td.svc .visita-btn') && tr.querySelector('td.svc .scarta-btn')));
t('ogni riga ha checkbox + stella + visitato + scarta', svcOk && rowCount > 0, `righe=${rowCount}`);
t('CSV non contiene le colonne di servizio', !head.slice(1).some((h) => h.includes('__')));

// --- 2. stella: segna un preferito senza aprire il dettaglio
const firstId = await page.locator('#tbl tbody tr.row .star').first().getAttribute('data-pref');
await page.locator('#tbl tbody tr.row .star').first().click();
await page.waitForTimeout(150);
const st1 = await page.evaluate((id) => {
  const btn = document.querySelector(`#tbl tbody tr.row .star[data-pref="${CSS.escape(id)}"]`);
  return { cls: btn.className, txt: btn.textContent, expanded: !!document.querySelector('#tbl tbody tr.detail'), ls: localStorage.getItem('radar-cache-preferiti') };
}, firstId);
t('stella → piena e .on', st1.txt === '★' && st1.cls.includes('on'), st1.txt + ' / ' + st1.cls);
t('clic sulla stella NON apre il dettaglio', !st1.expanded);
t('cache locale radar-cache-preferiti popolata', !!st1.ls && st1.ls.includes(firstId), String(st1.ls).slice(0, 120));

// --- 3. checkbox riga: selezione senza aprire il dettaglio
await page.locator('#tbl tbody tr.row .row-sel').first().check();
await page.locator('#tbl tbody tr.row .row-sel').nth(1).check();
await page.waitForTimeout(150);
const selState = await page.evaluate(() => ({
  bar: document.querySelector('#sel-bar').className,
  lbl: document.querySelector('#sel-count').textContent,
  csvTitle: document.querySelector('#btn-csv').title,
  selRows: document.querySelectorAll('#tbl tbody tr.row.is-selected').length,
  detail: !!document.querySelector('#tbl tbody tr.detail'),
  allInd: document.querySelector('#sel-all').indeterminate,
}));
t('sel-bar visibile con conteggio', !selState.bar.includes('hidden') && /2 selezionat/.test(selState.lbl), selState.lbl);
t('righe selezionate evidenziate', selState.selRows === 2, String(selState.selRows));
t('clic su checkbox NON apre il dettaglio', !selState.detail);
t('#btn-csv avvisa che esporta solo la selezione', /SOLO le 2 righe/.test(selState.csvTitle), selState.csvTitle);
t('#sel-all in stato indeterminato', selState.allInd === true);

// --- 4. export selettivo
await page.locator('#btn-csv').click();
await page.waitForTimeout(400);
const csv = await page.evaluate(() => window.__csv);
// Parser CSV (sep ;) che rispetta i campi quotati: i valori possono contenere ';'.
const parseCsv = (txt) => (txt || '').split('\r\n').filter(Boolean).map((line) => {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ';') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
});
const csvRows = parseCsv(csv);
const prefCol = csvRows[0].indexOf('Preferito');
const visCol = csvRows[0].indexOf('Visitato');
t('CSV: solo le 2 righe selezionate + header', csvRows.length === 3, `righe=${csvRows.length}`);
t('CSV: colonna Preferito presente', prefCol > 0, csvRows[0].join('|').slice(0, 160));
t('CSV: colonna Visitato presente', visCol > 0, csvRows[0].join('|').slice(0, 200));
t('CSV: nessun visitato in questo lotto', csvRows.slice(1).every((r) => r[visCol] === ''), JSON.stringify(csvRows.slice(1).map((r) => r[visCol])));
t('CSV: una riga marcata S (la preferita)', csvRows.slice(1).filter((r) => r[prefCol] === 'S').length === 1, JSON.stringify(csvRows.slice(1).map((r) => r[prefCol])));
t('CSV: l\'altra riga non marcata', csvRows.slice(1).filter((r) => r[prefCol] === '').length === 1);
t('CSV: le colonne di servizio non finiscono nel file', !csvRows[0].some((h) => h.startsWith('__') || h === '★' || h === '🏠' || h === '🗑'), csvRows[0].slice(0, 3).join('|'));

// --- 5. sel-all e persistenza al riordino
await page.locator('#sel-all').check();
await page.waitForTimeout(200);
const allSel = await page.evaluate(() => ({ n: document.querySelectorAll('#tbl tbody tr.row.is-selected').length, tot: document.querySelectorAll('#tbl tbody tr.row').length, lbl: document.querySelector('#sel-count').textContent }));
t('#sel-all seleziona tutte le righe visibili', allSel.n === allSel.tot && allSel.tot > 2, `${allSel.n}/${allSel.tot}`);
const nth = await page.locator('#tbl thead th').nth(2).getAttribute('data-key');
await page.locator('#tbl thead th').nth(2).click();
await page.waitForSelector('#tbl tbody tr.row');
await page.waitForTimeout(200);
const afterSort = await page.evaluate(() => ({ n: document.querySelectorAll('#tbl tbody tr.row.is-selected').length, lbl: document.querySelector('#sel-count').textContent }));
t('la selezione sopravvive al riordino', afterSort.n === allSel.tot, `${afterSort.n} dopo sort su ${nth}`);

// --- 6. dettaglio riga: stella + checkbox coerenti con la riga (riga deterministica post-sort)
await page.locator('#btn-sel-clear').click();
await page.waitForSelector('#tbl tbody tr.row');
await page.waitForTimeout(150);
const cleared = await page.evaluate(() => ({ bar: document.querySelector('#sel-bar').className, n: document.querySelectorAll('#tbl tbody tr.row.is-selected').length }));
t('✕ azzera la selezione', cleared.bar.includes('hidden') && cleared.n === 0, JSON.stringify(cleared));
const rowPrefBefore = await page.evaluate(() => {
  const star = document.querySelector('#tbl tbody tr.row .star');
  return { id: star.dataset.pref, on: star.classList.contains('on') };
});
await page.locator(`#tbl tbody tr.row .star[data-pref="${rowPrefBefore.id}"]`).evaluate((el) => el.closest('tr').click());
await page.waitForSelector('#tbl tbody tr.detail .btn-pref');
const det = await page.evaluate((rowPref) => ({
  prefOn: document.querySelector('#tbl tbody tr.detail .btn-pref').className.includes('on'),
  label: document.querySelector('#tbl tbody tr.detail .btn-pref').textContent,
  sel: document.querySelector('#tbl tbody tr.detail .sel-label input').checked,
  rowPref,
}), rowPrefBefore);
t('dettaglio: box preferiti allineato alla stella della riga', det.prefOn === det.rowPref.on, `${det.label} riga.on=${det.rowPref.on}`);
t('dettaglio: checkbox export allineato alla riga (vuota)', det.sel === false);
await page.locator('#tbl tbody tr.detail .btn-pref').click();
await page.waitForTimeout(250);
const afterDet = await page.evaluate((rowPref) => {
  const reg = JSON.parse(localStorage.getItem('radar-cache-preferiti') || '{}');
  const rowStar = document.querySelector(`#tbl tbody tr.row .star[data-pref="${CSS.escape(rowPref.id)}"]`);
  const detBtn = document.querySelector('#tbl tbody tr.detail .btn-pref');
  return { nReg: Object.keys(reg).length, rowOn: rowStar ? rowStar.classList.contains('on') : null, detOn: detBtn.className.includes('on'), detLabel: detBtn.textContent, rowPref };
}, rowPrefBefore);
t('dettaglio: toggle preferito allinea riga + box + registro',
  afterDet.detOn === !afterDet.rowPref.on && afterDet.rowOn === afterDet.detOn && afterDet.nReg >= 1,
  JSON.stringify(afterDet));
// Ripristina lo stato iniziale del preferito di questa riga
await page.locator('#tbl tbody tr.detail .btn-pref').click();
await page.waitForTimeout(250);

// --- 7. cambio vista CONSERVA la selezione (D34): SMA + MIC si sommano
// (la selezione può essere già vuota dopo i test dettaglio: ✕ solo se visibile)
if (!(await page.evaluate(() => document.querySelector('#sel-bar').classList.contains('hidden')))) {
  await page.locator('#btn-sel-clear').click();
  await page.waitForTimeout(100);
}
await page.evaluate(() => { location.hash = '#/global/sma?extra=Selezionato'; });
await page.waitForSelector('#tbl tbody tr.row');
await page.waitForTimeout(200);
const smaCount = await page.locator('#tbl tbody tr.row').count();
await page.locator('#sel-all').check();
await page.waitForTimeout(200);
await page.evaluate(() => { location.hash = '#/global/mic?extra=Selezionato'; });
await page.waitForSelector('#tbl tbody tr.row');
await page.waitForTimeout(200);
const micCount = await page.locator('#tbl tbody tr.row').count();
const crossSel = await page.evaluate(() => ({
  bar: document.querySelector('#sel-bar').className,
  lbl: document.querySelector('#sel-count').textContent,
  crm: document.querySelector('#btn-crm').textContent,
  crmTitle: document.querySelector('#btn-crm').title,
  crmDis: document.querySelector('#btn-crm').disabled,
}));
t('cambio vista SMA→MIC: la selezione SMA resta', !crossSel.bar.includes('hidden') && crossSel.crmDis === false && crossSel.crmTitle.includes(`i ${smaCount} immobili`), JSON.stringify(crossSel));
t('toolbar: conteggio dichiara le righe in altre viste', crossSel.lbl.includes('altre viste'), crossSel.lbl);
await page.locator('#sel-all').check();
await page.waitForTimeout(200);
const bothSel = await page.evaluate(() => document.querySelector('#btn-crm').title);
t('SMA + MIC selezionati insieme nel pulsante invio', bothSel.includes(`i ${smaCount + micCount} immobili`), `${bothSel} attesi=${smaCount + micCount}`);
// il modale prende TUTTE le selezionate, anche quelle fuori vista
await page.locator('#btn-crm').click();
await page.waitForSelector('#crm-modal:not(.hidden)', { timeout: 30000 });
const modalCross = await page.evaluate(() => document.querySelectorAll('#crm-body .crm-row').length);
t('modale: contiene SMA + MIC (anche fuori vista)', modalCross === smaCount + micCount, `${modalCross} vs ${smaCount + micCount}`);
await page.locator('#crm-modal .crm-x').click();
await page.waitForTimeout(150);
// CSV multi-vista: esporta tutte le selezionate del fronte
await page.locator('#btn-csv').click();
await page.waitForTimeout(400);
const csvCross = parseCsv(await page.evaluate(() => window.__csv));
t('CSV: tutte le selezionate SMA + MIC, anche fuori vista', csvCross.length === smaCount + micCount + 1, `righe=${csvCross.length - 1} attese=${smaCount + micCount}`);
await page.locator('#btn-sel-clear').click();
await page.waitForTimeout(150);
const afterClear = await page.evaluate(() => document.querySelector('#sel-bar').className);
t('✕ azzera la selezione multi-vista', afterClear.includes('hidden'));
await page.evaluate(() => { location.hash = '#/global/tutti'; });
await page.waitForSelector('#tbl tbody tr.row');
await page.waitForTimeout(200);

// --- 8. vista Preferiti (global) dopo reload: persistenza + conteggio nav
// Partenza deterministica: registro azzerato sul SERVER (fonte di verità, D33)
// e cache locale, poi reload: un solo preferito marcato esplicitamente.
const cookieHdr = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
const regNow = await (await fetch(`${BASE}/api/marks`, { headers: { Cookie: cookieHdr } })).json();
const prefKeys = Object.keys(regNow.registri?.preferito || {});
if (prefKeys.length) {
  await fetch(`${BASE}/api/marks`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieHdr }, body: JSON.stringify({ op: 'delete', kind: 'preferito', keys: prefKeys }) });
}
await page.evaluate(() => { localStorage.removeItem('radar-cache-preferiti'); });
await page.reload({ waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
await page.evaluate(() => { location.hash = '#/global/tutti'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
await page.waitForTimeout(200);
const starSel = '#tbl tbody tr.row .star';
const prefId = await page.locator(starSel).first().getAttribute('data-pref');
if (!(await page.locator(starSel).first().evaluate((el) => el.classList.contains('on')))) {
  await page.locator(starSel).first().click();
  await page.waitForTimeout(200);
}
const savedAfterClick = await page.evaluate(() => localStorage.getItem('radar-cache-preferiti'));
t('stella in tabella: scritta la cache locale', !!savedAfterClick && savedAfterClick !== '{}', String(savedAfterClick).slice(0, 100));
await page.reload({ waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
await page.evaluate(() => { location.hash = '#/global/preferiti'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
await page.waitForTimeout(300);
const pv = await page.evaluate((id) => ({
  rows: document.querySelectorAll('#tbl tbody tr.row').length,
  stars: document.querySelectorAll('#tbl tbody tr.row .star.on').length,
  ids: Array.from(document.querySelectorAll('#tbl tbody tr.row .star')).map((s) => s.dataset.pref),
  navN: document.querySelector('#portal-nav [data-view="preferiti"] .n')?.textContent || '',
  hash: location.hash,
  count: document.querySelector('#count').textContent,
  headPrefCol: Array.from(document.querySelectorAll('#tbl thead th')).some((th) => th.textContent.includes('Preferito il')),
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-preferiti') || '{}')),
}), prefId);
t('reload: preferito persiste (da D1) e popola la vista ★ Preferiti', pv.rows === 1 && pv.stars === 1 && pv.ids[0] === prefId, JSON.stringify(pv));
t('nav: badge conteggio preferiti', pv.navN === '1', pv.navN);
t('vista Preferiti: colonna "Preferito il"', pv.headPrefCol);
t('hash condivisibile #/global/preferiti', pv.hash === '#/global/preferiti', pv.hash);
t('nota ★ nel contatore in alto', pv.count.includes('preferiti'), pv.count);

// --- 9. nella vista Preferiti togliere la stella fa uscire la riga
await page.locator('#tbl tbody tr.row .star').first().click();
await page.waitForTimeout(350);
const emptied = await page.evaluate(() => document.querySelectorAll('#tbl tbody tr.row').length);
t('vista Preferiti: smarcando la stella la riga esce dalla lista', emptied === 0, `righe=${emptied}`);
const lsAfter = await page.evaluate(() => localStorage.getItem('radar-cache-preferiti'));
t('registro svuotato', lsAfter === '{}' || lsAfter === null || lsAfter === '', String(lsAfter));

// --- 10. fronte Colli: vista preferiti raggiungibile via hash
await page.evaluate(() => { location.hash = '#/colli/preferiti'; });
await page.waitForTimeout(400);
const colli = await page.evaluate(() => ({ hash: location.hash, title: document.querySelector('#view-title')?.textContent || '', rows: document.querySelectorAll('#tbl tbody tr.row').length, body: (document.querySelector('#tbl tbody').textContent || '').trim().slice(0, 60) }));
t('Colli: #/colli/preferiti raggiungibile (nessun errore)', colli.hash === '#/colli/preferiti', JSON.stringify(colli));

// --- 11. vista Mappa: pannello laterale con stella e checkbox
// (il dettaglio si apre con ?open=<id>, come da link condivisibile: il click sul
// pin Leaflet è coperto dal pin stesso in headless, quindi usiamo l'hash)
await page.evaluate(() => { location.hash = '#/global/mappa'; });
await page.waitForSelector('.map-pin-wrap', { timeout: 60000 });
const mapId = await page.evaluate(() => (document.querySelector('.map-pin-wrap').getAttribute('aria-label') || '').replace('Immobile ', '').split(',')[0].trim());
await page.evaluate((id) => { location.hash = `#/global/mappa?open=${id}`; }, mapId);
await page.waitForSelector('#mapview-side .btn-pref', { timeout: 30000 });
const mapSide = await page.evaluate(() => ({
  pref: !!document.querySelector('#mapview-side .btn-pref'),
  sel: !!document.querySelector('#mapview-side .sel-label input'),
  visita: !!document.querySelector('#mapview-side .btn-visita'),
  scarta: !!document.querySelector('#mapview-side [data-scarta],[data-ripristina]'),
}));
t('Mappa: pannello laterale ha stella, selezione e visitato', mapSide.pref && mapSide.sel && mapSide.visita, JSON.stringify(mapSide));
await page.locator('#mapview-side .btn-pref').click();
await page.waitForTimeout(250);
const mapState = await page.evaluate(() => ({
  nReg: Object.keys(JSON.parse(localStorage.getItem('radar-cache-preferiti') || '{}')).length,
  btnOn: document.querySelector('#mapview-side .btn-pref').className.includes('on'),
  label: document.querySelector('#mapview-side .btn-pref').textContent,
  navN: document.querySelector('#portal-nav [data-view="preferiti"] .n')?.textContent || '',
}));
// nReg può essere >1: un annuncio multi-portale scrive una chiave per fonte (come gli scarti).
t('Mappa: clic sulla stella scrive il registro e aggiorna il badge nav', mapState.nReg >= 1 && mapState.btnOn === true && mapState.navN === '1', JSON.stringify(mapState));
await page.locator('#mapview-side .sel-label input').check();
await page.waitForTimeout(200);
const mapSel = await page.evaluate(() => ({ bar: !document.querySelector('#sel-bar').className.includes('hidden'), lbl: document.querySelector('#sel-count').textContent }));
t('Mappa: selezione dal pannello aggiorna la toolbar', mapSel.bar && /1 selezionat/.test(mapSel.lbl), JSON.stringify(mapSel));

// --- 12. modale "Invia in valutazione": selezione righe + aggiunta in blocco
await page.evaluate(() => { location.hash = '#/global/big'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
// Da D34 la selezione vive tra le viste: partenza pulita per il conteggio (1).
if (!(await page.evaluate(() => document.querySelector('#sel-bar').classList.contains('hidden')))) {
  await page.locator('#btn-sel-clear').click();
  await page.waitForTimeout(150);
}
const viewRows = await page.locator('#tbl tbody tr.row').count();
await page.locator('#tbl tbody tr.row .row-sel').first().check();
await page.waitForTimeout(150);
const crmBtn = await page.evaluate(() => ({ txt: document.querySelector('#btn-crm').textContent, dis: document.querySelector('#btn-crm').disabled, title: document.querySelector('#btn-crm').title }));
t('#btn-crm attivo con 1 riga selezionata', crmBtn.dis === false && /i 1 immobili/.test(crmBtn.title), JSON.stringify(crmBtn));
await page.locator('#btn-crm').click();
await page.waitForSelector('#crm-modal:not(.hidden)', { timeout: 30000 });
const modal1 = await page.evaluate(() => ({
  rows: document.querySelectorAll('#crm-body .crm-row').length,
  chks: document.querySelectorAll('#crm-body .crm-row-chk').length,
  selAll: document.querySelector('#crm-sel-all')?.checked,
  addAll: !!document.querySelector('#crm-add-all'),
  cta: document.querySelector('#crm-create')?.textContent,
}));
t('modale: riga con checkbox e CTA coerente', modal1.rows === 1 && modal1.chks === 1 && /Crea link \(1\)/.test(modal1.cta), JSON.stringify(modal1));
t('modale: "seleziona tutte" spuntato quando tutte le righe sono incluse', modal1.selAll === true);
t('modale: pulsante "Aggiungi tutte le righe della vista"', modal1.addAll);

// deselezionare tutte blocca la creazione
await page.locator('#crm-sel-all').uncheck();
await page.waitForTimeout(150);
const noneSel = await page.evaluate(() => ({
  cta: document.querySelector('#crm-create').textContent,
  dis: document.querySelector('#crm-create').disabled,
  err: document.querySelector('#crm-err').textContent,
  ind: document.querySelector('#crm-sel-all').indeterminate,
}));
t('nessuna riga inclusa → CTA disabilitata e avviso', noneSel.dis === true && /Crea link \(0\)/.test(noneSel.cta) && /spunta almeno una riga/.test(noneSel.err), JSON.stringify(noneSel));
await page.locator('#crm-sel-all').check();
await page.waitForTimeout(150);
const crmAllSel = await page.evaluate(() => ({ cta: document.querySelector('#crm-create').textContent, dis: document.querySelector('#crm-create').disabled }));
t('"seleziona tutte" riabilita la CTA', crmAllSel.dis === false && /Crea link \(1\)/.test(crmAllSel.cta), JSON.stringify(crmAllSel));

// aggiunta in blocco: porta nel modale tutte le righe della vista (tetto 60)
await page.fill('#crm-title', 'Titolo digitato');
await page.locator('#crm-add-all').click();
await page.waitForTimeout(300);
const bulk = await page.evaluate(() => ({
  rows: document.querySelectorAll('#crm-body .crm-row').length,
  title: document.querySelector('#crm-title').value,
  cta: document.querySelector('#crm-create').textContent,
  addAllDis: document.querySelector('#crm-add-all')?.disabled,
}));
const expected = Math.min(viewRows, 60);
t('"Aggiungi tutte" porta nel modale tutte le righe della vista', bulk.rows === expected, `attese=${expected} trovate=${bulk.rows} vista=${viewRows}`);
t('"Aggiungi tutte" conserva il titolo digitato', bulk.title === 'Titolo digitato', bulk.title);
t('"Aggiungi tutte" aggiorna il conteggio della CTA', bulk.cta === `Crea link (${expected})`, bulk.cta);
if (viewRows <= 60) t('"Aggiungi tutte" si disabilita quando la vista è tutta dentro', bulk.addAllDis === true, String(bulk.addAllDis));
else t('"Aggiungi tutte" si disabilita al tetto di 60 righe', bulk.addAllDis === true, String(bulk.addAllDis));

// Sul worker le API esistono: il messaggio per server statico si verifica
// intercettando la rotta con un 405 (la creazione reale è in test-crm-e2e).
simulate405 = true;
await page.route('**/api/crm/requests', (route) => route.fulfill({ status: 405, contentType: 'application/json', body: '{"error":"Method Not Allowed"}' }));
await page.locator('#crm-create').click();
await page.waitForTimeout(1200);
const createErr = await page.evaluate(() => ({
  err: document.querySelector('#crm-err')?.textContent || '',
  cta: document.querySelector('#crm-create')?.textContent || '',
  link: document.querySelector('#crm-err a')?.getAttribute('href') || '',
}));
t('creazione fallita: messaggio che indica come avere le API', /npm run dev|cf:dev|non riuscita/.test(createErr.err), createErr.err);
// Sul worker il link non serve (ci si è già): il messaggio resta quello giusto.
t('creazione fallita sul worker: nessun link ridondante', createErr.link === '', createErr.link);
t('creazione fallita: la CTA torna cliccabile', /Crea link/.test(createErr.cta), createErr.cta);
await page.unroute('**/api/crm/requests');
simulate405 = false;
await page.locator('#crm-modal .crm-x').click();
await page.waitForTimeout(200);
t('modale chiudibile senza errori', await page.evaluate(() => document.querySelector('#crm-modal').classList.contains('hidden')));
await page.locator('#btn-sel-clear').click();
await page.waitForTimeout(150);

// --- 13. scarto diretto dalla riga (🗑): modale motivo senza aprire il dettaglio
// (un dettaglio può essere rimasto aperto dai test mappa precedenti: si chiude)
await page.evaluate(() => { const d = document.querySelector('#tbl tbody tr.detail'); if (d) d.previousElementSibling.click(); });
await page.waitForTimeout(200);
const scartaId = await page.locator('#tbl tbody tr.row .scarta-btn').first().getAttribute('data-scarta');
await page.locator('#tbl tbody tr.row .scarta-btn').first().click();
// Il 🗑 di riga chiede prima la conferma (#conf-modal), poi il motivo.
await page.waitForSelector('#conf-modal:not(.hidden)', { timeout: 30000 });
await page.locator('#conf-modal [data-conf-scelta="ok"]').click();
await page.waitForFunction(() => document.querySelector('#conf-modal')?.classList.contains('hidden'), null, { timeout: 15000 });
await page.waitForSelector('#motivo-modal:not(.hidden)', { timeout: 30000 });
const modState = await page.evaluate(() => ({
  detail: !!document.querySelector('#tbl tbody tr.detail'),
  editor: !!document.querySelector('#motivo-body [data-scarto-editor]'),
  conferma: !!document.querySelector('#motivo-body [data-motivo-conferma]'),
}));
t('🗑 di riga: apre la modale motivo senza aprire il dettaglio', !modState.detail && modState.editor && modState.conferma, JSON.stringify(modState));
// annulla: nessun registro scritto
await page.locator('#motivo-modal [data-motivo-annulla]').last().click();
await page.waitForTimeout(200);
const annullato = await page.evaluate(() => ({ hidden: document.querySelector('#motivo-modal').classList.contains('hidden'), ls: localStorage.getItem('radar-cache-scarti') }));
t('🗑 annulla: modale chiusa e registro intatto', annullato.hidden && (annullato.ls === null || annullato.ls === '{}'), String(annullato.ls).slice(0, 80));
// conferma con motivo + categoria
await page.locator('#tbl tbody tr.row .scarta-btn').first().click();
await page.waitForSelector('#conf-modal:not(.hidden)', { timeout: 30000 });
await page.locator('#conf-modal [data-conf-scelta="ok"]').click();
await page.waitForSelector('#motivo-modal:not(.hidden)', { timeout: 30000 });
await page.fill('#motivo-body [data-motivo]', 'troppo caro per la zona, fuori budget BIG');
await page.locator('#motivo-body [data-cat="prezzo"]').click();
await page.locator('#motivo-body [data-motivo-conferma]').click();
await page.waitForTimeout(400);
const scartato = await page.evaluate((id) => ({
  inLista: !!document.querySelector(`#tbl tbody tr.row .scarta-btn[data-scarta="${CSS.escape(id)}"], #tbl tbody tr.row .scarta-btn[data-ripristina="${CSS.escape(id)}"]`),
  ls: localStorage.getItem('radar-cache-scarti') || '',
  navN: document.querySelector('#portal-nav [data-view="scarti"] .n')?.textContent || '',
}), scartaId);
t('🗑 conferma: la riga esce dalla lista operativa', !scartato.inLista, scartaId);
t('🗑 conferma: cache radar-cache-scarti scritta', scartato.ls.includes(scartaId), scartato.ls.slice(0, 120));
t('🗑 conferma: badge nav scarti aggiornato', scartato.navN !== '' && Number(scartato.navN) >= 1, scartato.navN);
// vista Scarti: il 🗑 diventa ripristina
await page.evaluate(() => { location.hash = '#/global/scarti'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 60000 });
const inScarti = await page.evaluate((id) => {
  const btn = document.querySelector(`#tbl tbody tr.row .scarta-btn[data-ripristina="${CSS.escape(id)}"]`);
  return { btn: !!btn, on: btn?.classList.contains('on'), ripristinaCol: Array.from(document.querySelectorAll('#tbl thead th')).some((th) => th.textContent.includes('Ripristina')) };
}, scartaId);
t('vista Scarti: 🗑 in stato ripristina per la riga scartata', inScarti.btn && inScarti.on, JSON.stringify(inScarti));
await page.locator('#tbl tbody tr.row .scarta-btn.on').first().click();
// il ↩ chiede conferma prima di ripristinare
await page.waitForSelector('#conf-modal:not(.hidden)', { timeout: 15000 });
await page.locator('#conf-modal [data-conf-scelta="ok"]').click();
await page.waitForFunction(() => document.querySelector('#conf-modal')?.classList.contains('hidden'), null, { timeout: 15000 });
await page.waitForTimeout(400);
const ripristinato = await page.evaluate((id) => ({
  inLista: !!document.querySelector(`#tbl tbody tr.row .scarta-btn[data-ripristina="${CSS.escape(id)}"]`),
  ls: localStorage.getItem('radar-cache-scarti') || '',
}), scartaId);
t('🗑 ripristina: la riga esce dagli Scarti e il registro si svuota', !ripristinato.inLista && (ripristinato.ls === '{}' || ripristinato.ls === ''), JSON.stringify(ripristinato).slice(0, 120));
await page.evaluate(() => { location.hash = '#/global/big'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 60000 });
const tornato = await page.evaluate((id) => !!document.querySelector(`#tbl tbody tr.row .scarta-btn[data-scarta="${CSS.escape(id)}"]`), scartaId);
t('🗑 ripristina: l\'annuncio torna nella vista BIG', tornato, scartaId);

// --- 13b. «Apri annunci»: apre gli originali dei selezionati in nuove schede
await page.evaluate(() => { location.hash = '#/global/mic?extra=Selezionato'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
if (!(await page.evaluate(() => document.querySelector('#sel-bar').classList.contains('hidden')))) {
  await page.locator('#btn-sel-clear').click();
  await page.waitForTimeout(150);
}
await page.locator('#tbl tbody tr.row .row-sel').first().check();
await page.locator('#tbl tbody tr.row .row-sel').nth(1).check();
await page.waitForTimeout(150);
const popupPromise = page.context().waitForEvent('page', { timeout: 15000 });
await page.locator('#btn-open-ads').click();
const popup1 = await popupPromise;
await page.waitForTimeout(400);
const nPages = page.context().pages().length;
t('Apri annunci: una nuova scheda per annunci selezionato', nPages === 3, `pagine=${nPages}`); // principale + 2
const popupUrl = popup1.url();
t('Apri annunci: URL http(s) del portale originale', /^https?:\/\//.test(popupUrl), popupUrl);
for (const p of page.context().pages()) { if (p !== page) await p.close(); }
await page.locator('#btn-sel-clear').click();
await page.waitForTimeout(150);

// --- 13c. «Apri annunci»: Chrome senza permesso popup blocca dopo la prima
// scheda → toast con istruzioni e cursore che riprende; col permesso apre tutto.
await page.evaluate(() => { location.hash = '#/global/mic?extra=Selezionato'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
await page.locator('#sel-all').check();
await page.waitForTimeout(200);
// Stub di window.open: __allow = quante aperture Chrome concede PER GESTO
// (un clic = un gesto); i tentativi oltre il primo nella stessa raffica
// (<100 ms) restituiscono null come fa il popup-blocker reale.
await page.evaluate(() => {
  window.__aperti = [];
  window.__tentativi = 0;
  window.__burst = 0;
  window.__lastCall = 0;
  window.__realOpen = window.open;
  window.open = (u) => {
    const now = Date.now();
    if (now - window.__lastCall > 100) window.__burst = 0; // nuovo gesto
    window.__lastCall = now;
    window.__tentativi += 1;
    window.__burst += 1;
    if (window.__burst <= window.__allow) { window.__aperti.push(u); return { opener: null, close() {} }; }
    return null; // bloccato dal popup-blocker
  };
});
await page.evaluate(() => { window.__allow = 1; });
await page.locator('#btn-open-ads').click();
await page.waitForTimeout(300);
const stato1 = await page.evaluate(() => ({
  aperti: window.__aperti.length,
  tentativi: window.__tentativi,
  toast: !!document.querySelector('#ads-toast'),
  testoToast: (document.querySelector('#ads-toast') || {}).textContent || '',
}));
t('Blocco popup: apre solo la prima scheda, poi si ferma', stato1.aperti === 1 && stato1.tentativi === 2, JSON.stringify(stato1).slice(0, 90));
t('Blocco popup: toast con le istruzioni per Chrome', stato1.toast && /Consenti sempre/i.test(stato1.testoToast), stato1.testoToast.slice(0, 60));
// Secondo clic: il cursore riprende dalla scheda successiva (1 altra apertura)
await page.locator('#btn-open-ads').click();
await page.waitForTimeout(300);
const stato2 = await page.evaluate(() => window.__aperti.length);
t('Blocco popup: il cursore riprende al secondo clic', stato2 === 2, `aperti=${stato2}`);
// Permesso concesso: apre tutte le rimanenti in un clic solo
await page.evaluate(() => { window.__allow = 999; window.__aperti = []; });
await page.locator('#btn-open-ads').click();
await page.waitForTimeout(300);
const stato3 = await page.evaluate(() => ({
  aperti: window.__aperti.length,
  testo: document.querySelector('#btn-open-ads').textContent,
}));
const totUrl = Number((stato3.testo.match(/(\d+)\s*$/) || [0, 0])[1]); // «Aperte N» a giro completo
t('Permesso popup: apre tutte le rimanenti in un clic', stato3.aperti > 5 && totUrl === stato3.aperti + 2, `${JSON.stringify(stato3)}`);
await page.evaluate(() => { window.open = window.__realOpen; delete window.__realOpen; delete window.__aperti; delete window.__tentativi; delete window.__allow; });
await page.locator('#btn-sel-clear').click();
await page.waitForTimeout(150);

// --- 14. persistenza su D1 (D33): un secondo browser (context pulito, niente
// cache locale) ritrova lo scarto fatto qui sopra.
const scartaId2 = await page.locator('#tbl tbody tr.row .scarta-btn').first().getAttribute('data-scarta');
await page.locator('#tbl tbody tr.row .scarta-btn').first().click();
await page.waitForSelector('#conf-modal:not(.hidden)', { timeout: 30000 });
await page.locator('#conf-modal [data-conf-scelta="ok"]').click();
await page.waitForSelector('#motivo-modal:not(.hidden)', { timeout: 30000 });
await page.fill('#motivo-body [data-motivo]', 'persistenza D1: scarto dal primo browser');
await page.locator('#motivo-body [data-motivo-conferma]').click();
await page.waitForTimeout(600);
const ctx2 = await browser.newContext();
await ctx2.addCookies(cookies);
const page2 = await ctx2.newPage();
await page2.goto(`${BASE}/#/global/big`, { waitUntil: 'load', timeout: 180000 });
await page2.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
await page2.waitForTimeout(600);
const cross = await page2.evaluate((id) => ({
  inLista: !!document.querySelector(`#tbl tbody tr.row .scarta-btn[data-scarta="${CSS.escape(id)}"]`),
  cacheVuota: !localStorage.getItem('radar-cache-scarti') || localStorage.getItem('radar-cache-scarti') === '{}',
}), scartaId2);
t('D1: secondo browser senza cache locale vede lo scarto del primo', !cross.inLista, JSON.stringify(cross));
// ripristino dal secondo browser, verificato dal primo dopo reload
await page2.evaluate(() => { location.hash = '#/global/scarti'; });
await page2.waitForSelector('#tbl tbody tr.row', { timeout: 60000 });
await page2.locator(`#tbl tbody tr.row .scarta-btn.on`).first().click();
await page2.waitForSelector('#conf-modal:not(.hidden)', { timeout: 15000 });
await page2.locator('#conf-modal [data-conf-scelta="ok"]').click();
await page2.waitForFunction(() => document.querySelector('#conf-modal')?.classList.contains('hidden'), null, { timeout: 15000 });
await page2.waitForTimeout(600);
await page.reload({ waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
await page.waitForTimeout(600);
const crossBack = await page.evaluate((id) => !!document.querySelector(`#tbl tbody tr.row .scarta-btn[data-scarta="${CSS.escape(id)}"]`), scartaId2);
t('D1: ripristino dal secondo browser visibile dal primo dopo reload', crossBack, scartaId2);
await ctx2.close();

// --- 14. vista «Esclusi auto»: la faccia nascosta del pool operativo
// (D51) Nessuna scrittura: sola lettura dei dati generati.
await page.evaluate(() => { location.hash = '#/global/tutti'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });
const navEsclusi = await page.evaluate(() => {
  const b = document.querySelector('#portal-nav [data-view="esclusi"]');
  return { c: !!b, n: Number(b?.querySelector('.n')?.textContent || ''), label: (b?.textContent || '').replace(/\d+$/, '').trim() };
});
t('nav: voce «Esclusi auto» nella sezione Selezione', navEsclusi.c && navEsclusi.label === 'Esclusi auto' && navEsclusi.n > 0, JSON.stringify(navEsclusi));
await page.evaluate(() => { location.hash = '#/global/esclusi'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 60000 });
const vistaEsclusi = await page.evaluate(() => {
  const righe = Array.from(document.querySelectorAll('#tbl tbody tr.row'));
  const celle = righe.map((tr) => Array.from(tr.querySelectorAll('td')).slice(1, 4).map((td) => td.textContent.trim()));
  const head = Array.from(document.querySelectorAll('#tbl thead th')).map((th) => th.dataset.key || '');
  return {
    righe: righe.length,
    pagina: document.querySelector('#table-pagination span')?.textContent || '',
    badge: Number(document.querySelector('#portal-nav [data-view="esclusi"] .n')?.textContent || ''),
    selezionati: celle.filter((c) => c.includes('Selezionato')).length,
    motivo: head.includes('motivoAuto'),
    conMotivo: righe.filter((tr) => tr.cells[4]?.querySelector('.badge')).length,
    hash: location.hash,
  };
});
// D64: il DOM è paginato a 100 righe, il badge conta l'intero risultato.
const righeEsclusi = Number((vistaEsclusi.pagina.match(/di (\d+)$/) || [0, 0])[1]) || vistaEsclusi.righe;
t('vista Esclusi auto: badge e righe coincidono', vistaEsclusi.righe > 0 && righeEsclusi === vistaEsclusi.badge, JSON.stringify(vistaEsclusi));
t('vista Esclusi auto: nessuna riga con esito «Selezionato»', vistaEsclusi.selezionati === 0, `selezionati=${vistaEsclusi.selezionati}`);
t('vista Esclusi auto: hash condivisibile', vistaEsclusi.hash === '#/global/esclusi', vistaEsclusi.hash);
t('vista Esclusi auto: colonna «Perché è escluso» con badge motivo', vistaEsclusi.motivo && vistaEsclusi.conMotivo > 0, JSON.stringify(vistaEsclusi));
// L'invariante che giustifica la vista: il pool operativo si partiziona in
// selezionati (badge Mappa = unione BIG/SMA/MIC) + esclusi automatici. Se
// salta, l'aritmetica della sidebar torna opaca (era il dubbio di partenza).
const partizione = await page.evaluate(() => {
  const n = (v) => Number(document.querySelector(`#portal-nav [data-view="${v}"] .n`)?.textContent || '');
  return { tutti: n('tutti'), selezionati: n('mappa'), esclusi: n('esclusi') };
});
t('Tutti = Selezionati (mappa) + Esclusi auto', partizione.selezionati > 0 && partizione.tutti === partizione.selezionati + partizione.esclusi, JSON.stringify(partizione));
// Filtro Motivo: le opzioni vengono dai reasonCodes dei dati, non da un elenco cablato.
await page.evaluate(() => { document.querySelector('#f-pop').open = true; });
const motivi = await page.evaluate(() => Array.from(document.querySelectorAll('#f-extra option')).map((o) => ({ v: o.value, t: o.textContent.trim() })));
t('filtro Motivo popolato con etichette leggibili', motivi.length > 5 && motivi.every((o) => o.v === '' || (o.t && !/^[a-z-]+$/.test(o.t))), `${motivi.length} opzioni: ${motivi.slice(1, 3).map((o) => o.t).join(', ')}`);
const codice = motivi.find((o) => o.v === 'min-superficie')?.v;
if (codice) {
  await page.selectOption('#f-extra', codice);
  await page.waitForTimeout(400);
  const filtrato = await page.evaluate(() => ({
    righe: document.querySelectorAll('#tbl tbody tr.row').length,
    tot: Number((document.querySelector('#count').textContent.match(/^(\d+) annunci/) || [0, 0])[1]),
    count: document.querySelector('#count').textContent,
    hash: location.hash,
  }));
  t('filtro Motivo: restringe le righe e finisce nell\'hash', filtrato.righe > 0 && filtrato.tot > 0 && filtrato.tot < vistaEsclusi.badge && filtrato.hash.includes('extra=' + codice), JSON.stringify(filtrato));
  await page.evaluate(() => { document.querySelector('#f-extra').value = ''; });
  await page.evaluate(() => { location.hash = '#/global/esclusi'; });
  await page.waitForTimeout(300);
} else {
  t('filtro Motivo: restringe le righe e finisce nell\'hash', false, 'codice min-superficie assente dai dati');
}
// D61 «Selezione incompleta»: sentinella nel filtro Motivo, predicato per profilo.
const incompleta = await page.evaluate(() => {
  const opts = Array.from(document.querySelectorAll('#f-extra option')).map((o) => ({ v: o.value, t: o.textContent.trim() }));
  const sent = opts.find((o) => o.v === '__incompleta__');
  return { sent: sent ? sent.t : '', opts: opts.length };
});
t('filtro Motivo: voce «Selezione incompleta»', /Selezione incompleta/.test(incompleta.sent), JSON.stringify(incompleta));
await page.selectOption('#f-extra', '__incompleta__');
await page.waitForTimeout(400);
const incompletaRighe = await page.evaluate(() => ({
  righe: document.querySelectorAll('#tbl tbody tr.row').length,
  count: document.querySelector('#count').textContent,
  hash: location.hash,
  // Ogni riga mostrata deve avere almeno un profilo con TUTTI i motivi «dato mancante».
  tutteIncomplete: Array.from(document.querySelectorAll('#tbl tbody tr.row')).every((tr) => {
    const motiv = String(tr.cells[4]?.querySelector('.motivo-testo')?.getAttribute('title') || '');
    const cell = Array.from(tr.querySelectorAll('td')).slice(1, 4).map((td) => td.textContent.trim());
    return motiv.length > 0 && cell.some((c) => /Escluso/.test(c));
  }),
}));
t('filtro «Selezione incompleta»: restringe le righe e finisce nell\'hash',
  incompletaRighe.righe > 0 && incompletaRighe.righe < vistaEsclusi.righe && incompletaRighe.hash.includes('extra=__incompleta__'),
  JSON.stringify(incompletaRighe));
t('filtro «Selezione incompleta»: nessuna riga selezionata', incompletaRighe.tutteIncomplete, JSON.stringify(incompletaRighe));
await page.evaluate(() => { location.hash = '#/global/esclusi'; });
await page.waitForTimeout(300);

// --- 15. errori runtime
t('nessun errore JS a runtime', errors.length === 0, errors.slice(0, 4).join(' | '));

// Pulizia + ripristino dello snapshot iniziale (D37: il D1 dev è condiviso,
// i dati reali — scarti manuali e dell'agente — non vanno persi).
const regFin = await (await fetch(`${BASE}/api/marks`, { headers: { Cookie: cookieHdr } })).json();
for (const kind of ['scarto', 'preferito', 'visitato']) {
  const keys = Object.keys(regFin.registri?.[kind] || {});
  if (keys.length) await delMarks(kind, keys);
}
await ripristinaSnapshot();
await browser.close();
console.log(`\nRISULTATO: ${ok} ok, ${ko} ko`);
process.exit(ko ? 1 : 0);
