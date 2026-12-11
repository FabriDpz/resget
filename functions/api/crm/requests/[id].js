// ---------------------------------------------------------------------------
// GET /api/crm/requests/<id> — dettaglio per la vista Valutazioni.
// Accettati, scartati, mancanti e note. Leggibile anche a richiesta conclusa
// o scaduta: il giudizio dell'agente resta consultabile.
// ---------------------------------------------------------------------------

import { jsonResponse } from '../../../../core/crm.mjs';
import { getRequest } from '../../../../core/crm-db.mjs';

export async function onRequestGet({ params, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'CRM non configurato: binding CRM_DB mancante.' }, 503);
  const detail = await getRequest(db, String(params.id || ''));
  if (!detail) return jsonResponse({ error: 'Richiesta non trovata.' }, 404);
  return jsonResponse(detail);
}

export async function onRequest() {
  return jsonResponse({ error: 'Metodo non previsto.' }, 405, { Allow: 'GET' });
}