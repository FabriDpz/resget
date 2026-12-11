// ---------------------------------------------------------------------------
// POST /agent-api/redeem — consumo dell'invito.
//
// È l'UNICO punto che brucia il token, ed è un POST esplicito: la GET della
// pagina introduttiva (o l'anteprima di WhatsApp) non consuma nulla.
// Il riscatto è un singolo UPDATE condizionato dentro core/crm-db.mjs:
// due browser in gara producono un solo vincitore, il secondo riceve 409.
// ---------------------------------------------------------------------------

import { jsonResponse, isTokenShape, agentCookie, isHttps } from '../../core/crm.mjs';
import { redeemToken } from '../../core/crm-db.mjs';

export async function onRequestPost({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ ok: false, reason: 'unconfigured' }, 503);

  let token = '';
  try {
    const body = await request.json();
    token = String(body?.token || '');
  } catch { /* body assente o non JSON: token vuoto = invito inesistente */ }

  if (!isTokenShape(token)) return jsonResponse({ ok: false, reason: 'unknown' }, 404);

  const now = Date.now();
  const res = await redeemToken(db, token, now);
  if (!res.ok) {
    const status = res.reason === 'used' ? 409 : res.reason === 'expired' || res.reason === 'revoked' ? 410 : 404;
    return jsonResponse({ ok: false, reason: res.reason }, status);
  }

  return jsonResponse({ ok: true, expiresAt: res.expiresAt }, 200, {
    'Set-Cookie': agentCookie(res.session, res.expiresAt, { now, secure: isHttps(request) }),
  });
}

export async function onRequest() {
  return jsonResponse({ error: 'Metodo non previsto.' }, 405, { Allow: 'POST' });
}