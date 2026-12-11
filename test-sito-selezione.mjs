// Verifica runtime (Playwright headless) di selezione export + preferiti a
// stella sul sito GENERATO (D26). Richiede `node build-site.mjs` prima:
// apre site/index.html da file:// e guida l'UI come un utente.
// Uso: node test-sito-selezione.mjs  (exit 0 = tutto verde)
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const siteIndex = path.join(root, 'site', 'index.html');
if (!fs.existsSync(siteIndex)) {
  console.error('sito non generato: lancia prima `node build-site.mjs`');
  process.exit(2);
}
const url = pathToFileURL(siteIndex).href;

let ok = 0, ko = 0;
const t = (name, cond, extra = '') => {
  if (cond) { ok++; console.log(`✅ ${name}`); }
  else { ko++; console.log(`❌ ${name}${extra ? ' — ' + extra : ''}`); }
};

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
// Il fetch di /api/chat/status fallisce sempre su file:// (comportamento noto, pre-esistente).
// Il fetch delle API fallisce sempre su file:// (nessun server): il test del
// modale verifica proprio il messaggio d'errore dedicato.
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('/api/chat/status') && !m.text().includes('/api/crm')) errors.push('console: ' + m.text()); });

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

// --- 1. struttura: celle di servizio in testa e in ogni riga
const head = await page.evaluate(() => Array.from(document.querySelectorAll('#tbl thead th')).map((th) => th.dataset.key || th.textContent.trim()));
t('thead: prime tre colonne di servizio __sel/__pref/__vis', head[0] === '__sel' && head[1] === '__pref' && head[2] === '__vis', JSON.stringify(head.slice(0, 4)));
const rowCount = await page.locator('#tbl tbody tr.row').count();
const svcOk = await page.evaluate(() => Array.from(document.querySelectorAll('#tbl tbody tr.row')).every((tr) => tr.querySelectorAll('td.svc').length === 3 && tr.querySelector('.row-sel') && tr.querySelector('.star') && tr.querySelector('.visita-btn')));
t('ogni riga ha checkbox + stella + visitato', svcOk && rowCount > 0, `righe=${rowCount}`);
t('CSV non contiene le colonne di servizio', !head.slice(3).some((h) => h.includes('__')));

// --- 2. stella: segna un preferito senza aprire il dettaglio
const firstId = await page.locator('#tbl tbody tr.row .star').first().getAttribute('data-pref');
await page.locator('#tbl tbody tr.row .star').first().click();
await page.waitForTimeout(150);
const st1 = await page.evaluate((id) => {
  const btn = document.querySelector(`#tbl tbody tr.row .star[data-pref="${CSS.escape(id)}"]`);
  return { cls: btn.className, txt: btn.textContent, expanded: !!document.querySelector('#tbl tbody tr.detail'), ls: localStorage.getItem('radar-preferiti') };
}, firstId);
t('stella → piena e .on', st1.txt === '★' && st1.cls.includes('on'), st1.txt + ' / ' + st1.cls);
t('clic sulla stella NON apre il dettaglio', !st1.expanded);
t('localStorage radar-preferiti popolato', !!st1.ls && st1.ls.includes(firstId), String(st1.ls).slice(0, 120));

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
t('CSV: le colonne di servizio non finiscono nel file', !csvRows[0].some((h) => h.startsWith('__') || h === '★' || h === '🏠'), csvRows[0].slice(0, 3).join('|'));

// --- 5. sel-all e persistenza al riordino
await page.locator('#sel-all').check();
await page.waitForTimeout(200);
const allSel = await page.evaluate(() => ({ n: document.querySelectorAll('#tbl tbody tr.row.is-selected').length, tot: document.querySelectorAll('#tbl tbody tr.row').length, lbl: document.querySelector('#sel-count').textContent }));
t('#sel-all seleziona tutte le righe visibili', allSel.n === allSel.tot && allSel.tot > 2, `${allSel.n}/${allSel.tot}`);
const nth = await page.locator('#tbl thead th').nth(4).getAttribute('data-key');
await page.locator('#tbl thead th').nth(4).click();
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
  const reg = JSON.parse(localStorage.getItem('radar-preferiti') || '{}');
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

