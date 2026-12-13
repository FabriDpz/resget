// Test watchdog dei worker (core/watchdog.mjs): decisione timeout/stall pura,
// lettura del tail del log, file scritti durante il run, post-mortem.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  decideWorkerAction, readLogTail, filesDopo, buildPostMortem, systemMemoryMB,
  HEARTBEAT_GRACE_MS, WATCHDOG_CHECK_INTERVAL_MS,
} from './core/watchdog.mjs';

let ok = 0, fail = 0;
const t = (name, cond) => { if (cond) { ok++; console.log('OK  ', name); } else { fail++; console.log('FAIL', name); } };

const MIN = 60000;
const now = Date.parse('2026-12-12T10:00:00.000Z');
const at = (minAgo) => new Date(now - minAgo * MIN).toISOString();

// 1) tutto a posto: nessun kill
t('worker sano → ok', decideWorkerAction({ elapsedMs: 5 * MIN, timeoutMs: 45 * MIN, hb: { at: at(0), fase: 'dettagli' }, nowMs: now }).action === 'ok');

// 2) timeout complessivo
const d2 = decideWorkerAction({ elapsedMs: 46 * MIN, timeoutMs: 45 * MIN, hb: { at: at(0), fase: 'dettagli' }, nowMs: now });
t('timeout superato → kill', d2.action === 'kill' && d2.reason === 'timeout');
t('timeout: dettaglio leggibile in minuti', /45 min/.test(d2.detail));

// 3) timeout disattivato (0) non killa mai, nemmeno dopo ore
t('timeout 0 = disattivato', decideWorkerAction({ elapsedMs: 300 * MIN, timeoutMs: 0, hb: { at: at(0) }, nowMs: now }).action === 'ok');

// 4) stall: battito fermo, processo ancora dentro il timeout
const d4 = decideWorkerAction({ elapsedMs: 30 * MIN, timeoutMs: 45 * MIN, hb: { at: at(25), fase: 'listing' }, nowMs: now });
t('battito fermo oltre la soglia → kill', d4.action === 'kill' && d4.reason === 'stall');
t('stall: dettaglio con fase e minuti', /25 min/.test(d4.detail) && /listing/.test(d4.detail));

// 5) stall sotto la soglia → ok (worker lento, es. geocode pesante)
t('battito di 5 min non è stall', decideWorkerAction({ elapsedMs: 30 * MIN, timeoutMs: 45 * MIN, hb: { at: at(5), fase: 'arricchimento' }, nowMs: now }).action === 'ok');

// 6) timeout vince sullo stall (motivo più informativo)
const d6 = decideWorkerAction({ elapsedMs: 60 * MIN, timeoutMs: 45 * MIN, hb: { at: at(50) }, nowMs: now });
t('timeout ha precedenza sullo stall', d6.reason === 'timeout');

// 7) battito assente: decide SOLO il timeout (il file può non esserci ancora)
t('hb null + dentro il timeout → ok', decideWorkerAction({ elapsedMs: 1 * MIN, timeoutMs: 45 * MIN, hb: null, nowMs: now }).action === 'ok');
t('hb null + timeout superato → kill', decideWorkerAction({ elapsedMs: 46 * MIN, timeoutMs: 45 * MIN, hb: null, nowMs: now }).action === 'kill');

// 8) soglia stall personalizzabile
t('stallMaxAgeMs più stretta anticipa il kill', decideWorkerAction({ elapsedMs: 3 * MIN, timeoutMs: 45 * MIN, hb: { at: at(2) }, stallMaxAgeMs: 1 * MIN, nowMs: now }).reason === 'stall');

// 9) costanti sane
t('grace battito ≥ intervallo di controllo', HEARTBEAT_GRACE_MS >= WATCHDOG_CHECK_INTERVAL_MS);

// 10) readLogTail: prende le ULTIME righe, ignora le vuote, non esplode se manca
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-'));
const logFile = path.join(dir, 'kapitalre.log');
fs.writeFileSync(logFile, Array.from({ length: 100 }, (_, i) => `riga ${i + 1}`).join('\n'));
const tail = readLogTail(logFile, 5);
t('tail prende le ultime N righe', tail.length === 5 && tail[4] === 'riga 100');
fs.writeFileSync(logFile, 'a\n\n\nb\r\n');
t('tail ignora righe vuote e \\r', JSON.stringify(readLogTail(logFile, 10)) === JSON.stringify(['a', 'b']));
t('tail su file inesistente → array vuoto', JSON.stringify(readLogTail(path.join(dir, 'nope.log'))) === '[]');
fs.writeFileSync(logFile, '');
t('tail su file vuoto → array vuoto', readLogTail(logFile).length === 0);

