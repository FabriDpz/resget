// Scraper Facebook (gruppi immobiliari) — BIG/SMA + flip.
// Uso: node facebook/scrape.mjs [--headless] [--max-ads N] [--resume <json>] [--auto-restart]
//
// --auto-restart: se il raccolto non produce annunci nuovi (tetto giornaliero del
// marketplace dei gruppi), pianifica la ripartenza a +24h e resta vivo fino alla
// finestra, poi rilancia headed (la finestra si riapre da sola). Senza il flag il
// comportamento è identico a prima.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPortal } from '../core/runner.mjs';
import adapter from './adapter.mjs';
import { readSchedule, isDue, waitMs, pianificaSeTetto } from './scheduler.mjs';

const argv = process.argv.slice(2);
const AUTO = argv.includes('--auto-restart');
const OUTPUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'output');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

// runPortal non espone il riepilogo al chiamante: si legge l'ultimo summary scritto
// dalla run corrente (mtime successivo all'avvio).
function ultimoSummary(dopo) {
  let best = null;
  try {
    for (const f of fs.readdirSync(OUTPUT_DIR)) {
      if (!/^run-summary-.*\.json$/.test(f)) continue;
      const p = path.join(OUTPUT_DIR, f);
      const st = fs.statSync(p);
      if (st.mtimeMs < dopo - 1000) continue;
      if (!best || st.mtimeMs > best.mtimeMs) best = { p, mtimeMs: st.mtimeMs };
    }
  } catch { /* manca la directory output */ }
  if (!best) return null;
  try { return JSON.parse(fs.readFileSync(best.p, 'utf8')); } catch { return null; }
}

async function main() {
  for (;;) {
    if (AUTO) {
      const sched = readSchedule();
      const w = waitMs(sched);
      if (!isDue(sched) && w > 60000) {
        log(`In attesa della finestra di ripartenza: ${sched.nextRunAt} (${(w / 3600000).toFixed(1)}h)${sched.reason ? ` — ${sched.reason}` : ''}`);
        await sleep(w);
      }
    }
    const startedAt = Date.now();
    await runPortal(adapter, import.meta.url, argv);
    if (!AUTO) return;

    const sum = ultimoSummary(startedAt);
    if (!sum) { log('Nessun run-summary letto: ripartenza non pianificata.'); return; }
    if (sum.blocked) { log(`Run bloccato (${sum.blocked}): comanda il cooldown del portale, non il scheduler.`); return; }
    pianificaSeTetto(readSchedule(), {
      nuovi: sum.newAds,
      scartati: (sum.failed ?? 0) + (sum.scartati ?? 0),
      big: sum.big,
      sma: sum.sma,
    });
    if ((sum.newAds ?? 0) > 0) return; // sta ancora raccogliendo: il prossimo run si lancia a mano
    log('Raccolto esaurito: processo in vita, riparte alla finestra programmata.');
  }
}

main().catch((e) => {
  console.error(`Errore fatale: ${e?.message || e}`);
  process.exitCode = 1;
});
