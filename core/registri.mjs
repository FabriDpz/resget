// ---------------------------------------------------------------------------
// Facciata dei registri macchina su D1 (D38) per gli script del radar.
// Un solo punto dove si decide l'ambiente (RADAR_REGISTRY_ENV, default dev —
// scelta PO: i registri del radar locale vivono sul D1 di sviluppo) e si
// caricano/flushano gli store. La forma dei dati è IDENTICA ai vecchi file
// JSON: i consumatori (build-site, filtri, vision-apply) non cambiano.
//
//   loadRegistro(nome)        → oggetto chiave→valore (kv)
//   flushRegistro(nome, obj)  → replace + flush (registri whole-object)
//   openRegistro(nome)        → kvStore per scritture incrementali per chiave
//
// Fail-closed: D1 irraggiungibile → lancia. Primo avvio con store vuoto e
// file legacy presente → import one-shot automatico (poi .bak-d1 a cura
// dello script scripts/registri-import.mjs).
// ---------------------------------------------------------------------------

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { d1Client } from './d1-api.mjs';
import { kvStore } from './registry-store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// nome store → vecchio file JSON (per l'import one-shot).
export const REGISTRI = {
  vision: 'vision-registro.json',
  decision: 'decision-registro.json',
  dedup_ai: 'dedup-ai-registro.json',
  ai_cache: 'ai-cache.json',
  residui: 'ai-residui.json',
  lead_verifiche: 'lead-verifiche.json',
  affitti_vision: 'affitti-vision.json',
  // D65: esito dell'ultimo run locale per profilo di selezione (area profilo).
  profile_runs: 'profile-runs.json',
};

export const registryEnv = () => process.env.RADAR_REGISTRY_ENV || 'dev';

export function openRegistro(nome) {
  const legacy = REGISTRI[nome];
  if (!legacy) throw new Error(`registro ignoto: ${nome}`);
  return kvStore(d1Client(registryEnv()), nome, { legacyFile: path.join(ROOT, legacy) });
}

// Batch independent registry reads without caching mutable state. Empty stores
// still go through the legacy importer, preserving first-run behavior.
export async function loadRegistri(nomi, { db = d1Client(registryEnv()) } = {}) {
  for (const nome of nomi) if (!REGISTRI[nome]) throw new Error(`registro ignoto: ${nome}`);
  if (!nomi.length) return [];
  const placeholders = nomi.map(() => '?').join(',');
  const rows = (await db.prepare(`SELECT store, k, v FROM registry WHERE store IN (${placeholders})`).bind(...nomi).all()).results || [];
  return Promise.all(nomi.map(async (nome) => {
    const group = rows.filter((r) => r.store === nome);
    if (!group.length) return kvStore(db, nome, { legacyFile: path.join(ROOT, REGISTRI[nome]) }).load();
    const data = {};
    for (const row of group) { try { data[row.k] = JSON.parse(row.v); } catch { /* same as kvStore */ } }
    return data;
  }));
}

export async function loadRegistro(nome) {
  const s = openRegistro(nome);
  return s.load();
}

// Sostituzione wholesale: per i registri che gli script riscrivono per intero
// (residui, lead, affitti-vision). Le chiavi sparite vengono cancellate.
export async function flushRegistro(nome, obj) {
  const s = openRegistro(nome);
  await s.load();
  s.replace(obj || {});
  await s.flush();
}