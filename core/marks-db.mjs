// ---------------------------------------------------------------------------
// Registri delle azioni del proprietario su D1 (binding CRM_DB) — D33.
//
// Tre registri indipendenti con le stesse chiavi di core/scarti.mjs:
//   scarto    → 🗑 nasconde l'annuncio, con motivo e categorie (D29)
//   preferito → ★ non nasconde nulla
//   visitato  → 🏠 nasconde senza motivo (D30)
//
// Una riga per chiave `portale:id` (annuncio + tutte le fonti dedup), come nel
// vecchio registro localStorage: il match lato client resta invariato
// (RADAR_SCARTI.isScartato/isMarcato). Il server valida kind, forma della
// chiave e lunghezza dei campi: nessuna fiducia nel client.
// ---------------------------------------------------------------------------

import { scartoKey, normUrl } from './scarti.mjs';
import { normalizzaCategorie } from './motivi-scarto.mjs';

export const MARK_KINDS = ['scarto', 'preferito', 'visitato'];
export const MOTIVO_MAX = 2000;
const MAX_ROWS_PER_WRITE = 50;      // un annuncio ha poche fonti; oltre è abuso
const MAX_MIGRATE_ROWS = 2000;      // migrazione one-shot dei tre registri

const now = () => Date.now();

// Chiave valida: stessa forma accettata da SC.normalizeScarti nel browser.
const KEY_RE = /^[a-z0-9._-]+:.+$/i;

export function isMarkKind(kind) {
  return MARK_KINDS.includes(String(kind || ''));
}

// Normalizza una voce in arrivo. Lancia su kind/chiave non validi: il chiamante
// (API) traduce in 400. `data` assente → oggi; categorie sempre normalizzate.
export function normalizeMark(kind, k, v = {}, nowMs = now()) {
  if (!isMarkKind(kind)) throw new Error(`kind non valido: ${kind}`);
  const key = String(k || '').trim();
  if (!KEY_RE.test(key) || key.length > 200) throw new Error(`chiave non valida: ${key}`);
  // La chiave deve essere coerente con la forma portale:id di scartoKey.
  const [p, ...rest] = key.split(':');
  if (scartoKey({ portale: p, id: rest.join(':') }) !== key) throw new Error(`chiave non valida: ${key}`);
  const data = String(v.data || '').slice(0, 10) || new Date(nowMs).toISOString().slice(0, 10);
  return {
    kind: String(kind),
    k: key,
    motivo: String(v.motivo || '').slice(0, MOTIVO_MAX),
    categorie: JSON.stringify(normalizzaCategorie(v.categorie)),
    data,
    url: normUrl(v.url || ''),
    titolo: String(v.titolo || '').slice(0, 300),
    updated_at: nowMs,
  };
}

// Voce nella forma del registro client (categorie come array, non JSON).
const toEntry = (r) => ({
  motivo: r.motivo, categorie: JSON.parse(r.categorie || '[]'),
  data: r.data, url: r.url, titolo: r.titolo, updatedAt: Number(r.updated_at),
});

// Tutti i registri in una lettura: { scarto: {k:entry}, preferito: {...}, visitato: {...} }
export async function listMarks(db) {
  const out = { scarto: {}, preferito: {}, visitato: {} };
  const rows = (await db.prepare('SELECT * FROM marks').bind().all()).results || [];
  for (const r of rows) {
    if (!out[r.kind]) continue;
    out[r.kind][r.k] = toEntry(r);
  }
  return out;
}

// Upsert di una o più chiavi dello stesso annuncio (stessa voce replicata).
// Ritorna le chiavi scritte. Transazione via batch: o tutte o nessuna.
export async function saveMark(db, kind, keys, entry, nowMs = now()) {
  if (!Array.isArray(keys) || !keys.length) throw new Error('nessuna chiave');
  if (keys.length > MAX_ROWS_PER_WRITE) throw new Error('troppe chiavi per scrittura');
  const stmts = keys.map((k) => {
    const m = normalizeMark(kind, k, entry, nowMs);
    return db.prepare(
      `INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(kind, k) DO UPDATE SET
         motivo = excluded.motivo, categorie = excluded.categorie, data = excluded.data,
         url = excluded.url, titolo = excluded.titolo, updated_at = excluded.updated_at`
    ).bind(m.kind, m.k, m.motivo, m.categorie, m.data, m.url, m.titolo, m.updated_at);
  });
  await db.batch(stmts);
  return keys;
}

// Rimuove le chiavi indicate e, se `url` è valorizzato, anche le voci salvate
// con lo stesso URL normalizzato (annuncio rientrato con id diverso).
export async function deleteMark(db, kind, keys, url = '') {
  if (!isMarkKind(kind)) throw new Error(`kind non valido: ${kind}`);
  if (!Array.isArray(keys) || !keys.length) throw new Error('nessuna chiave');
  if (keys.length > MAX_ROWS_PER_WRITE) throw new Error('troppe chiavi per scrittura');
  const u = normUrl(url || '');
  const ph = keys.map(() => '?').join(',');
  const stmts = [db.prepare(`DELETE FROM marks WHERE kind = ? AND k IN (${ph})`).bind(kind, ...keys)];
  if (u) stmts.push(db.prepare('DELETE FROM marks WHERE kind = ? AND url = ?').bind(kind, u));
  await db.batch(stmts);
  return { ok: true };
}

// Migrazione one-shot dal localStorage: il client invia i tre registri così
// com'erano. Upsert senza sovrascrivere voci più recenti già sul server
// (updated_at del client non è affidabile: si importa solo ciò che manca).
export async function migrateMarks(db, registri, nowMs = now()) {
  let imported = 0;
  const stmts = [];
  for (const kind of MARK_KINDS) {
    const reg = registri?.[kind];
    if (!reg || typeof reg !== 'object' || Array.isArray(reg)) continue;
    for (const [k, v] of Object.entries(reg)) {
      if (stmts.length >= MAX_MIGRATE_ROWS) throw new Error('troppi elementi da migrare');
      let m;
      try { m = normalizeMark(kind, k, v || {}, nowMs); } catch { continue; /* chiave corrotta: si salta */ }
      stmts.push(db.prepare(
        `INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(kind, k) DO NOTHING`
      ).bind(m.kind, m.k, m.motivo, m.categorie, m.data, m.url, m.titolo, m.updated_at));
    }
  }
  if (stmts.length) {
    const res = await db.batch(stmts);
    for (const r of res) imported += Number(r?.meta?.changes || 0);
  }
  return { imported, registri: await listMarks(db) };
}
