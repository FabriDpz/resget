// Store JSON condiviso cross-processo (E2/E7/E9): 8 scraper girano in parallelo
// e leggono/scrivono gli stessi file (health, cache POI, cache origini, rate
// Nominatim). Ogni load-modify-write va serializzato, altrimenti le scritture
// si perdono (ultimo scrittore vince su uno snapshot vecchio).
//
// Lock = mkdir '<file>.lock' (atomico su tutti gli OS, nessuna dipendenza npm).
// Retry con backoff fino a timeoutMs; se il lock ha più di staleMs si presume
// un processo morto senza finally e si fa takeover. Scrittura tmp+rename
// (atomica: un lettore non vede mai JSON a metà).

import fs from 'node:fs';
import path from 'node:path';

// Sleep sincrono senza busy-wait (Atomics.wait è permesso sul main thread Node).
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Lettura senza lock: file assente o corrotto → copia del default.
export function readJson(file, def = {}) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return structuredClone(def); }
}

// Scrittura atomica: tmp univoco + rename (su Windows rename sostituisce).
export function writeJsonAtomic(file, obj, { indent = 2 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, indent));
  fs.renameSync(tmp, file);
}

// Un tentativo di acquisizione. Il takeover dello stale lock passa per rename
// (atomico): tra due processi che tentano il takeover ne vince uno solo.
function tryAcquire(lockDir, staleMs) {
  try { fs.mkdirSync(lockDir); return true; }
  catch (e) {
    if (e.code !== 'EEXIST') throw e;
    try {
      if (Date.now() - fs.statSync(lockDir).mtimeMs <= staleMs) return false;
      // Lock stale: rinomina in una "tomba" univoca e ricrea. Il re-check
      // dell'età subito prima del rename chiude la finestra pratica di gara
      // (un lock appena ricreato da un altro processo appare fresco).
      const grave = `${lockDir}.stale-${process.pid}-${Date.now()}`;
      fs.renameSync(lockDir, grave);
      fs.rmSync(grave, { recursive: true, force: true });
      try { fs.mkdirSync(lockDir); return true; } catch { return false; }
    } catch { return false; /* lock sparito/cambiato nel frattempo: riprova */ }
  }
}

function release(lockDir) {
  try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch { /* best effort */ }
}

// Esegue fn() in mutua esclusione cross-processo sul file. Versione sync.
export function withFileLock(file, fn, { timeoutMs = 10000, staleMs = 60000 } = {}) {
  const lockDir = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const start = Date.now();
  let delay = 40;
  while (!tryAcquire(lockDir, staleMs)) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Lock timeout su ${file} dopo ${timeoutMs}ms`);
    }
    sleepSync(delay);
    delay = Math.min(delay * 2, 400);
  }
  try { return fn(); }
  finally { release(lockDir); }
}

// Versione async: fn può essere async (es. fetch dentro il lock, come Overpass).
export async function withFileLockAsync(file, fn, { timeoutMs = 10000, staleMs = 60000 } = {}) {
  const lockDir = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const start = Date.now();
  let delay = 40;
  while (!tryAcquire(lockDir, staleMs)) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Lock timeout su ${file} dopo ${timeoutMs}ms`);
    }
    await sleep(delay);
    delay = Math.min(delay * 2, 400);
  }
  try { return await fn(); }
  finally { release(lockDir); }
}

// Load-modify-write sicuro: rilegge il file DOPO il lock (mai uno snapshot
// precaricato), applica il mutator sull'oggetto fresco, scrive atomico.
// Il mutator può modificare in place o ritornare un oggetto sostitutivo.
export function updateJson(file, mutator, { default: def = {}, indent = 2, timeoutMs, staleMs } = {}) {
  return withFileLock(file, () => {
    const cur = readJson(file, def);
    const res = mutator(cur);
    const out = res === undefined ? cur : res;
    writeJsonAtomic(file, out, { indent });
    return out;
  }, { timeoutMs, staleMs });
}