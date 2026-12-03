/**
 * scheduler.mjs — ripartenza programmata del raccolto Facebook.
 *
 * FB ha un limite giornaliero di raccolta: un run molto produttivo che poi ritorna
 * "nessuna nuova card" per diverso tempo è quasi sempre un tetto raggiunto, non un
 * feed vuoto. In quel caso ha senso fermarsi e riprendere il giorno dopo (scelta del
 * PO del 27/11), invece di consumare i cooldown su gruppi già esplorati.
 *
 * Stato in `facebook/output/schedule.json`:
 *   { "nextRunAt": "ISO", "reason": "...", "updatedAt": "ISO", "history": [...] }
 *
 * Il scheduler NON pianifica il primo run: senza un run precedente non c'è nulla da
 * decidere. `node facebook/probe/scheduler.mjs --next` printa la prossima finestra;
 * `scrape.mjs --auto-restart` rileva il tetto e riavvia il raccolto quando arriva
 * l'orario (il processo resta vivo, headed: la finestra si apre da sola).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const SCHEDULE_FILE = path.join(__dirname, '..', 'output', 'schedule.json');

const DAY_MS = 86400000;

export function readSchedule() {
  try {
    return JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
  } catch {
    return { nextRunAt: null, reason: null, updatedAt: null, history: [] };
  }
}

export function writeSchedule(sched) {
  fs.mkdirSync(path.dirname(SCHEDULE_FILE), { recursive: true });
  const tmp = `${SCHEDULE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(sched, null, 2), 'utf8');
  fs.renameSync(tmp, SCHEDULE_FILE);
  return sched;
}

/** Prossima esecuzione: null = si può lavorare subito. */
export function nextRunTime(sched = readSchedule()) {
  if (!sched?.nextRunAt) return null;
  const t = Date.parse(sched.nextRunAt);
  return Number.isNaN(t) ? null : t;
}

export function isDue(sched = readSchedule(), now = Date.now()) {
  const next = nextRunTime(sched);
  return next === null || now >= next;
}

/** Minuti (frazionali) alla prossima finestra; 0 se non pianificata o raggiunta. */
export function waitMs(sched = readSchedule(), now = Date.now()) {
  const next = nextRunTime(sched);
  return next === null ? 0 : Math.max(0, next - now);
}

/**
 * Decide se un raccolto "senza nuove card" va rimandato. Il marketplace dei gruppi ha
 * un tetto giornaliero e si ricarica in 24h: se newAds = 0 senza blocco, la finestra
 * viene spostata a +24h (st'ora). Se invece ha prodotto, la finestra si azzera.
 */
export function pianificaSeTetto(sched, stats, { log = () => {}, now = Date.now() } = {}) {
  const nuovi = stats?.nuovi ?? 0;
  const persi = stats?.scartati ?? 0;
  if (nuovi > 0) {
    // Raccolto ancora: nessuna ripartenza forzata, la finestra precedente è stata consumata.
    if (sched.nextRunAt) {
      sched.nextRunAt = null;
      sched.reason = null;
    }
    return writeSchedule({ ...sched, updatedAt: new Date(now).toISOString() });
  }
  // Nessuna card nuova: si riprova dopo 24h da questo run.
  const next = now + DAY_MS;
  sched.nextRunAt = new Date(next).toISOString();
  sched.reason = `tetto giornaliero presunto: 0 nuovi, ${persi} scartati`;
  sched.history = [...(sched.history || []), { at: new Date(now).toISOString(), ...stats }].slice(-30);
  log(`RACCOLTO: nessuna card nuova (${persi} scartati) → ripartenza programmata ${sched.nextRunAt}`);
  return writeSchedule(sched);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  if (args.includes('--clear')) {
    writeSchedule({ nextRunAt: null, reason: null, updatedAt: new Date().toISOString(), history: readSchedule().history });
    console.log('Finestra di ripartenza azzerata.');
  } else {
    const s = readSchedule();
    const next = nextRunTime(s);
    if (!next) {
      console.log('Nessuna ripartenza pianificata: il raccolto può girare subito.');
    } else if (isDue(s)) {
      console.log(`Ripartenza DUE (era ${s.nextRunAt}${s.reason ? ` — ${s.reason}` : ''}).`);
    } else {
      const w = waitMs(s);
      console.log(`Prossima finestra: ${s.nextRunAt} (tra ${Math.round(w / 60000)} min)${s.reason ? ` — ${s.reason}` : ''}`);
    }
  }
}
