// Scala del carattere (site-src/font.js) sul sito GENERATO, con viewport da
// smartphone: verifica che il selettore #f-font esista, che la scelta persista in
// localStorage (radar-fs), che --fs agisca sulle font-size reali (non solo sulla
// custom property) e che il layout non introduca scroll orizzontale.
// Richiede `node build-site.mjs` prima.
// Uso: node test-font-mobile.mjs  (exit 0 = tutto verde)
import { chromium, devices } from 'playwright';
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
const ctx = await browser.newContext({ ...devices['iPhone 12'], locale: 'it-IT' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('/api/chat/status')) errors.push('console: ' + m.text()); });

await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
await page.evaluate(() => { location.hash = '#/global/big'; });
await page.waitForSelector('#tbl tbody tr.row', { timeout: 90000 });

// --- 1. il controllo esiste, è popolato e parte da 100%
const sel = await page.evaluate(() => {
  const s = document.querySelector('#f-font');
  return s ? { n: s.options.length, vals: Array.from(s.options).map((o) => o.value), cur: s.value, label: s.selectedOptions[0].textContent } : null;
});
t('#f-font presente e popolato con 8 livelli', !!sel && sel.n === 8, JSON.stringify(sel));
t('default 100% (normale)', !!sel && sel.cur === '100' && /100%/.test(sel.label), JSON.stringify(sel && sel.label));
t('livelli 75→150 (compatte 75/90 + passi di 10)', !!sel && sel.vals.join(',') === '75,90,100,110,120,130,140,150', sel && sel.vals.join(','));

// --- 2. il testo scala davvero (misura il font computato, non la variabile)
const misura = () => page.evaluate(() => {
  const px = (elm) => parseFloat(getComputedStyle(elm).fontSize);
  const tr = document.querySelector('#tbl tbody tr.row');
  return {
    body: px(document.body),
    th: px(document.querySelector('#tbl thead th')),
    row: px(tr),
    fsVar: getComputedStyle(document.documentElement).getPropertyValue('--fs').trim(),
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  };
});
const base = await misura();
t('a 100% il body è 14px', Math.abs(base.body - 14) < 0.5, `body=${base.body}`);
t('--fs a 100% vale 1', base.fsVar === '1', `--fs=${base.fsVar}`);

// Nuove tacche compatte (sotto 100%): il testo si rimpicciolisce davvero e il
// layout non guadagna scroll orizzontale.
await page.selectOption('#f-font', '75');
await page.waitForTimeout(250);
const piccolo = await misura();
t('a 75% il body è 10.5px', Math.abs(piccolo.body - 10.5) < 0.5, `body=${piccolo.body}`);
t('--fs a 75% vale 0.75', piccolo.fsVar === '0.75', `--fs=${piccolo.fsVar}`);
t('nessuno scroll orizzontale a 75%', piccolo.scrollW <= piccolo.clientW + 2, `scrollW=${piccolo.scrollW} clientW=${piccolo.clientW}`);

await page.selectOption('#f-font', '90');
await page.waitForTimeout(250);
const medio = await misura();
t('a 90% il body è 12.6px', Math.abs(medio.body - 12.6) < 0.5, `body=${medio.body}`);

await page.selectOption('#f-font', '130');
await page.waitForTimeout(250);
const grande = await misura();
t('a 130% il body è 18.2px', Math.abs(grande.body - 18.2) < 0.6, `body=${grande.body}`);
t('a 130% la tabella segue la scala', grande.th > base.th * 1.25 && grande.row > base.row * 1.25, `th ${base.th}→${grande.th}, riga ${base.row}→${grande.row}`);
t('--fs a 130% vale 1.3', grande.fsVar === '1.3', `--fs=${grande.fsVar}`);
t('la scelta persiste in localStorage', await page.evaluate(() => localStorage.getItem('radar-fs')) === '130');

// Il layout non deve guadagnare scroll orizzontale: le colonne restano, il testo cresce.
t('nessuno scroll orizzontale nuovo a 130%', grande.scrollW <= grande.clientW + 2, `scrollW=${grande.scrollW} clientW=${grande.clientW}`);

// --- 3. la scelta sopravvive al reload (è applicata prima del CSS)
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
const dopo = await misura();
t('dopo il reload resta 130%', Math.abs(dopo.body - 18.2) < 0.6 && dopo.fsVar === '1.3', `body=${dopo.body} --fs=${dopo.fsVar}`);
t('il selettore riflette il valore salvato', await page.inputValue('#f-font') === '130');

// --- 4. valore fuori scala: si torna al default, il CSS non si rompe
await page.evaluate(() => { localStorage.setItem('radar-fs', '9999'); });
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
const clamp = await misura();
t('valore fuori scala limitato a 150%', Math.abs(clamp.body - 21) < 0.8, `body=${clamp.body} --fs=${clamp.fsVar}`);

await page.evaluate(() => { localStorage.setItem('radar-fs', 'spazzatura'); });
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('#portal-nav .nav-item', { timeout: 90000 });
const rotto = await misura();
t('valore non numerico torna a 100%', Math.abs(rotto.body - 14) < 0.5 && rotto.fsVar === '1', `body=${rotto.body} --fs=${rotto.fsVar}`);

t('nessun errore JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
console.log(`\n${ok} passati, ${ko} falliti`);
process.exit(ko ? 1 : 0);