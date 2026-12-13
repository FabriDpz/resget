// ---------------------------------------------------------------------------
// /api/pipeline — pipeline operativa post-selezione su D1 (D39).
// Dietro il gate password esistente (functions/_middleware.js + api/_middleware).
//   GET  → tutte le righe { pipeline: { 'portale:id': entry }, fasi: [...], operatori: [...] }
//   POST → { op:'save', keys:[...], v:{fase,data,note,offerta,url,titolo} }
//          { op:'esito', keys:[...], esito }   aggiorna l'esito dell'offerta
//          { op:'delete', keys:[...] }         rimuove la pipeline
// Un'operazione per richiesta, come /api/marks. Ogni passaggio è firmato con
// `chi` = operatore del cookie (migration 0011); il `chi` del body si ignora.
// ---------------------------------------------------------------------------

import { jsonResponse, readJson } from '../../core/crm.mjs';
import { FASI, NOTA_MAX, listPipeline, saveFase, saveOffertaEsito, deletePipeline } from '../../core/pipeline-db.mjs';
import { OPERATORI, operatorFromRequest } from '../../core/site-auth.mjs';

export async function onRequestGet({ env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);
  // `operatori`: il client non li usa ancora, ma così la prossima onda può
  // mostrare l'etichetta di chi ha scritto il passaggio senza hardcodarla.
  return jsonResponse({ ok: true, fasi: FASI, operatori: OPERATORI, pipeline: await listPipeline(db) });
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
    // Identità dal cookie firmato: `chi` nel body non viene considerato.
    const chi = await operatorFromRequest(request, env.CHAT_PASSWORD);
    if (body.op === 'save') {
      const keys = await saveFase(db, body.keys, { ...(body.v || {}), chi });
      return jsonResponse({ ok: true, keys, chi });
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