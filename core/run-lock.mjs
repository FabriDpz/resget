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
// - E17 — aging: il solo check "PID vivo" non basta, perché il PID di uno
//   scraper ucciso brutalmente (SIGKILL/OOM: il caso kapitalre) può essere
//   riusato dal sistema da un processo qualunque, e il lock resterebbe
//   bloccato per sempre. Un lock più vecchio di LOCK_MAX_AGE è considerato
//   stale comunque: nessun run di un singolo portale dura ore (tetto D4).

import fs from 'node:fs';
import path from 'node:path';

export const LOCK_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6 ore: ben oltre ogni run reale

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// True se il lock ha superato l'età massima (startedAt assente/corrotto → no:
// in quel caso decide solo il PID, comportamento storico).
export function lockTroppoVecchio(prev, nowMs = Date.now(), maxAge = LOCK_MAX_AGE_MS) {
  const t = Date.parse(prev?.startedAt || '');
  if (!Number.isFinite(t)) return false;
  return nowMs - t > maxAge;
}

// Nome del lock nell'archivio unico (D64): il profilo aggiunge il suffisso al
// nome, così due profili sullo stesso portale non si bloccano a vicenda.
export function lockFileName(profileId = null) {
  return profileId ? `.run-${profileId}.lock` : '.run.lock';
}

// Ritorna { ok: true, lockFile, release } oppure { ok: false, holder }.
export function acquireRunLock(outputDir, { log = () => {}, nowMs = Date.now(), maxAge = LOCK_MAX_AGE_MS, profileId = null } = {}) {
  const lockFile = path.join(outputDir, lockFileName(profileId));
  try {
    const prev = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (prev && prev.pid && prev.pid !== process.pid && pidAlive(prev.pid)) {
      if (lockTroppoVecchio(prev, nowMs, maxAge)) {
        log(`Lock troppo vecchio (pid ${prev.pid}, da ${prev.startedAt}): lo considero residuo di un processo ucciso (possibile PID riusato) e sovrascrivo.`);
      } else {
        return { ok: false, holder: prev };
      }
    } else if (prev && prev.pid && !pidAlive(prev.pid)) {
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