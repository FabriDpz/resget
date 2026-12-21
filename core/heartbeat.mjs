// ---------------------------------------------------------------------------
// Battito del worker di raccolta (E17). Un file JSON per run, aggiornato ogni
// N secondi dallo scraper: `<portale>/output/.run.heartbeat.json`.
//
// A cosa serve (il caso kapitalre, ucciso dall'esterno: exit 4294967295, log
// fermo a metà, `finally` mai eseguito, lock residuo):
//   1. POST-MORTEM: ultimo stato noto (fase, annunci raccolti, RSS, heap) anche
//      quando il processo muore senza poter scrivere nulla. La E16 ipotizzava
//      un SIGKILL da memoria ma non era DIMOSTRABILE: ora il RSS è misurato.
//   2. STALL: run-all può distinguere un worker lento da uno appeso (battito
//      fermo da più di `stallMaxAgeMs`) e terminarlo invece di aspettare il
//      timeout complessivo.
//   3. LOCK: il battito è un secondo testimone, oltre al PID, della vita del
//      processo (vedi aging in core/run-lock.mjs).
//
// Scrittura atomica (tmp + rename) per non lasciare mai un file troncato.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';

export const HEARTBEAT_FILE = '.run.heartbeat.json';
export const HEARTBEAT_INTERVAL_MS = 15000;

// Battito del run di profilo (D64): l'archivio è unico, il profilo va nel nome.
export const heartbeatFileName = (profileId = null) =>
  (profileId ? `.run.heartbeat-${profileId}.json` : HEARTBEAT_FILE);
// Un run può stare minuti su un solo dettaglio pesante (foto, geocode), ma non
// un'ora senza mai aggiornare la fase. Oltre questa età il worker è "appeso".
export const STALL_MAX_AGE_MS = 20 * 60 * 1000;

const memMb = (bytes) => (Number.isFinite(bytes) ? Math.round(bytes / 1048576) : null);

// Costruisce il payload del battito. `snapshot` = stato del run fornito dal
// chiamante ({ fase, ads, blocked, … }); le metriche di processo sono prese qui.
export function heartbeatPayload(snapshot = {}, nowMs = Date.now()) {
  const m = process.memoryUsage();
  return {
    pid: process.pid,
    at: new Date(nowMs).toISOString(),
    rssMB: memMb(m.rss),
    heapMB: memMb(m.heapUsed),
    uptimeMin: +(process.uptime() / 60).toFixed(1),
    ...snapshot,
  };
}

export function writeHeartbeat(file, payload) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload));
  fs.renameSync(tmp, file);
  return payload;
}

export function readHeartbeat(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Età in ms del battito (null se assente/corrotto). Pura: collaudata in test.
export function heartbeatAgeMs(hb, nowMs = Date.now()) {
  const t = Date.parse(hb?.at || '');
  return Number.isFinite(t) ? nowMs - t : null;
}

// True se il battito è più vecchio della soglia (o assente da un run che però
// è partito: decide il chiamante con `requireHeartbeat`).
export function isStalled(hb, { maxAgeMs = STALL_MAX_AGE_MS, nowMs = Date.now() } = {}) {
  const age = heartbeatAgeMs(hb, nowMs);
  if (age == null) return false;
  return age > maxAgeMs;
}

// Avvia il battito periodico. `getSnapshot()` è richiamato a ogni tick (deve
// essere economico e non lanciare: un errore è ignorato, il battito continua).
// Ritorna { beat(snapshot), stop() }. `beat` scrive subito (cambio di fase).
export function startHeartbeat(outputDir, getSnapshot = () => ({}), { intervalMs = HEARTBEAT_INTERVAL_MS, log = () => {}, profileId = null } = {}) {
  const file = path.join(outputDir, heartbeatFileName(profileId));
  let timer = null;
  const beat = (override) => {
    try {
      writeHeartbeat(file, heartbeatPayload({ ...(getSnapshot() || {}), ...(override || {}) }));
    } catch (e) { log(`battito non scritto: ${e.message}`); }
  };
  beat();
  if (intervalMs > 0) timer = setInterval(beat, intervalMs);
  if (timer && typeof timer.unref === 'function') timer.unref();
  const stop = () => {
    if (timer) { clearInterval(timer); timer = null; }
    beat({ ended: new Date().toISOString() });
    try { fs.rmSync(file, { force: true }); } catch { /* best effort */ }
  };
  return { file, beat, stop };
}