// --- 7. cambio vista azzera la selezione
await page.locator('#tbl tbody tr.row .row-sel').first().check();
await page.waitForTimeout(100);
await page.evaluate(() => { location.hash = '#/global/tutti'; });
await page.waitForSelector('#tbl tbody tr.row');
await page.waitForTimeout(200);
const afterNav = await page.evaluate(() => ({ bar: document.querySelector('#sel-bar').className, n: document.querySelectorAll('#tbl tbody tr.row.is-selected').length }));
t('cambio vista azzera la selezione', afterNav.bar.includes('hidden') && afterNav.n === 0, JSON.stringify(afterNav));

// --- 8. vista Preferiti (global) dopo reload: persistenza + conteggio nav
// Partenza deterministica: registro azzerato ANCHE in memoria (reload), poi un
// solo preferito marcato esplicitamente (clic solo se la stella è vuota).
await page.evaluate(() => { localStorage.removeItem('radar-preferiti'); });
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
const savedAfterClick = await page.evaluate(() => localStorage.getItem('radar-preferiti'));
t('stella in tabella: scritto il registro localStorage', !!savedAfterClick && savedAfterClick !== '{}', String(savedAfterClick).slice(0, 100));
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
  reg: Object.keys(JSON.parse(localStorage.getItem('radar-preferiti') || '{}')),
}), prefId);
t('reload: preferito persiste e popola la vista ★ Preferiti', pv.rows === 1 && pv.stars === 1 && pv.ids[0] === prefId, JSON.stringify(pv));
t('nav: badge conteggio preferiti', pv.navN === '1', pv.navN);
t('vista Preferiti: colonna "Preferito il"', pv.headPrefCol);
t('hash condivisibile #/global/preferiti', pv.hash === '#/global/preferiti', pv.hash);
t('nota ★ nel contatore in alto', pv.count.includes('preferiti'), pv.count);

// --- 9. nella vista Preferiti togliere la stella fa uscire la riga
await page.locator('#tbl tbody tr.row .star').first().click();
await page.waitForTimeout(350);
const emptied = await page.evaluate(() => document.querySelectorAll('#tbl tbody tr.row').length);
t('vista Preferiti: smarcando la stella la riga esce dalla lista', emptied === 0, `righe=${emptied}`);
const lsAfter = await page.evaluate(() => localStorage.getItem('radar-preferiti'));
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
  nReg: Object.keys(JSON.parse(localStorage.getItem('radar-preferiti') || '{}')).length,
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
const viewRows = await page.locator('#tbl tbody tr.row').count();
await page.locator('#tbl tbody tr.row .row-sel').first().check();
await page.waitForTimeout(150);
const crmBtn = await page.evaluate(() => ({ txt: document.querySelector('#btn-crm').textContent, dis: document.querySelector('#btn-crm').disabled }));
t('#btn-crm attivo con 1 riga selezionata', crmBtn.dis === false && /\(1\)/.test(crmBtn.txt), JSON.stringify(crmBtn));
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

// su file:// le API non esistono: il messaggio deve indirizzare al worker locale
await page.locator('#crm-create').click();
await page.waitForTimeout(1200);
const createErr = await page.evaluate(() => ({ err: document.querySelector('#crm-err')?.textContent || '', cta: document.querySelector('#crm-create')?.textContent || '' }));
t('creazione fallita: messaggio che indica come avere le API', /cf:dev|non riuscita/.test(createErr.err), createErr.err);
t('creazione fallita: la CTA torna cliccabile', /Crea link/.test(createErr.cta), createErr.cta);
await page.locator('#crm-modal .crm-x').click();
await page.waitForTimeout(200);
t('modale chiudibile senza errori', await page.evaluate(() => document.querySelector('#crm-modal').classList.contains('hidden')));
await page.locator('#btn-sel-clear').click();
await page.waitForTimeout(150);

// --- 13. errori runtime
t('nessun errore JS a runtime', errors.length === 0, errors.slice(0, 4).join(' | '));

// Pulizia: il test non lascia preferiti nel profilo del browser.
await page.evaluate(() => localStorage.removeItem('radar-preferiti'));
await browser.close();
console.log(`\nRISULTATO: ${ok} ok, ${ko} ko`);
process.exit(ko ? 1 : 0);
