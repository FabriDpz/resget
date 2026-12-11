// ---------------------------------------------------------------------------
// POST /agent-api/close — conclusione della valutazione.
//
// Blocca le modifiche solo quando ogni immobile ha un esito; altrimenti
// risponde 409 con la ripartizione aggiornata e la pagina mostra cosa manca.
// ---------------------------------------------------------------------------

import { jsonResponse } from '../../core/crm.mjs';
import { closeRequest } from '../../core/crm-db.mjs';

export async function onRequestPost({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'CRM non configurato.' }, 503);

  const res = await closeRequest(db, request);
  if (!res.ok) return jsonResponse({ error: 'Conclusione rifiutata.', reason: res.reason, tally: res.tally }, res.status);
  return jsonResponse(res);
}

export async function onRequest() {
  return jsonResponse({ error: 'Metodo non previsto.' }, 405, { Allow: 'POST' });
}