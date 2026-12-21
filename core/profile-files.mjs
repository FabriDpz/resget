// ---------------------------------------------------------------------------
// Nomi dei file di output dei profili di selezione (D64) — modulo PURO.
//
// I profili NON hanno cartelle proprie: l'archivio resta quello storico
// (`<portale>/output`, `media/`) e il profilo viaggia come SUFFISSO nel nome
// del file: `annunci-<stamp>-<profileId>.json`, `run-summary-…`, `falliti-…`,
// `scarti-…`. I file senza suffisso sono i legacy: valgono come base per i 4
// profili di base (big/sma/mic/colline), mentre i profili custom leggono solo
// i propri file suffissati.
// ---------------------------------------------------------------------------

import { isProfileId, DEFAULT_PROFILES_BY_ID } from './profiles.mjs';

export const OUTPUT_KINDS = Object.freeze(['annunci', 'run-summary', 'falliti', 'scarti']);
const RE_FILE = /^(annunci|run-summary|falliti|scarti)-(.+)\.json$/i;
// Stamp di run: `YYYY-MM-DD-HH-MM` (new Date().toISOString().slice(0,16) con - al posto di :T).
const STAMP_LEN = 16;
const RE_STAMP = /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}$/;

// Nome file di output del profilo (profilo assente → nome storico senza suffisso).
export function profileOutputName(kind, stamp, profileId = null) {
  if (!OUTPUT_KINDS.includes(kind)) throw new Error(`Tipo file output non valido: ${kind}`);
  if (!stamp) throw new Error('Stamp mancante');
  if (profileId != null && !isProfileId(profileId)) throw new Error(`Id profilo non valido: ${profileId}`);
  return `${kind}-${stamp}${profileId ? `-${profileId}` : ''}.json`;
}

// Reverse di profileOutputName. Nomi non conformi (es. `annunci-legacy.json`)
// restituiscono profileId null: sono file legacy, non di un profilo.
export function parseOutputName(name) {
  const m = RE_FILE.exec(String(name ?? ''));
  if (!m) return null;
  const kind = m[1].toLowerCase();
  const rest = m[2];
  if (RE_STAMP.test(rest)) return { kind, stamp: rest, profileId: null };
  if (rest.length > STAMP_LEN + 1 && rest[STAMP_LEN] === '-') {
    const stamp = rest.slice(0, STAMP_LEN);
    const tail = rest.slice(STAMP_LEN + 1);
    if (RE_STAMP.test(stamp) && isProfileId(tail)) return { kind, stamp, profileId: tail };
  }
  return { kind, stamp: rest, profileId: null };
}

export function isBaseProfileId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(DEFAULT_PROFILES_BY_ID, id);
}

// Un file appartiene al profilo se porta il suo suffisso. I file legacy senza
// suffisso valgono solo per i profili di base (base condivisa dei 4 iniziali).
export function fileBelongsToProfile(name, profileId) {
  if (!profileId) return true;
  const parsed = parseOutputName(name);
  if (parsed?.profileId) return parsed.profileId === profileId;
  return isBaseProfileId(profileId);
}
