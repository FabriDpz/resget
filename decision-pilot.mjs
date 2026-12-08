// ---------------------------------------------------------------------------
// DECISION-MODEL (FASE STRUTTURALE DEL RADAR) — ranking additivo degli annunci
// con il modello decisionale Alibaba (`decision-model`, Qwen Domain Model
// INCLUSO nel Token Plan: nessuna chiave aggiuntiva, verificato live 08/12).
// Risposte tipizzate con probabilità, non testo generato. ~1 s/annuncio.
// Uso: npm run decision [-- [--max-ads N] [--max-minutes M]
//      [--id p:id] [--dry-run] [--force]]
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
import { analyzeFlip, loadPriceHistory, computeMedians, subzonaKey } from './core/flip.mjs';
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
const REGISTRO_FILE = path.join(__dirname, 'decision-registro.json');

function latestJson(dir) {
  const out = path.join(__dirname, dir, 'output');
  if (!fs.existsSync(out)) return null;
  const files = fs.readdirSync(out).filter((f) => /^annunci-.*\.json$/i.test(f))
    .map((f) => ({ f, m: fs.statSync(path.join(out, f)).mtimeMs })).sort((a, b) => a.m - b.m);
  return files.length ? path.join(out, files[files.length - 1].f) : null;
}

// Annunci dell'ultimo run per portale, con esiti/flip/vision come nel build.
const DIRS = fs.readdirSync(__dirname).filter((d) => {
  try { return fs.statSync(path.join(__dirname, d)).isDirectory() && fs.existsSync(path.join(__dirname, d, 'adapter.mjs')); } catch { return false; }
});
let visionRegistro = {};
try { visionRegistro = JSON.parse(fs.readFileSync(path.join(__dirname, 'vision-registro.json'), 'utf8')); } catch { /* assente */ }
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
  const storico = loadPriceHistory(path.join(__dirname, dir, 'output', 'prezzi-storico.json'));
  analyzeFlip(fresh, { detectNonResidential, storico });
  allAds.push(...fresh);
}
const medians = computeMedians(allAds);
// Opportunità affitto (priorità massima del pilot), senza toccare il ledger.
let visionAffitti = {};
try { visionAffitti = JSON.parse(fs.readFileSync(path.join(__dirname, 'affitti-vision.json'), 'utf8')); } catch { /* assente */ }
analyzeAffittiOpportunities(allAds, { visionRegistry: visionAffitti });

let registro = {};
try { registro = JSON.parse(fs.readFileSync(REGISTRO_FILE, 'utf8')); } catch { /* primo run */ }

const pool = ONLY_ID
  ? allAds.filter((a) => `${a.portale}:${a.id}` === ONLY_ID)
  : selectPilotAds(allAds, { all: true });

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
const stats = { ok: 0, errors: 0 };
for (const ad of todo) {
  if ((Date.now() - t0) > MAX_MINUTES * 60000) { console.log(`\nBudget tempo (${MAX_MINUTES} min) raggiunto: il resto al prossimo run.`); break; }
  const key = `${ad.portale}:${ad.id}`;
  const state = states.get(key);
  const r = await callDecision(state, DECISION_QUESTIONS);
  if (!r.ok) {
    stats.errors++;
    console.log(`[decision] ${key}: ${r.error}`);
    if (/No API key|not authenticated|HTTP 401/i.test(r.error)) {
      console.log('Auth mancante: verifica il profilo token-plan di bl (`bl auth status --config token-plan`). STOP.');
      break;
    }
    if (stats.errors >= 3) { console.log('3 errori consecutivi: STOP (il resto al prossimo run).'); break; }
    continue;
  }
  stats.errors = 0;
  stats.ok++;
  registro[key] = { answers: r.answers, model: DECISION_CONFIG.model, stateKey: stateKey(ad), data: new Date().toISOString().slice(0, 10) };
  fs.writeFileSync(REGISTRO_FILE, JSON.stringify(registro, null, 2)); // crash-safe
  const brief = Object.entries(r.answers).map(([id, a]) => `${id}=${a.value}${a.probability != null ? ` (${a.probability.toFixed(2)})` : ''}`).join(' ');
  console.log(`[decision] ${key}: ${brief}`);
}
console.log(`\nFine: ${stats.ok} ok, ${stats.errors} errori. Registro: decision-registro.json.`);
console.log('Ora: node build-site.mjs per propagare il ranking al sito.');
process.exit(stats.ok === 0 && stats.errors > 0 ? 1 : 0);