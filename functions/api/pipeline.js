// ---------------------------------------------------------------------------
// /api/pipeline — pipeline operativa post-selezione su D1 (D39).
// Dietro il gate password esistente (functions/_middleware.js + api/_middleware).
//   GET  → tutte le righe { pipeline: { 'portale:id': entry }, fasi: [...] }
//   POST → { op:'save', keys:[...], v:{fase,data,note,offerta,url,titolo} }
//          { op:'esito', keys:[...], esito }   aggiorna l'esito dell'offerta
//          { op:'delete', keys:[...] }         rimuove la pipeline
// Un'operazione per richiesta, come /api/marks.
// ---------------------------------------------------------------------------

import { jsonResponse, readJson } from '../../core/crm.mjs';
import { FASI, NOTA_MAX, listPipeline, saveFase, saveOffertaEsito, deletePipeline } from '../../core/pipeline-db.mjs';

export async function onRequestGet({ env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);
  return jsonResponse({ ok: true, fasi: FASI, pipeline: await listPipeline(db) });
}

export async function onRequestPost({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);

  let body;
  try {
    body = await readJson(request, NOTA_MAX * 60 + 100_000);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Body non valido.') }, 400);
  }

  try {
    if (body.op === 'save') {
      const keys = await saveFase(db, body.keys, body.v || {});
      return jsonResponse({ ok: true, keys });
    }
    if (body.op === 'esito') {
      await saveOffertaEsito(db, body.keys, body.esito);
      return jsonResponse({ ok: true });
    }
    if (body.op === 'delete') {
      await deletePipeline(db, body.keys);
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ error: 'op non valida: save | esito | delete.' }, 400);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Operazione non riuscita.') }, 400);
  }
}