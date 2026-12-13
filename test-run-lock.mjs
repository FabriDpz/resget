// Test lock per-portale (core/run-lock.mjs): acquire/release, pid vivo/morto,
// rilascio solo del proprietario. Stile degli altri test-*.mjs: no framework.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireRunLock, lockTroppoVecchio, LOCK_MAX_AGE_MS } from './core/run-lock.mjs';

let ok = 0, fail = 0;
const t = (name, cond) => { if (cond) { ok++; console.log('OK  ', name); } else { fail++; console.log('FAIL', name); } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-lock-'));
const lockFile = path.join(dir, '.run.lock');

// 1) acquire su dir vuota
const a = acquireRunLock(dir);
t('primo acquire ok', a.ok === true && fs.existsSync(lockFile));

// 2) secondo acquire con pid vivo (il nostro) →(holder.pid === process.pid è
//    escluso dal check "altro processo": simula un holder esterno vivo con una
//    scrittura manuale del lock col pid di un processo certamente vivo)
fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: 'x', foreign: true }));
// pid === process.pid viene considerato "nostro": per simulare un ALTRO processo
// vivo usiamo il pid del processo padre (vivo per definizione durante il test).
fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, startedAt: 'x' }));
const b = acquireRunLock(dir);
t('secondo acquire rifiutato se pid vivo', b.ok === false && b.holder.pid === process.ppid);

// 3) lock stale: pid certamente morto (numero altissimo non allocabile)
fs.writeFileSync(lockFile, JSON.stringify({ pid: 0x7FFFFFFF, startedAt: 'x' }));
const c = acquireRunLock(dir);
t('lock stale sovrascritto', c.ok === true);
const cur = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
t('lock ora contiene il nostro pid', cur.pid === process.pid);

// 4) release rimuove il proprio lock
c.release();
t('release rimuove il lock', !fs.existsSync(lockFile));

// 5) release non rimuove un lock altrui
fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, startedAt: 'x' }));
c.release(); // già rilasciato: deve essere no-op e NON toccare il lock altrui
t('release non tocca lock altrui', fs.existsSync(lockFile));

// 6) lock illeggibile → procede
fs.writeFileSync(lockFile, '{rotto');
const d = acquireRunLock(dir);
t('lock corrotto ignorato', d.ok === true);
d.release();

// 7) E17/A4 — aging: un PID vivo non basta, perché il PID di uno scraper ucciso
//    brutalmente può essere riusato dal sistema. Oltre LOCK_MAX_AGE il lock è
//    considerato residuo e sovrascritto anche col PID vivo (process.ppid qui).
const ora = Date.parse('2026-12-12T10:00:00.000Z');
const vecchio = new Date(ora - LOCK_MAX_AGE_MS - 1000).toISOString();
const recente = new Date(ora - 60000).toISOString();
t('lock recente non è troppo vecchio', lockTroppoVecchio({ pid: 1, startedAt: recente }, ora) === false);
t('lock oltre LOCK_MAX_AGE è troppo vecchio', lockTroppoVecchio({ pid: 1, startedAt: vecchio }, ora) === true);
t('startedAt assente → decide solo il PID (false)', lockTroppoVecchio({ pid: 1 }, ora) === false);
t('startedAt corrotto → false', lockTroppoVecchio({ pid: 1, startedAt: 'x' }, ora) === false);
t('lock null → false', lockTroppoVecchio(null, ora) === false);
t('soglia maxAge personalizzabile', lockTroppoVecchio({ pid: 1, startedAt: recente }, ora, 1000) === true);

// 8) acquire con PID VIVO ma lock vecchio → sovrascritto (il caso PID riusato)
fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, startedAt: vecchio }));
const e = acquireRunLock(dir, { nowMs: ora });
t('lock vecchio con pid vivo viene sovrascritto', e.ok === true);
t('dopo l\'overwrite il lock è nostro', JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid === process.pid);
e.release();

// 9) acquire con PID VIVO e lock fresco → ancora rifiutato (nessuna regressione)
fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, startedAt: recente }));
const f = acquireRunLock(dir, { nowMs: ora });
t('lock fresco con pid vivo resta bloccante', f.ok === false && f.holder.pid === process.ppid);

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\ntest-run-lock: ${ok} OK, ${fail} FAIL`);
process.exit(fail ? 1 : 0);