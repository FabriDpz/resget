// ---------------------------------------------------------------------------
// DECISION-MODEL (FASE STRUTTURALE DEL RADAR) — ranking additivo degli annunci
// con il modello decisionale Alibaba (`decision-model`, Qwen Domain Model
// INCLUSO nel Token Plan: nessuna chiave aggiuntiva, verificato live 08/12).
// Risposte tipizzate con probabilità, non testo generato. ~1 s/annuncio.
// Uso: npm run decision [-- [--max-ads N] [--max-minutes M]
//      [--id p:id] [--dry-run] [--force] [--concurrency N]]
// TUTTI gli annunci con prezzo, priorità affitto → RENO → BIG/SMA → resto.
// Cache per STATE-HASH: si rianalizza solo quando i dati dell'annuncio
// cambiano (prezzo, stato, vision, ribassi) → il run quotidiano paga i delta.
// Fail-closed: sotto probabilità 0.6 l'esito è registrato ma non applicato;
// mai un veto su BIG/SMA. Registro: decision-registro.json.
// Fase fissa in coda a run-all.mjs (dopo la visione GPU), flag --no-decision.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DECISION_CONFIG, DECISION_QUESTIONS, buildDecisionState, callDecision, selectPilotAds, decisionStateKey } from './core/decision.mjs';
import { analyzeFlip, computeMedians, subzonaKey } from './core/flip.mjs';
import { loadAllPriceHistoriesD1 } from './core/history-store.mjs';
import { openRegistro, loadRegistro } from './core/registri.mjs';
import { fetchMarksSnapshot, marksIndex, matchMarcato } from './core/marks-snapshot.mjs';
import { detectNonResidential, applyProfiles } from './core/filters.mjs';
import { applyVisionRegistry } from './core/vision-apply.mjs';
import { analyzeAffittiOpportunities } from './core/affitto.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const getOpt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const MAX_ADS = Number(getOpt('--max-ads', '0')) || Infinity;
const MAX_MINUTES = Number(getOpt('--max-minutes', '60')) || 60;
const ONLY_ID = getOpt('--id', null);
const DRY = args.includes('--dry-run');
const FORCE = args.includes('--force');
// Pool di worker sulle chiamate bl decision (ognuna è un processo separato,
// request-file temporaneo proprio): annunci disgiunti, registro con mutex.
const CONCURRENCY = Math.max(1, Number(getOpt('--concurrency', '4')) || 1);
// D38: registro decision su D1 (fail-closed: load che lancia = script fermo).
const sReg = openRegistro('decision');
// Serializzazione dei flush D1 tra worker concorrenti (catena di promesse).
let flushChain = Promise.resolve();
function queueFlush() {
  const run = flushChain.then(() => sReg.flush(), () => sReg.flush());
  flushChain = run.catch(() => {});
  return run;
}

function latestJson(dir) {
  const out = path.join(__dirname, dir, 'output');
  if (!fs.existsSync(out)) return null;
  const files = fs.readdirSync(out).filter((f) => /^annunci-.*\.json$/i.test(f))
    .map((f) => ({ f, m: fs.statSync(path.join(out, f)).mtimeMs })).sort((a, b) => a.m - b.m);
  return files.length ? path.join(out, files[files.length - 1].f) : null;
}

