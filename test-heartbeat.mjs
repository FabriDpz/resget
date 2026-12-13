// Test battito del worker (core/heartbeat.mjs): payload, età, stall, scrittura
// atomica e ciclo start/stop su directory temporanea. Stile test-*.mjs: no fw.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  heartbeatPayload, writeHeartbeat, readHeartbeat, heartbeatAgeMs, isStalled,
  startHeartbeat, HEARTBEAT_FILE, STALL_MAX_AGE_MS,
} from './core/heartbeat.mjs';

let ok = 0, fail = 0;
const t = (name, cond) => { if (cond) { ok++; console.log('OK  ', name); } else { fail++; console.log('FAIL', name); } };

// 1) payload: campi di processo + snapshot del chiamante, snapshot vince
const p = heartbeatPayload({ fase: 'listing', ads: 3 }, Date.parse('2026-12-12T10:00:00.000Z'));
t('payload ha pid e timestamp', p.pid === process.pid && p.at === '2026-12-12T10:00:00.000Z');
t('payload porta la fase del chiamante', p.fase === 'listing' && p.ads === 3);
t('payload misura RSS e heap in MB positivi', p.rssMB > 0 && p.heapMB > 0);
// uptimeMin deve essere una durata di processo (minuti), NON un epoch mischiato:
// prima era un numero enorme tipo 2.9e7 (bug corretto).
t('uptimeMin è una durata plausibile, non un epoch', p.uptimeMin >= 0 && p.uptimeMin < 600);

// 2) write/read round-trip
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-'));
const file = path.join(dir, HEARTBEAT_FILE);
writeHeartbeat(file, p);
t('scrittura atomica: nessun file .tmp residuo', !fs.readdirSync(dir).some((f) => f.endsWith('.tmp')));
const r = readHeartbeat(file);
t('round-trip write/read', r && r.fase === 'listing' && r.at === p.at);

// 3) heartbeatAgeMs pura
const now = Date.parse('2026-12-12T10:30:00.000Z');
t('età calcolata', heartbeatAgeMs({ at: '2026-12-12T10:00:00.000Z' }, now) === 30 * 60000);
t('età null su timestamp assente', heartbeatAgeMs({}, now) === null);
t('età null su timestamp corrotto', heartbeatAgeMs({ at: 'non-una-data' }, now) === null);
t('età null su battito null', heartbeatAgeMs(null, now) === null);

// 4) isStalled
t('battito fresco non è stall', isStalled({ at: '2026-12-12T10:25:00.000Z' }, { nowMs: now }) === false);
t('battito vecchio è stall', isStalled({ at: '2026-12-12T09:00:00.000Z' }, { nowMs: now }) === true);
t('battito assente non è stall (decide il chiamante)', isStalled(null, { nowMs: now }) === false);
t('soglia stall configurabile', isStalled({ at: '2026-12-12T10:25:00.000Z' }, { maxAgeMs: 60000, nowMs: now }) === true);
t('STALL_MAX_AGE_MS è 20 minuti', STALL_MAX_AGE_MS === 20 * 60 * 1000);

// 5) startHeartbeat: scrive subito, il tick aggiorna, stop rimuove il file
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'hb2-'));
let fase = 'avvio';
const hb = startHeartbeat(dir2, () => ({ id: 'test', fase }), { intervalMs: 50 });
t('startHeartbeat scrive il file subito', fs.existsSync(hb.file));
t('battito iniziale riporta la fase', readHeartbeat(hb.file).fase === 'avvio');
fase = 'dettagli 3/10';
hb.beat();
t('beat() aggiorna subito la fase (non aspetta il tick)', readHeartbeat(hb.file).fase === 'dettagli 3/10');
await new Promise((res) => setTimeout(res, 130));
fase = 'verify';
await new Promise((res) => setTimeout(res, 130));
t('il tick periodico scrive lo snapshot nuovo', readHeartbeat(hb.file).fase === 'verify');
hb.stop();
t('stop() rimuove il file (nessun battito fantasma)', !fs.existsSync(hb.file));

// 6) getSnapshot che lancia: il battito continua (non deve ammazzare il run)
const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'hb3-'));
let n = 0;
const hb3 = startHeartbeat(dir3, () => { n++; if (n > 1) throw new Error('boom'); return { fase: 'ok' }; }, { intervalMs: 30 });
await new Promise((res) => setTimeout(res, 100));
t('errore nello snapshot non ferma il timer', n > 1 && fs.existsSync(hb3.file));
hb3.stop();

// 7) REGRESSIONE TDZ — il battito legge `startedAt` e `ads` dentro una closure:
//    se `startHeartbeat` sta PRIMA delle loro dichiarazioni const, il primo beat
//    lancia ReferenceError, che il try/catch interno ingoia → battito mai scritto
//    e watchdog cieco. Bug realmente introdotto e corretto: si blocca qui.
const src = fs.readFileSync(new URL('./core/runner.mjs', import.meta.url), 'utf8');
const posHeartbeat = src.indexOf('const heartbeat = startHeartbeat(');
const posStartedAt = src.indexOf('const startedAt = Date.now();');
const posAds = src.indexOf('const ads = [];');
t('runner: startHeartbeat è dichiarato', posHeartbeat > 0);
t('runner: battito avviato DOPO startedAt (niente TDZ)', posHeartbeat > posStartedAt);
t('runner: battito avviato DOPO const ads (niente TDZ)', posHeartbeat > posAds);
t('runner: helper fase() presente e usato per le fasi reali', /const fase = \(nome\) => \{ faseRun = nome; heartbeat\.beat\(\); \};/.test(src)
  && ["fase('listing')", "fase('arricchimento')", "fase('verify')", "fase('salvataggio')"].every((f) => src.includes(f))
  && /fase\(`dettagli \$\{i\}/.test(src));
t('runner: battito fermato anche su exit improvviso', /process\.once\('exit', \(\) => \{ try \{ heartbeat\.stop\(\); \}/.test(src));

fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(dir2, { recursive: true, force: true });
fs.rmSync(dir3, { recursive: true, force: true });
console.log(`\ntest-heartbeat: ${ok} OK, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
