// ---------------------------------------------------------------------------
// POST /api/crm/requests/<id>/revoke — revoca dell'accesso dell'agente.
//
// Invalida inviti e sessioni della richiesta. Le risposte restano dove sono:
// revocare l'accesso non cancella il lavoro già fatto dall'agente.
// ---------------------------------------------------------------------------

import { jsonResponse } from '../../../../../core/crm.mjs';
import { revoke } from '../../../../../core/crm-db.mjs';

export async function onRequestPost({ params, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'CRM non configurato: binding CRM_DB mancante.' }, 503);

  const res = await revoke(db, String(params.id || ''));
  if (!res) return jsonResponse({ error: 'Richiesta non trovata.' }, 404);
  return jsonResponse({ ok: true });
}

export async function onRequest() {
  return jsonResponse({ error: 'Metodo non previsto.' }, 405, { Allow: 'POST' });
}