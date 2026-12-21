// ---------------------------------------------------------------------------
// /api/profiles — profili di selezione (D65).
// Dietro il gate del sito (functions/_middleware.js + api/_middleware.js):
// qui eredita l'autenticazione. Le MUTAZIONI in più richiedono il gate admin
// (adminAccess: operatore in whitelist admin + ADMIN_PASSWORD) perché toccano
// parametri e archivio condivisi; la LETTURA basta il sito.
//
//   GET  ?includeDeleted=1&audit=1
//        → { ok, profiles:[...], audit?:[...], source }
//        Ogni profilo espone `paramsHash` (= hash dei parametri salvati) e
//        `publishedHash` (hash pubblicato nell'ultima build, letto da
//        core/published-data): se differiscono il sito mostra il badge
//        «parametri modificati — da applicare».
//   POST { op:'save', id, name?, params? }        → { ok, profile, changed }
//        { op:'create', name, kind, params, id? } → { ok, profile }
//        { op:'delete', id }                      → { ok, profile }
//        { op:'restore-defaults' }                → { ok, restored:[...] }
//
// `actor` (operatore) si ricava dal cookie firmato: mai dal body.
// Ogni mutazione scrive una riga in profile_audit (core/profiles-db.mjs).
// Elimina = soft delete: il Worker non può cancellare i file della macchina
// locale (archivio unico: `<portale>/output/*-<id>.json` + `media/`): il sito
// mostra il comando `npm run profile:purge -- --id <id>` e lo stato resta
// tracciato. L'esito dell'ultimo run locale vive in D1 dev (store KV
// `profile_runs`): qui non si legge (binding legato a prod) e il sito lo
// espone dal payload della build.
// ---------------------------------------------------------------------------

import { jsonResponse, readJson } from '../../core/crm.mjs';
import { adminAccess, adminDenied, operatorFromRequest } from '../../core/site-auth.mjs';
import { publishedManifest } from '../../core/published-data.mjs';
import {
  listProfiles,
  listProfileAudit,
  createProfile,
  saveProfile,
  deleteProfile,
  restoreDefaultProfiles,
  loadActiveProfilesSafe,
} from '../../core/profiles-db.mjs';

const BODY_MAX = 64 * 1024;

export async function onRequestGet({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);
  const url = new URL(request.url);
  const includeDeleted = url.searchParams.get('includeDeleted') === '1';
  const wantAudit = url.searchParams.get('audit') === '1';
  try {
    let profiles;
    let source = 'd1';
    if (includeDeleted) {
      profiles = await listProfiles(db, { includeDeleted: true });
      if (!profiles.length) {
        profiles = (await loadActiveProfilesSafe(db)).profiles;
        source = 'defaults';
      }
    } else {
      const res = await loadActiveProfilesSafe(db);
      profiles = res.profiles;
      source = res.source;
    }
    // `publishedHash` = hash dei profili nell'ultima build pubblicata (manifest
    // del catalogo). Se differisce dai paramsHash salvati il sito mostra il
    // badge «parametri modificati — da applicare». Manifest assente/illeggibile
    // → null (fail-open: il sito mostra semplicemente "non pubblicato").
    let publishedHash = null;
    try {
      const manifest = await publishedManifest(env);
      if (typeof manifest.profilesHash === 'string') publishedHash = manifest.profilesHash;
    } catch { /* catalogo non pubblicato: nulla da confrontare */ }
    const out = { ok: true, profiles, source, publishedHash };
    if (wantAudit) out.audit = await listProfileAudit(db);
    return jsonResponse(out);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Lettura profili non riuscita.') }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);

  const acc = await adminAccess(request, env);
  if (!acc.ok) return adminDenied(acc);
  const actor = acc.operatore || await operatorFromRequest(request, env.CHAT_PASSWORD);

  let body;
  try {
    body = await readJson(request, BODY_MAX);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Body non valido.') }, 400);
  }

  try {
    const now = Date.now();
    if (body.op === 'save') {
      if (!body.id) return jsonResponse({ error: 'id mancante.' }, 400);
      const res = await saveProfile(db, String(body.id), { name: body.name, params: body.params }, actor, now);
      return jsonResponse({ ok: true, profile: res.profile, changed: res.changed, operatore: actor });
    }
    if (body.op === 'create') {
      const profile = await createProfile(db, body, actor, now);
      return jsonResponse({ ok: true, profile, operatore: actor });
    }
    if (body.op === 'delete') {
      if (!body.id) return jsonResponse({ error: 'id mancante.' }, 400);
      const profile = await deleteProfile(db, String(body.id), actor, now);
      return jsonResponse({ ok: true, profile, operatore: actor });
    }
    if (body.op === 'restore-defaults') {
      const res = await restoreDefaultProfiles(db, actor, now);
      return jsonResponse({ ok: true, restored: res.restored, operatore: actor });
    }
    return jsonResponse({ error: 'op non valida: save | create | delete | restore-defaults.' }, 400);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Operazione non riuscita.') }, 400);
  }
}
