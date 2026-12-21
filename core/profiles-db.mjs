// ---------------------------------------------------------------------------
// Persistenza dei profili di selezione (D65) — D1 (binding CRM_DB).
// Modulo PURO lato Node (nessun import di fs/path): lo usano sia il Worker
// (functions/api/profiles.js) sia gli script locali e i test (dbLike sqlite).
//
// Regole:
//  · delete = soft delete (status='deleted', deleted_at): annunci e media su
//    disco restano finché l'operatore non esegue il purge (il Worker non vede
//    il filesystem della macchina del radar);
//  · ogni mutazione scrive UNA riga in profile_audit con `actor` derivato dal
//    cookie firmato e la data (epoch ms);
//  · restore-defaults ripristina i 4 profili di base di
//    core/profiles-defaults.mjs (risorto se cancellato, parametri azzerati ai
//    default) e lascia intatti i profili custom.
// ---------------------------------------------------------------------------

import {
  DEFAULT_PROFILES_BY_ID,
  normalizeProfile,
  sanitizeProfileName,
  profileIdFromName,
  isProfileId,
  validateProfileParams,
} from './profiles.mjs';
import { defaultProfileRows } from './profiles.mjs';

const AUDIT_JSON_MAX = 4000;

const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
const first = async (db, sql, ...args) => {
  const rows = await all(db, sql, ...args);
  return rows[0] || null;
};
const run = async (db, sql, ...args) => db.prepare(sql).bind(...args).run();

async function audit(db, { profileId, action, actor, at, before, after }) {
  const trunc = (v) => (v === null || v === undefined ? null : JSON.stringify(v).slice(0, AUDIT_JSON_MAX));
  await run(
    db,
    'INSERT INTO profile_audit (profile_id, action, actor, at, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)',
    String(profileId || ''), String(action || ''), String(actor || 'sconosciuto').slice(0, 32),
    Number(at) || Date.now(), trunc(before), trunc(after),
  );
}

const toRow = (r) => ({ ...r, builtIn: Boolean(Number(r.built_in)) });

export async function listProfiles(db, { includeDeleted = false } = {}) {
  const rows = includeDeleted
    ? await all(db, 'SELECT * FROM selection_profiles ORDER BY built_in DESC, created_at ASC, id ASC')
    : await all(db, 'SELECT * FROM selection_profiles WHERE status = ? ORDER BY built_in DESC, created_at ASC, id ASC', 'active');
  return rows.map((r) => normalizeProfile(toRow(r)));
}

export async function getProfileRow(db, id, { includeDeleted = true } = {}) {
  const r = await first(
    db,
    includeDeleted
      ? 'SELECT * FROM selection_profiles WHERE id = ?'
      : 'SELECT * FROM selection_profiles WHERE id = ? AND status = ?',
    String(id || ''), ...(includeDeleted ? [] : ['active']),
  );
  return r ? normalizeProfile(toRow(r)) : null;
}

async function nextCustomId(db, name) {
  const base = profileIdFromName(name);
  if (!base) return null;
  let id = base;
  for (let i = 2; i <= 50; i += 1) {
    const ex = await first(db, 'SELECT id FROM selection_profiles WHERE id = ?', id);
    if (!ex) return id;
    id = `${base.slice(0, 28)}-${i}`;
  }
  return null;
}

// Crea un profilo custom. `kind` = 'vendita' | 'colli'. Ritorna il profilo creato.
export async function createProfile(db, input, actor, nowMs = Date.now()) {
  const name = sanitizeProfileName(input?.name);
  if (!name) throw new Error('nome obbligatorio');
  const kind = String(input?.kind || '');
  let id = String(input?.id || '').trim();
  if (id) {
    if (!isProfileId(id)) throw new Error(`id non valido: ${id}`);
    if (await first(db, 'SELECT id FROM selection_profiles WHERE id = ?', id)) {
      throw new Error(`id già esistente: ${id}`);
    }
  } else {
    id = await nextCustomId(db, name);
    if (!id) throw new Error('id non generabile dal nome');
  }
  const v = validateProfileParams(kind, input?.params);
  if (!v.ok) throw new Error(`parametri non validi: ${v.errors.join('; ')}`);

  await run(
    db,
    'INSERT INTO selection_profiles (id, name, kind, params_json, built_in, status, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, NULL)',
    id, name, kind, JSON.stringify(v.params), 'active', nowMs, nowMs,
  );
  const created = await getProfileRow(db, id);
  await audit(db, { profileId: id, action: 'create', actor, at: nowMs, before: null, after: created });
  return created;
}

