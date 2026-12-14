// `npm test`: suite unitarie in serie, un processo per suite.
// Esclusi test-sito-*, test-font-mobile e test-*-e2e (server/browser richiesti).
// Esempi: node scripts/test-all.mjs --only marks,ledger --timeout-ms 120000
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DEFAULT_TIMEOUT_MS = 120000;
const ESCLUSI = /^(test-(sito-|font-mobile)|test-.*-e2e\.mjs$)/;
const USO = `Uso: node scripts/test-all.mjs [--only marks,ledger] [--timeout-ms N]
  --only        Seleziona per sottostringa del nome file; ogni selettore deve corrispondere ad almeno una suite unitaria.
  --timeout-ms  Tempo massimo per suite, in millisecondi (default ${DEFAULT_TIMEOUT_MS}, intero positivo).
  --help        Mostra questo messaggio.
Esclusi test-sito-*, test-font-mobile e test-*-e2e: richiedono server o browser.`;

function parseArgs(argv) {
  const opts = { only: null, timeoutMs: DEFAULT_TIMEOUT_MS, help: false };
  let timeoutSeen = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help') { opts.help = true; continue; }
    if (arg !== '--only' && arg !== '--timeout-ms') throw new Error(`Opzione sconosciuta: ${arg}`);
    const value = argv[++i];
    if (value === undefined || !value.trim() || value.startsWith('--')) throw new Error(`Valore mancante per ${arg}`);
    if (arg === '--only') {
      if (opts.only) throw new Error('--only specificato piu volte');
      opts.only = value.split(',').map((s) => s.trim());
      if (opts.only.some((s) => !s)) throw new Error('--only contiene un selettore vuoto');
    } else {
      if (timeoutSeen) throw new Error('--timeout-ms specificato piu volte');
      timeoutSeen = true;
      const n = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n <= 0 || n > 2147483647) {
        throw new Error('--timeout-ms richiede un intero tra 1 e 2147483647');
      }
      opts.timeoutMs = n;
    }
  }
  return opts;
}

function main() {
  const { only, timeoutMs, help } = parseArgs(process.argv.slice(2));
  if (help) { console.log(USO); return 0; }
  const available = fs.readdirSync(ROOT)
    .filter((f) => /^test-.*\.mjs$/.test(f) && !ESCLUSI.test(f)).sort();
  if (!available.length) throw new Error('Nessuna suite unitaria trovata.');
  const missing = (only || []).filter((s) => !available.some((f) => f.includes(s)));
  if (missing.length) throw new Error(`Nessuna suite unitaria corrisponde a: ${missing.join(', ')}`);
  const suites = available.filter((f) => !only || only.some((s) => f.includes(s)));
  console.log(`Suite pure: ${suites.length}; timeout per suite: ${timeoutMs} ms (esclusi test-sito-*, test-font-mobile e test-*-e2e).`);
  const esiti = [];
  for (const f of suites) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [path.join(ROOT, f)], {
      cwd: ROOT, stdio: 'inherit', timeout: timeoutMs, killSignal: 'SIGKILL',
    });
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    const timeout = r.error?.code === 'ETIMEDOUT';
    const detail = timeout ? `TIMEOUT oltre ${timeoutMs} ms`
      : r.error ? `avvio fallito: ${r.error.message}`
        : r.signal ? `segnale ${r.signal}` : r.status !== 0 ? `exit ${r.status}` : '';
    esiti.push({ f, code: timeout || r.error ? 1 : r.status ?? 1, sec, detail });
  }
  const fail = esiti.filter((e) => e.code !== 0);
  console.log('\n' + '='.repeat(60));
  for (const e of esiti) console.log(`${e.code === 0 ? 'OK' : 'FAIL'} ${e.f} (${e.sec}s)${e.detail ? ' - ' + e.detail : ''}`);
  console.log(`${esiti.length - fail.length}/${esiti.length} suite verdi.`);
  if (fail.length) console.log('FALLITE: ' + fail.map((e) => e.f).join(', '));
  return fail.length ? 1 : 0;
}

try { process.exitCode = main(); }
catch (err) { console.error(`[test] ${err.message}\n${USO}`); process.exitCode = 1; }
