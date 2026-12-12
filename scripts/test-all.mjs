// ---------------------------------------------------------------------------
// `npm test` — esegue TUTTI i test puri in serie, un processo per suite.
// Esclusi (richiedono worker locale + D1 remoto o browser): test-sito-*.mjs,
// test-*-e2e.mjs, test-font-mobile.mjs (Playwright sul sito generato).
// Restano comandi dedicati (npm run test:sito ecc.).
//
//   node scripts/test-all.mjs            → tutte le suite pure
//   node scripts/test-all.mjs --only marks,ledger
// Exit 0 solo se TUTTE verdi; riepilogo finale per suite.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const onlyIdx = argv.indexOf('--only');
const only = onlyIdx >= 0 && argv[onlyIdx + 1] ? argv[onlyIdx + 1].split(',') : null;

const ESCLUSI = /^(test-(sito-|font-mobile)|test-.*-e2e\.mjs$)/;
const suites = fs.readdirSync(ROOT)
  .filter((f) => /^test-.*\.mjs$/.test(f) && !ESCLUSI.test(f))
  .filter((f) => !only || only.some((s) => f.includes(s)))
  .sort();

console.log(`Suite pure: ${suites.length} (esclusi test-sito-* e test-marks-e2e: richiedono worker+D1)`);
const esiti = [];
for (const f of suites) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(ROOT, f)], { cwd: ROOT, stdio: 'inherit' });
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  esiti.push({ f, code: r.status ?? 1, sec });
}
const fail = esiti.filter((e) => e.code !== 0);
console.log('\n' + '='.repeat(60));
for (const e of esiti) console.log(`${e.code === 0 ? '✔' : '✘'} ${e.f} (${e.sec}s)`);
console.log(`${esiti.length - fail.length}/${esiti.length} suite verdi.`);
if (fail.length) {
  console.log('FALLITE: ' + fail.map((e) => e.f).join(', '));
  process.exit(1);
}