// ---------------------------------------------------------------------------
// Persistenza del ledger temporale su D1 (D38). Sostituisce ledger.json e
// ledger-affitti.json (blob chunked, store `ledger` / `ledger_affitti`).
// La LOGICA del ledger resta in core/ledger.mjs (pura, testata): qui solo
// load/save verso D1, con import one-shot dal file legacy a store vuoto.
//
// Fail-closed: D1 irraggiungibile → lancia (la build si ferma, niente scritture
// su file sostitutivi). Il chiamante distingue --no-ledger (build effimera).
// ---------------------------------------------------------------------------

import { loadBlob, saveBlob } from './registry-store.mjs';
import { d1Client } from './d1-api.mjs';
import { emptyLedger } from './ledger.mjs';

const env = () => process.env.RADAR_REGISTRY_ENV || 'dev';

// store: 'ledger' | 'ledger_affitti'. legacyFile: vecchio JSON in root.
export async function loadLedgerD1(store, legacyFile) {
  const l = await loadBlob(d1Client(env()), store, { legacyFile });
  if (l && l.version === 1 && l.entries) return l;
  return emptyLedger();
}

export async function saveLedgerD1(store, ledger) {
  await saveBlob(d1Client(env()), store, ledger);
}