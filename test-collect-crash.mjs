// Test E1/E12: pre-filtro card flatsearch (esclusioneCard) + verifica statica
// del runner crash-safe. runPortal lancia Playwright (launchPortal): non è
// testabile senza browser, quindi il runner si verifica con node --check.
// Uso: node test-collect-crash.mjs

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { esclusioneCard } from './flatsearch/adapter.mjs';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`✅ ${name}`); };

ok('esclusioneCard: seminterrato nel testo card → scarto', () => {
  assert.equal(esclusioneCard('Appartamento Bologna', 'Bilocale piano seminterrato 60 m² €120.000'), 'seminterrato');
  assert.equal(esclusioneCard('Casa indipendente', 'piano sotterraneo, da ristrutturare'), 'seminterrato');
});

ok('esclusioneCard: seminterrato nel titolo → scarto', () => {
  assert.equal(esclusioneCard('Seminterrato luminoso', '60 m² €110.000'), 'seminterrato');
});

ok('esclusioneCard: asta giudiziaria → asta', () => {
  assert.equal(esclusioneCard('Appartamento', 'asta giudiziaria lotto 3'), 'asta');
});

ok('esclusioneCard: nuda proprietà → nuda proprietà', () => {
  assert.equal(esclusioneCard('Nuda proprietà trilocale', '€90.000 70 m²'), 'nuda proprietà');
});

ok('esclusioneCard: affitto → affitto', () => {
  assert.equal(esclusioneCard('Bilocale', 'canone mensile €700'), 'affitto');
});

ok('esclusioneCard: testo pulito → nessuna esclusione', () => {
  assert.equal(esclusioneCard('Trilocale Bologna', 'Piano terra 70 m² €150.000'), '');
  assert.equal(esclusioneCard('', ''), '');
  assert.equal(esclusioneCard(null, undefined), '');
});

ok('esclusioneCard: case-insensitive e precedenza isEscluso', () => {
  assert.equal(esclusioneCard('SEMINTERRATO', ''), 'seminterrato');
  // asta + seminterrato: vince isEscluso (asta), come nell'ordine del pre-filtro
  assert.equal(esclusioneCard('Asta giudiziaria', 'seminterrato'), 'asta');
});

ok('verifica statica: node --check su runner e adapter toccati', () => {
  const files = [
    'core/runner.mjs',
    'flatsearch/adapter.mjs',
    'immobiliaresanlazzaro/adapter.mjs',
  ];
  for (const f of files) {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  }
});

// Regressione TDZ 12/12/2026: `const NO_MARKS_SKIP = … || COLLI` usava COLLI
// prima della dichiarazione → ReferenceError su OGNI portale. node --check non
// lo vede (sintassi valida): serve un'esecuzione reale. Il percorso REAPPLY
// attraversa la riga del ponte marks senza browser/rete.
ok('runner runtime: riga NO_MARKS_SKIP raggiungibile senza TDZ (REAPPLY)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdz-'));
  const resume = path.join(dir, 'ads.json');
  fs.writeFileSync(resume, JSON.stringify([{
    id: 'test:1', url: 'https://example.com/a', titolo: 'Trilocale Bologna',
    prezzo: 120000, mq: 80, comune: 'Bologna',
  }]));
  let out = '';
  try {
    out = execFileSync(process.execPath,
      ['kapitalre/scrape.mjs', '--reapply-filters', '--resume', resume],
      { cwd: process.cwd(), encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    out = `${e.stdout || ''}${e.stderr || ''}`;
    assert.fail(`REAPPLY crashato: ${out.slice(0, 300)}`);
  }
  assert.ok(!out.includes('Cannot access'), 'nessun ReferenceError TDZ');
  assert.ok(out.includes('Filtri riapplicati'), `output atteso, ottenuto: ${out.slice(0, 200)}`);
  fs.rmSync(dir, { recursive: true, force: true });
});

ok('runner crash-safe: collectError presente, throw e rimosso dal catch raccolta', () => {
  // Verifica strutturale del fix E1: il catch NON-BlockedError non deve più
  // rilanciare (throw e), deve salvare e impostare exitCode; il summary deve
  // includere il campo error solo quando collectError è valorizzato.
  const src = fs.readFileSync('core/runner.mjs', 'utf8');
  assert.ok(src.includes('let collectError = null'), 'variabile collectError dichiarata');
  assert.ok(src.includes(String.raw`collectError = String(e.message).split(/\r?\nCall log:/, 1)[0].slice(0, 200)`), 'errore senza call log Playwright e troncato a 200 char');
  assert.ok(src.includes('ERRORE in raccolta: ${collectError}'), 'anche il log usa il messaggio ripulito');
  assert.ok(src.includes('...(collectError ? { error: collectError } : {})'), 'campo error nel summary');
  assert.ok(!/recordBlock\(adapter\.id, e\.message\);\s*save\(\);\s*return;\s*\}\s*throw e;/.test(src), 'throw e rimosso');
  // i campi esistenti del summary restano (li usa facebook/scrape.mjs)
  for (const k of ['newAds', 'resumed', 'failed', 'scartati', 'blocked', 'retryFailed']) {
    assert.ok(src.includes(`${k}:`) || src.includes(`${k},`), `campo summary ${k} preservato`);
  }
});

console.log(`\n${n} test OK`);
