// ---------------------------------------------------------------------------
// Verifica TUTTI gli adapter con probeChecks dichiarate (chiude il gap E:
// `npm run probe` puntava a questo file, mai esistito).
//
//   node probe-all.mjs                  → da archivio (nessun browser)
//   node probe-all.mjs --live           → verifica live (headed, ritmo D4)
//   node probe-all.mjs --only wikicasa,subito
//
// Riusa core/probe-verify.mjs per ogni portale, in serie (un browser alla
// volta, mai parallelismo sulle verifiche live). Exit code:
//   0 = tutte ok · 2 = selettori rotti · 3 = blocchi anti-bot (D4: STOP)
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const live = argv.includes('--live');
const onlyIdx = argv.indexOf('--only');
const only = onlyIdx >= 0 && argv[onlyIdx + 1] ? argv[onlyIdx + 1].split(',') : null;

// Portali con adapter.mjs e probeChecks dichiarate (fonte di verità: il file).
const portals = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(ROOT, d.name, 'adapter.mjs')))
  .map((d) => d.name)
  .filter((id) => !only || only.includes(id))
  .filter((id) => {
    const src = fs.readFileSync(path.join(ROOT, id, 'adapter.mjs'), 'utf8');
    return /probeChecks\s*[:=]/.test(src);
  })
  .sort();

if (!portals.length) {
  console.log('Nessun adapter con probeChecks trovato.');
  process.exit(0);
}

console.log(`Verifica probe: ${portals.length} portali, modalità ${live ? 'LIVE (headed)' : 'archivio'}`);
const esiti = [];
for (const id of portals) {
  const args = [path.join(ROOT, 'core', 'probe-verify.mjs'), '--id', id, live ? '--live' : '--from-archive'];
  let code = 0;
  try {
    execFileSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
  } catch (e) {
    code = e.status ?? 1;
  }
  esiti.push({ id, code });
  if (code === 3) {
    console.error(`\n⛔ ${id}: blocco anti-bot (exit 3). STOP (D4): le verifiche successive non si tentano.`);
    break;
  }
}

const ok = esiti.filter((e) => e.code === 0);
const rotti = esiti.filter((e) => e.code === 2);
const bloccati = esiti.filter((e) => e.code === 3);
const altri = esiti.filter((e) => ![0, 2, 3].includes(e.code));
console.log(`\nRiepilogo: ${ok.length} ok, ${rotti.length} rotti, ${bloccati.length} bloccati, ${altri.length} altri errori (su ${portals.length} verificabili)`);
if (rotti.length) console.log('Rotti (selettori): ' + rotti.map((e) => e.id).join(', '));
if (altri.length) console.log('Altri: ' + altri.map((e) => `${e.id}(${e.code})`).join(', '));
process.exit(bloccati.length ? 3 : (rotti.length || altri.length) ? 2 : 0);