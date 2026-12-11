// ---------------------------------------------------------------------------
// GET /agent-api/state — tutto e solo ciò che serve all'agente.
//
// La risposta è costruita a partire dalla richiesta legata alla SESSIONE
// (cookie HttpOnly), mai da un id passato dal client: un agente non può
// chiedere il lotto di un altro né leggere il dataset radar, che vive in un
// altro modulo e non è raggiungibile da qui.
// ---------------------------------------------------------------------------

import { jsonResponse } from '../../core/crm.mjs';
import { agentState } from '../../core/crm-db.mjs';

export async function onRequestGet({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'CRM non configurato.' }, 503);

  const state = await agentState(db, request);
  if (!state) return jsonResponse({ error: 'Accesso richiesto.', reason: 'unauthorized' }, 401);
  if (state.reason) return jsonResponse({ error: 'Accesso non più valido.', reason: state.reason }, 403);
  return jsonResponse(state);
}

export async function onRequest() {
  return jsonResponse({ error: 'Metodo non previsto.' }, 405, { Allow: 'GET' });
}