// ---------------------------------------------------------------------------
// /api/crm/requests — API AMMINISTRATIVA (dietro il gate password esistente,
// functions/_middleware.js + functions/api/_middleware.js: qui non si tocca
// nulla dell'autenticazione, si eredita quella del proprietario).
//   GET  → elenco richieste con stato, scadenza e progresso (vista Valutazioni)
//   POST → crea la richiesta e il primo invito monouso
//
// POST è idempotente su clientRequestId: il doppio tap su «Crea link» ritrova
// la richiesta già creata e restituisce lo stesso esito invece di duplicarla.
// Il token in chiaro compare SOLO in questa risposta: nel database resta
// l'impronta SHA-256. Un nuovo link per la stessa richiesta si ottiene con
// POST /api/crm/requests/<id>/reissue.
// ---------------------------------------------------------------------------

import { jsonResponse, readJson, whatsappMessage } from '../../../core/crm.mjs';
import { createRequest, listRequests } from '../../../core/crm-db.mjs';

export async function onRequestGet({ env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'CRM non configurato: binding CRM_DB mancante.' }, 503);
  return jsonResponse({ requests: await listRequests(db) });
}

export async function onRequestPost({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'CRM non configurato: binding CRM_DB mancante.' }, 503);

  let body;
  try {
    body = await readJson(request, 400_000);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Body non valido.') }, 400);
  }

  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) return jsonResponse({ error: 'Nessun immobile selezionato.' }, 400);

  let res;
  try {
    res = await createRequest(db, {
      items,
      title: body.title,
      recipient: body.recipient,
      clientRequestId: body.clientRequestId,
      origin: new URL(request.url).origin,
    });
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Creazione non riuscita.') }, 400);
  }

  const count = res.request.item_count;
  return jsonResponse({
    ok: true,
    id: res.request.id,
    url: res.url,
    expiresAt: Number(res.request.expires_at),
    count,
    reused: res.reused,
        // Nel database resta solo l'impronta: un secondo tap non può riconsegnare
        // lo stesso link. `needsReissue` = serve un nuovo link; `invitePending` =
        // quello già consegnato è ancora valido e non è stato consumato.
    needsReissue: !res.url,
        invitePending: Boolean(res.invitePending),
    message: res.url
      ? whatsappMessage({ count, url: res.url, expiresAt: Number(res.request.expires_at), recipient: res.request.recipient })
      : '',
  });
}