// 11) filesDopo: solo i file toccati durante il run
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-out-'));
const iniziato = Date.now();
fs.writeFileSync(path.join(outDir, 'annunci-x.json'), '[]');
const vecchio = path.join(outDir, 'annunci-vecchio.json');
fs.writeFileSync(vecchio, '[]');
const tsPassato = new Date(iniziato - 3600000);
fs.utimesSync(vecchio, tsPassato, tsPassato);
const files = filesDopo(outDir, iniziato - 5000);
t('filesDopo include il file del run', files.some((f) => f.file === 'annunci-x.json'));
t('filesDopo esclude i file precedenti al run', !files.some((f) => f.file === 'annunci-vecchio.json'));
t('filesDopo riporta sizeKB e mtime', files[0].sizeKB === 0 && /^\d{4}-/.test(files[0].mtime));
t('filesDopo su dir inesistente → array vuoto', filesDopo(path.join(outDir, 'nope'), iniziato).length === 0);

// 12) buildPostMortem: tutti i campi del caso kapitalre (kill esterno)
const pm = buildPostMortem({
  portal: 'kapitalre', reason: 'stall', detail: 'battito fermo da 25 min (fase dettagli 41/120)',
  elapsedMs: 95 * MIN, code: 4294967295, signal: null,
  hb: { at: at(25), fase: 'dettagli 41/120', ads: 41, rssMB: 3120, heapMB: 410, pid: 1234 },
  logTail: ['[41/120] kap-1 https://…'], files: [{ file: 'annunci-x.json', sizeKB: 900 }],
  respawn: false, timeoutMs: 45 * MIN, nowMs: now, totalMemMB: 32000, freeMemMB: 900,
});
t('post-mortem identifica portale e motivo', pm.portal === 'kapitalre' && pm.motivo === 'stall');
t('post-mortem conserva fase/annunci/RSS del battito', pm.ultimoBattito.fase === 'dettagli 41/120' && pm.ultimoBattito.ads === 41 && pm.ultimoBattito.rssMB === 3120);
t('post-mortem calcola età del battito e durata', pm.battitoAgeMin === 25 && pm.durataMin === 95);
t('post-mortem conserva exit code anomalo', pm.exitCode === 4294967295);
t('post-mortem dice se ci sarà un respawn', pm.respawn === false);
t('post-mortem porta memoria di sistema e tail', pm.memoriaSistemaMB.libera === 900 && pm.logTail.length === 1);
t('post-mortem serializzabile in JSON', typeof JSON.parse(JSON.stringify(pm)) === 'object');

// 13) post-mortem senza battito (worker morto prima di scrivere)
const pm2 = buildPostMortem({ portal: 'x', reason: 'spawn', detail: 'ENOENT', elapsedMs: 10, respawn: true, timeoutMs: 0, nowMs: now });
t('post-mortem senza hb: campi null ma struttura integra', pm2.ultimoBattito === null && pm2.battitoAgeMin === null && pm2.timeoutMin === null && pm2.logTail.length === 0);

// 14) systemMemoryMB: valori reali e positivi
const mem = systemMemoryMB();
t('memoria di sistema misurata', mem.totalMemMB > 0 && mem.freeMemMB >= 0 && mem.freeMemMB <= mem.totalMemMB);

// 15) INTEGRAZIONE — terminateChild uccide un worker davvero appeso: un processo
//     che ignora SIGINT (come uno scraper bloccato in Playwright) deve comunque
//     morire, entro la grazia, con SIGKILL. Senza questo il timeout non servirebbe.
const { spawn } = await import('node:child_process');
const { terminateChild } = await import('./core/watchdog.mjs');
const appeso = spawn(process.execPath, ['-e', 'process.on("SIGINT",()=>{}); setInterval(()=>{},1000);'], { stdio: 'ignore' });
const chiuso = new Promise((res) => appeso.once('close', (code, sig) => res({ code, sig })));
const t0 = Date.now();
await terminateChild(appeso, { graceMs: 1000 });
const esito = await chiuso;
const durataKill = Date.now() - t0;
t('worker appeso terminato davvero', esito.code !== null || esito.sig !== null);
t('kill entro la grazia + SIGKILL (non resta vivo)', durataKill < 6000);

// 16) INTEGRAZIONE — decideWorkerAction su un battito reale scritto dal worker.
const dirHb = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-hb-'));
const { startHeartbeat, readHeartbeat } = await import('./core/heartbeat.mjs');
const hbLive = startHeartbeat(dirHb, () => ({ fase: 'dettagli 7/50', ads: 7 }), { intervalMs: 40 });
await new Promise((res) => setTimeout(res, 100));
const letto = readHeartbeat(hbLive.file);
t('battito reale ha pid e fase del run', letto.pid === process.pid && letto.fase === 'dettagli 7/50');
t('battito reale fresco → worker sano', decideWorkerAction({ elapsedMs: 2 * MIN, timeoutMs: 45 * MIN, hb: letto }).action === 'ok');
// Simulo un worker morto brutalmente: il file resta, il timestamp invecchia.
fs.writeFileSync(hbLive.file, JSON.stringify({ ...letto, at: at(40) }));
const dStale = decideWorkerAction({ elapsedMs: 45 * MIN, timeoutMs: 60 * MIN, hb: readHeartbeat(hbLive.file) });
t('battito reale invecchiato → stall rilevato', dStale.reason === 'stall');
hbLive.stop();

fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(outDir, { recursive: true, force: true });
fs.rmSync(dirHb, { recursive: true, force: true });
console.log(`\ntest-watchdog: ${ok} OK, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
