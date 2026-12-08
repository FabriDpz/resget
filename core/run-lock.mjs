// Lock per-portale: impedisce a due scraper dello stesso portale di girare in
// parallelo (doppio scrittore su annunci-<stamp>.json, incidente 08/12/2026).
//
// Meccanismo: file `<portale>/output/.run.lock` con { pid, startedAt }.
// - acquire: se il lock esiste e il PID è vivo → rifiuta (exit 4 nel runner).
//   Se il PID è morto (crash/Ctrl+C duro) → lock stale, sovrascritto.
// - release: rimuove il lock solo se è ancora il nostro (pid match).
// - Nessun locking advisory del FS: il check pid copre il caso reale
//   (stessa macchina). Race window tra check e write: accettata, i run
//   partono a distanza di secondi, non microsecondi.

import fs from 'node:fs';
import path from 'node:path';

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// Ritorna { ok: true, lockFile, release } oppure { ok: false, holder }.
export function acquireRunLock(outputDir, { log = () => {} } = {}) {
  const lockFile = path.join(outputDir, '.run.lock');
  try {
    const prev = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (prev && prev.pid && prev.pid !== process.pid && pidAlive(prev.pid)) {
      return { ok: false, holder: prev };
    }
    if (prev && prev.pid && !pidAlive(prev.pid)) {
      log(`Lock stale (pid ${prev.pid} morto): sovrascrivo.`);
    }
  } catch { /* lock assente o illeggibile → procede */ }
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  const release = () => {
    try {
      const cur = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (cur.pid === process.pid) fs.unlinkSync(lockFile);
    } catch { /* già rimosso */ }
  };
  // Rilascio garantito anche su exit improvviso (non su SIGKILL: lock stale).
  process.once('exit', release);
  return { ok: true, lockFile, release };
}