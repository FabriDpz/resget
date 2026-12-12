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

// Carica le settings dal D1 indicato (default dev). Fail-open totale.
export async function loadSettings(env = 'dev') {
  try {
    const s = kvStore(d1Client(env), 'settings');
    const data = await s.load();
    return { ...SETTINGS_DEFAULTS, ...(data || {}) };
  } catch {
    return { ...SETTINGS_DEFAULTS };
  }
}

export async function saveSettings(env, patch) {
  const s = kvStore(d1Client(env), 'settings');
  await s.load();
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in SETTINGS_DEFAULTS)) throw new Error(`setting ignota: ${k}`);
    s.set(k, v);
  }
  await s.flush();
  return { ...SETTINGS_DEFAULTS, ...s.all() };
}