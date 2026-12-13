// ---------------------------------------------------------------------------
// Impostazioni globali del radar (D38, sezione Admin). Vivono nello store
// `settings` del registry su D1 (chiave → valore). Lettura fail-open: se D1
// non risponde o la chiave manca, vale il DEFAULT qui sotto — un run non si
// ferma mai per una setting assente.
//
// Le settings sono parametrizzazioni OPERATIVE (soglie, budget, interruttori),
// mai criteri immobiliari: quelli restano in core/criteri.mjs (D28).
// ---------------------------------------------------------------------------

import { d1Client } from './d1-api.mjs';
import { kvStore } from './registry-store.mjs';
// I DEFAULT vivono in un modulo puro (settings-defaults.mjs) importabile
// anche dal Worker: qui re-export per compatibilità con gli script esistenti.
import { SETTINGS_DEFAULTS } from './settings-defaults.mjs';
export { SETTINGS_DEFAULTS };

// ---------------------------------------------------------------------------
// RISOLUZIONE DELL'AMBIENTE PER I DATI UMANI (split-brain chiuso, D38+).
// settings / filters_learned / marks / pipeline sono dati UMANI: vivono dove
// opera l'utente, cioè PROD (il sito legge e scrive lì). I registri macchina
// (vision, decision, dedup, ai_cache, run_reports, sync_jobs) restano su DEV
// e NON passano da questa funzione.
// Una sola variabile governa i dati umani: RADAR_ENV (default prod).
// RADAR_ENV=dev è la via per provare localmente contro il D1 di sviluppo.
// Funzione pura: nessun I/O, collaudata in test-settings.mjs.
// ---------------------------------------------------------------------------
const ENV_VALIDI = new Set(['prod', 'dev']);
export const SETTINGS_ENV_DEFAULT = 'prod';

export function settingsEnv(explicit) {
  const e = typeof explicit === 'string' ? explicit.trim() : '';
  if (ENV_VALIDI.has(e)) return e;
  const daEnv = String(process.env.RADAR_ENV || '').trim();
  if (ENV_VALIDI.has(daEnv)) return daEnv;
  return SETTINGS_ENV_DEFAULT;
}

// Carica le settings dal D1 dei dati umani (default settingsEnv() = prod;
// un 'dev' esplicito continua a funzionare per i chiamanti storici).
// Fail-open totale: un run non si ferma mai per colpa delle settings.
export async function loadSettings(env) {
  const target = settingsEnv(env);
  try {
    const s = kvStore(d1Client(target), 'settings');
    const data = await s.load();
    return { ...SETTINGS_DEFAULTS, ...(data || {}) };
  } catch {
    return { ...SETTINGS_DEFAULTS };
  }
}

// Scrittura (script locali): stesso ambiente dei dati umani di loadSettings,
// così ciò che si salva è ciò che il run legge.
export async function saveSettings(env, patch) {
  const s = kvStore(d1Client(settingsEnv(env)), 'settings');
  await s.load();
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in SETTINGS_DEFAULTS)) throw new Error(`setting ignota: ${k}`);
    s.set(k, v);
  }
  await s.flush();
  return { ...SETTINGS_DEFAULTS, ...s.all() };
}