// Annunci dell'ultimo run per portale, con esiti/flip/vision come nel build.
// immobiliare.it è standalone (niente adapter.mjs): incluso per nome.
const DIRS = fs.readdirSync(__dirname).filter((d) => {
  try {
    if (!fs.statSync(path.join(__dirname, d)).isDirectory()) return false;
    return fs.existsSync(path.join(__dirname, d, 'adapter.mjs'))
      || (d === 'immobiliare.it' && fs.existsSync(path.join(__dirname, d, 'scrape.mjs')));
  } catch { return false; }
});
const visionRegistro = await loadRegistro('vision');
// Storico prezzi: UNA lettura D1 per tutti i portali (non una per portale:
// sul canale CLI ogni lettura paginata costa minuti).
const storiciPrezzi = await loadAllPriceHistoriesD1();
const allAds = [];
const seen = new Set();
for (const dir of DIRS) {
  const f = latestJson(dir);
  if (!f) continue;
  const id = dir === 'immobiliare.it' ? 'immobiliare' : dir;
  let ads = [];
  try { ads = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
  const fresh = [];
  for (const a of ads) {
    const key = `${id}:${a.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ad = { ...a, portale: id };
    applyVisionRegistry(ad, visionRegistro);
    Object.assign(ad, applyProfiles(ad, {}));
    fresh.push(ad);
  }
  // Storico prezzi per portale (come nel build): alimenta i segnali stale.
  const storico = storiciPrezzi[dir] || {};
  analyzeFlip(fresh, { detectNonResidential, storico });
  allAds.push(...fresh);
}
const medians = computeMedians(allAds);
// Opportunità affitto (priorità massima del pilot), senza toccare il ledger.
const visionAffitti = await loadRegistro('affitti_vision');
analyzeAffittiOpportunities(allAds, { visionRegistry: visionAffitti });

const registro = await sReg.load();

// Ponte marks (D38): scartati/visitati dal PO fuori dal pool (il runner ha
// già gestito l'eventuale riapertura al ribasso). Fail-open senza snapshot.
const marksSnap = await fetchMarksSnapshot(process.env.RADAR_MARKS_ENV || 'prod');
const marksIdx = marksSnap ? marksIndex(marksSnap) : null;
let skipMarcati = 0;
const pool = (ONLY_ID
  ? allAds.filter((a) => `${a.portale}:${a.id}` === ONLY_ID)
  : selectPilotAds(allAds, { all: true })
).filter((a) => {
  if (marksIdx && matchMarcato(marksIdx, a)) { skipMarcati++; return false; }
  return true;
});
if (skipMarcati) console.log(`[marks] ${skipMarcati} annunci scartati/visitati esclusi dal decision-model (D38)`);

// Cache strutturale per state-hash: annuncio già analizzato con dati identici
// → cache hit; dati cambiati (prezzo/stato/vision/ribassi) → nuova chiamata.
const states = new Map();
for (const a of pool) {
  states.set(`${a.portale}:${a.id}`, buildDecisionState(a, { medianaMq: medians.medianaZona(subzonaKey(a.zona)) }));
}
const stateKey = (a) => decisionStateKey(states.get(`${a.portale}:${a.id}`));
const todo = pool
  .filter((a) => FORCE || registro[`${a.portale}:${a.id}`]?.stateKey !== stateKey(a))
  .slice(0, MAX_ADS);
console.log(`Decision-model (strutturale): pool ${pool.length}, da analizzare ${todo.length}, cache ${pool.length - pool.filter((a) => registro[`${a.portale}:${a.id}`]?.stateKey !== stateKey(a)).length} (registro: ${Object.keys(registro).length}). Budget: ${MAX_MINUTES} min.`);
if (!todo.length) { console.log('Niente da fare: tutti gli annunci hanno già un esito sui dati correnti (--force per rianalizzare).'); process.exit(0); }

if (DRY) {
  for (const a of todo.slice(0, 3)) {
    console.log(`\n--- ${a.portale}:${a.id} ---\n${buildDecisionState(a, { medianaMq: medians.medianaZona(subzonaKey(a.zona)) })}`);
  }
  console.log(`\n[dry-run] ${todo.length} annunci selezionati, nessuna chiamata.`);
  process.exit(0);
}

const t0 = Date.now();
const stats = { ok: 0, errors: 0, consecutivi: 0 };
let fatalAuth = false;
const queue = [...todo];
async function worker() {
  while (queue.length) {
    if (fatalAuth) return;
    if ((Date.now() - t0) > MAX_MINUTES * 60000) { console.log(`\nBudget tempo (${MAX_MINUTES} min) raggiunto: il resto al prossimo run.`); return; }
    if (stats.consecutivi >= 3) { console.log('3 errori consecutivi: STOP (il resto al prossimo run).'); return; }
    const ad = queue.shift();
    const key = `${ad.portale}:${ad.id}`;
    const state = states.get(key);
    const r = await callDecision(state, DECISION_QUESTIONS);
    if (!r.ok) {
      stats.errors++;
      stats.consecutivi++;
      console.log(`[decision] ${key}: ${r.error}`);
      if (/No API key|not authenticated|HTTP 401/i.test(r.error)) {
        console.log('Auth mancante: verifica il profilo token-plan di bl (`bl auth status --config token-plan`). STOP.');
        fatalAuth = true;
        return;
      }
      continue;
    }
    stats.consecutivi = 0;
    stats.ok++;
    const entry = { answers: r.answers, model: DECISION_CONFIG.model, stateKey: stateKey(ad), data: new Date().toISOString().slice(0, 10) };
    registro[key] = entry;
    sReg.set(key, entry);
    await queueFlush(); // crash-safe per annuncio (flush serializzato tra worker)
    const brief = Object.entries(r.answers).map(([id, a]) => `${id}=${a.value}${a.probability != null ? ` (${a.probability.toFixed(2)})` : ''}`).join(' ');
    console.log(`[decision ${stats.ok}/${todo.length}] ${key}: ${brief}`);
  }
}
console.log(`Concorrenza: ${CONCURRENCY} worker.`);
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
console.log(`\nFine: ${stats.ok} ok, ${stats.errors} errori. Registro: D1 store 'decision'.`);
console.log('Ora: node build-site.mjs per propagare il ranking al sito.');
process.exit(stats.ok === 0 && stats.errors > 0 ? 1 : 0);