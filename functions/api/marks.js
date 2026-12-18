// ---------------------------------------------------------------------------
// /api/marks — registri delle azioni del proprietario su D1 (D33).
// Dietro il gate password esistente (functions/_middleware.js + api/_middleware):
// qui si eredita l'autenticazione, non si tocca nulla.
//   GET  → tutti i registri { scarto, preferito, visitato } (chiave → voce)
//   POST → { op:'save', kind, keys:[...], entry:{...} } upsert di un annuncio
//          { op:'delete', kind, keys:[...], url } rimozione (anche per URL)
//          { op:'migrate', registri:{...} } import one-shot dal localStorage
// Un'operazione per richiesta: il client le accoda, niente merge concorrenti.
// Ogni scrittura firma la voce con `chi` = operatore del cookie (migration
// 0011); un `chi` inviato dal client viene ignorato.
// ---------------------------------------------------------------------------

import { jsonResponse, readJson } from '../../core/crm.mjs';
import { listMarks, saveMark, deleteMark, migrateMarks, MOTIVO_MAX } from '../../core/marks-db.mjs';
// Identità operatore: l'autore di una marcatura si legge dal cookie firmato,
// MAI dal body (un client potrebbe spacciarsi per un altro operatore).
import { operatorFromRequest } from '../../core/site-auth.mjs';
import { publishedReference } from '../../core/scarti-memoria.mjs';
import { loadPublishedData } from '../../core/published-data.mjs';

export async function onRequestGet({ env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);
  return jsonResponse({ ok: true, registri: await listMarks(db) });
}

// Copia i registri della migrazione one-shot imponendo `chi` = operatore della
// richiesta: il localStorage del client non è una fonte affidabile.
const imponiChi = (registri, chi) => {
  const out = {};
  for (const [kind, reg] of Object.entries(registri || {})) {
    if (!reg || typeof reg !== 'object' || Array.isArray(reg)) continue;
    out[kind] = Object.fromEntries(Object.entries(reg).map(([k, v]) => [k, { ...(v || {}), chi }]));
  }
  return out;
};

export async function onRequestPost({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);

  let body;
  try {
    body = await readJson(request, MOTIVO_MAX * 60 + 100_000);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Body non valido.') }, 400);
  }

  try {
    // `chi` arriva dal cookie: senza cookie valido (client legacy X-Chat-Auth)
    // vale 'sconosciuto', e l'eventuale `chi` nel body viene comunque scartato.
    const chi = await operatorFromRequest(request, env.CHAT_PASSWORD);
    if (body.op === 'save') {
      const entry = { ...(body.entry || {}), chi };
      if (body.kind === 'scarto' && !entry.identita && Array.isArray(body.keys)) entry.identita = await publishedReference(body.keys, entry.url, () => loadPublishedData(env));
      const keys = await saveMark(db, body.kind, body.keys, entry);
      return jsonResponse({ ok: true, keys, chi });
    }
    if (body.op === 'delete') {
      await deleteMark(db, body.kind, body.keys, body.url, body.origine || '');
      return jsonResponse({ ok: true });
    }
    if (body.op === 'migrate') {
      const res = await migrateMarks(db, imponiChi(body.registri || {}, chi));
      return jsonResponse({ ok: true, imported: res.imported, registri: res.registri });
    }
    return jsonResponse({ error: 'op non valida: save | delete | migrate.' }, 400);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Operazione non riuscita.') }, 400);
  }
}
