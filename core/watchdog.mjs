// ---------------------------------------------------------------------------
// Watchdog dei worker di raccolta (E17/A2). Vive in run-all.mjs, che lancia uno
// scraper per portale e FINORA aspettava `child.on('close')` senza limiti:
// un worker appeso (caso kapitalre: exit 4294967295, log fermo a metà, nessun
// finally eseguito) teneva occupato uno slot del pool per tutto il run.
//
// Cosa fa:
//   1. TIMEOUT per portale (settings.workerTimeoutMinuti, 0 = disattiva).
//   2. STALL: il battito del worker (core/heartbeat.mjs) fermo da troppo tempo
//      distingue "lento" da "appeso" senza aspettare il timeout complessivo.
//   3. POST-MORTEM: ultimo stato noto + RSS/heap + tail del log + memoria di
//      sistema, scritto nel logDir anche quando il processo non ha potuto
//      scrivere nulla (prima l'ipotesi SIGKILL/OOM della E16 era indimostrabile).
//   4. RE-SPAWN limitato (settings.workerRespawnMax, default 1): un solo nuovo
//      tentativo, mai un loop.
//
// Nota Windows: `child.kill()` termina il processo senza consegnare un segnale,
// quindi l'handler SIGINT dello scraper non salva. Non è un problema di dati:
// il runner chiama `save()` dopo OGNI dettaglio, quindi il JSON su disco è già
// parziale-e-ripresa (`--resume`).
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readHeartbeat, heartbeatAgeMs, isStalled, STALL_MAX_AGE_MS } from './heartbeat.mjs';

export const WATCHDOG_CHECK_INTERVAL_MS = 15000;
// Il battito parte presto, ma il gate cooldown/quarantena può far uscire il
// worker in millisecondi: sotto questa età non si giudica l'assenza del file.
export const HEARTBEAT_GRACE_MS = 90000;
export const KILL_GRACE_MS = 5000;

// Decisione pura (collaudata in test-watchdog.mjs): 'ok' = lasciare correre,
// altrimenti il motivo del kill. `hb` può essere null (battito mai scritto).
export function decideWorkerAction({ elapsedMs, timeoutMs, hb, nowMs = Date.now(), stallMaxAgeMs = STALL_MAX_AGE_MS, graceMs = HEARTBEAT_GRACE_MS } = {}) {
  if (Number.isFinite(timeoutMs) && timeoutMs > 0 && elapsedMs > timeoutMs) {
    return { action: 'kill', reason: 'timeout', detail: `oltre ${Math.round(timeoutMs / 60000)} min di esecuzione` };
  }
  if (hb && isStalled(hb, { maxAgeMs: stallMaxAgeMs, nowMs })) {
    const age = heartbeatAgeMs(hb, nowMs);
    return { action: 'kill', reason: 'stall', detail: `battito fermo da ${Math.round(age / 60000)} min (fase ${hb.fase || '?'})` };
  }
  return { action: 'ok' };
}

// Ultima riga N di un file di log (best-effort: un log enorme non va letto
// tutto in memoria, si prende la coda con uno slice).
export function readLogTail(file, lines = 40, maxBytes = 200000) {
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    try {
      const len = Math.min(st.size, maxBytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, Math.max(0, st.size - len));
      return buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim()).slice(-lines);
    } finally { fs.closeSync(fd); }
  } catch { return []; }
}

// File prodotti dal worker DOPO l'avvio: dice cosa è stato salvato prima del
// kill (annunci parziali, coda falliti, summary).
export function filesDopo(outputDir, sinceMs) {
  try {
    return fs.readdirSync(outputDir)
      .map((f) => {
        const p = path.join(outputDir, f);
        const st = fs.statSync(p);
        return st.isFile() && st.mtimeMs >= sinceMs ? { file: f, sizeKB: Math.round(st.size / 1024), mtime: st.mtime.toISOString() } : null;
      })
      .filter(Boolean);
  } catch { return []; }
}

// Costruisce il post-mortem. Puro: nessuna I/O oltre a quanto passato dentro.
export function buildPostMortem({ portal, reason, detail, elapsedMs, code, signal, hb, logTail, files, respawn, timeoutMs, nowMs = Date.now(), totalMemMB, freeMemMB } = {}) {
  return {
    portal,
    at: new Date(nowMs).toISOString(),
    motivo: reason,
    dettaglio: detail || null,
    durataMin: +((elapsedMs || 0) / 60000).toFixed(1),
    timeoutMin: Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.round(timeoutMs / 60000) : null,
    exitCode: code ?? null,
    signal: signal ?? null,
    respawn,
    ultimoBattito: hb || null,
    battitoAgeMin: hb ? +(heartbeatAgeMs(hb, nowMs) / 60000).toFixed(1) : null,
    memoriaSistemaMB: { totale: totalMemMB ?? null, libera: freeMemMB ?? null },
    logTail: logTail || [],
    fileScritti: files || [],
  };
}

export function writePostMortem(logDir, portal, pm) {
  const file = path.join(logDir, `${portal.replace(/[^\w.-]/g, '_')}.postmortem.json`);
  try { fs.writeFileSync(file, JSON.stringify(pm, null, 2)); } catch { /* best effort */ }
  return file;
}

export function systemMemoryMB() {
  return { totalMemMB: Math.round(os.totalmem() / 1048576), freeMemMB: Math.round(os.freemem() / 1048576) };
}

// Termina il child: SIGINT, poi SIGKILL dopo la grazia (su Windows il primo è
// già terminativo, la doppia chiamata è solo portabile).
export function terminateChild(child, { graceMs = KILL_GRACE_MS, log = () => {} } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    try { child.once('exit', finish); } catch { /* non lanciante */ }
    const hard = setTimeout(() => {
      try { child.kill('SIGKILL'); log(`  SIGKILL di rinforzo (pid ${child.pid})`); } catch { /* già uscito */ }
      setTimeout(finish, 1500);
    }, graceMs);
    if (typeof hard.unref === 'function') hard.unref();
    try { child.kill('SIGINT'); } catch { /* già uscito */ }
  });
}