// Aggiorna nome/parametri di un profilo esistente (attivo). Non cambia kind
// né id (lo schema di param dipende dal kind: cambiarlo invalida l'archivio).
export async function saveProfile(db, id, input, actor, nowMs = Date.now()) {
  const before = await getProfileRow(db, id, { includeDeleted: false });
  if (!before) throw new Error(`profilo inesistente o eliminato: ${id}`);
  const name = input?.name !== undefined ? sanitizeProfileName(input.name) : before.name;
  if (!name) throw new Error('nome obbligatorio');
  const kind = before.kind;
  const v = validateProfileParams(kind, input?.params ?? before.params);
  if (!v.ok) throw new Error(`parametri non validi: ${v.errors.join('; ')}`);
  const sameParams = JSON.stringify(v.params) === JSON.stringify(before.params);
  const sameName = name === before.name;
  if (sameParams && sameName) return { profile: before, changed: false };

  await run(
    db,
    'UPDATE selection_profiles SET name = ?, params_json = ?, updated_at = ? WHERE id = ? AND status = ?',
    name, JSON.stringify(v.params), nowMs, id, 'active',
  );
  const after = await getProfileRow(db, id);
  await audit(db, { profileId: id, action: 'save', actor, at: nowMs, before, after });
  return { profile: after, changed: true };
}

// Eliminazione logica (annunci e media restano su disco fino al purge).
export async function deleteProfile(db, id, actor, nowMs = Date.now()) {
  const before = await getProfileRow(db, id, { includeDeleted: false });
  if (!before) throw new Error(`profilo inesistente o già eliminato: ${id}`);
  await run(
    db,
    'UPDATE selection_profiles SET status = ?, updated_at = ?, deleted_at = ? WHERE id = ?',
    'deleted', nowMs, nowMs, id,
  );
  const after = await getProfileRow(db, id);
  await audit(db, { profileId: id, action: 'delete', actor, at: nowMs, before, after });
  return after;
}

// Seed dei 4 profili di base (idempotente): usato dalla migrazione logica al
// primo accesso, da restore-defaults e dal fallback del build.
export async function seedDefaultProfiles(db, nowMs = Date.now()) {
  const rows = defaultProfileRows(nowMs);
  let inserted = 0;
  for (const r of rows) {
    const res = await run(
      db,
      `INSERT OR IGNORE INTO selection_profiles (id, name, kind, params_json, built_in, status, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      r.id, r.name, r.kind, r.params_json, r.built_in, r.status, r.created_at, r.updated_at,
    );
    inserted += Number(res?.meta?.changes) || 0;
  }
  return { inserted, total: rows.length };
}

// Ripristina i profili di base: li ricrea se mancanti e riporta i parametri ai
// default (i custom restano come sono). Traccia in audit solo i cambi reali.
export async function restoreDefaultProfiles(db, actor, nowMs = Date.now()) {
  const rows = defaultProfileRows(nowMs);
  const restored = [];
  for (const r of rows) {
    const current = await first(db, 'SELECT * FROM selection_profiles WHERE id = ?', r.id);
    if (!current) {
      await run(
        db,
        `INSERT INTO selection_profiles (id, name, kind, params_json, built_in, status, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, 1, 'active', ?, ?, NULL)`,
        r.id, r.name, r.kind, r.params_json, nowMs, nowMs,
      );
      await audit(db, { profileId: r.id, action: 'restore', actor, at: nowMs, before: null, after: await getProfileRow(db, r.id) });
      restored.push(r.id);
      continue;
    }
    const before = normalizeProfile(toRow(current));
    const incoming = DEFAULT_PROFILES_BY_ID[r.id];
    const normalized = validateProfileParams(incoming.kind, incoming.params).params;
    const isDefaultNow = before.status === 'active'
      && before.name === incoming.name
      && JSON.stringify(before.params) === JSON.stringify(normalized);
    if (isDefaultNow) continue;
    await run(
      db,
      'UPDATE selection_profiles SET name = ?, kind = ?, params_json = ?, built_in = 1, status = ?, updated_at = ?, deleted_at = NULL WHERE id = ?',
      r.name, r.kind, JSON.stringify(normalized), 'active', nowMs, r.id,
    );
    await audit(db, { profileId: r.id, action: 'restore-defaults', actor, at: nowMs, before, after: await getProfileRow(db, r.id) });
    restored.push(r.id);
  }
  return { restored };
}

export async function listProfileAudit(db, { limit = 100 } = {}) {
  const n = Math.min(Math.max(1, Number(limit) || 100), 500);
  const rows = await all(db, 'SELECT * FROM profile_audit ORDER BY at DESC, id DESC LIMIT ?', n);
  return rows.map((r) => ({
    id: r.id,
    profileId: r.profile_id,
    action: r.action,
    actor: r.actor,
    at: r.at,
    before: r.before_json ? JSON.parse(r.before_json) : null,
    after: r.after_json ? JSON.parse(r.after_json) : null,
  }));
}

// Profili attivi "sicuri" per il build: se la tabella non esiste ancora o è
// vuota (migrazione non applicata) ritorna i default puri, senza scrivere.
export async function loadActiveProfilesSafe(db, { nowMs = 1766102400000 } = {}) {
  try {
    const rows = await listProfiles(db);
    if (rows.length) return { profiles: rows, source: 'd1' };
  } catch { /* tabella assente: fallback sotto */ }
  return {
    profiles: defaultProfileRows(nowMs).map((r) => normalizeProfile(toRow(r))),
    source: 'defaults',
  };
}
