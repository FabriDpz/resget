// Caricamento una-tantum delle regole imparate attive (D41) per i processi
// di raccolta/build. UNA lettura D1 per processo, cache in memoria;
// fail-open: D1 irraggiungibile o store vuoto → [] (comportamento pre-D41).
// Il Worker NON usa questo modulo (trasporto CLI): legge il registry col
// binding D1 se mai servisse; oggi le regole si applicano solo lato radar.
// Ambiente: vedi settingsEnv() in core/settings.mjs — i dati umani (qui le
// regole imparate, revocabili dall'Admin) stanno su prod; RADAR_ENV=dev per
// provare localmente.

import { d1Client } from './d1-api.mjs';
import { kvStore } from './registry-store.mjs';
import { activeRules } from './filters-learned.mjs';
import { settingsEnv } from './settings.mjs';

let cache = null; // [] o array di regole attive; null = non ancora caricato

export async function loadLearnedRules({ log = () => {}, env } = {}) {
  if (cache) return cache;
  const target = settingsEnv(env);
  try {
    const s = kvStore(d1Client(target), 'filters_learned');
    const reg = await s.load();
    cache = activeRules(reg);
    if (cache.length) log(`[filtri] ${cache.length} regole imparate attive (D41)`);
  } catch (e) {
    log(`[filtri] regole imparate non caricabili (${String(e.message).slice(0, 100)}): nessuna regola applicata`);
    cache = [];
  }
  return cache;
}

// Solo per i test: azzera la cache di processo.
export function resetLearnedRulesCache() { cache = null; }