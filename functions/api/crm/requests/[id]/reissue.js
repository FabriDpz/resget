// ---------------------------------------------------------------------------
// POST /api/crm/requests/<id>/reissue — nuovo invito di 24 ore.
//
// Vale per una richiesta aperta, scaduta o con invito già consumato. Invalida
// invito e sessione precedenti e CONSERVA tutte le risposte già salvate: la
// riemissione riprende la stessa richiesta, non ne crea una nuova.
// ---------------------------------------------------------------------------

import { jsonResponse, whatsappMessage } from '../../../../../core/crm.mjs';
import { reissue } from '../../../../../core/crm-db.mjs';

export async function onRequestPost({ request, params, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'CRM non configurato: binding CRM_DB mancante.' }, 503);

  const id = String(params.id || '');
  const res = await reissue(db, id);
  if (!res) return jsonResponse({ error: 'Richiesta non trovata.' }, 404);

  const req = await db.prepare('SELECT * FROM requests WHERE id = ?').bind(id).first();
  const url = `${new URL(request.url).origin}/v/${res.token}`;
  return jsonResponse({
    ok: true,
    id,
    url,
    expiresAt: res.expiresAt,
    count: req?.item_count || 0,
    message: whatsappMessage({ count: req?.item_count || 0, url, expiresAt: res.expiresAt, recipient: req?.recipient || '' }),
  });
}

export async function onRequest() {
  return jsonResponse({ error: 'Metodo non previsto.' }, 405, { Allow: 'POST' });
}