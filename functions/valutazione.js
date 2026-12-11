// ---------------------------------------------------------------------------
// GET /valutazione ??? app dell'agente (una scheda alla volta).
//
// Fuori dal gate password (functions/_middleware.js): l'accesso ?? la sessione
// agente (cookie radar_agent, HttpOnly+Secure, solo l'hash in tabella). Qui non
// si servono dati: l'HTML ?? una shell vuota che li chiede a /agent-api/state,
// cos?? un accesso non valido non espone niente e non c'?? nulla da mettere in
// cache. Nessun token nell'URL: dopo il riscatto l'indirizzo ?? sempre questo.
// ---------------------------------------------------------------------------

import { jsonResponse, htmlResponse } from '../core/crm.mjs';
import { appPage, noticePage } from '../core/crm-page.mjs';
import { agentContext } from '../core/crm-db.mjs';

export async function onRequestGet({ request, env }) {
  const db = env.CRM_DB;
  if (!db) {
    return htmlResponse(noticePage({
      heading: 'Servizio non configurato',
      text: 'Il CRM di valutazione non ?? ancora attivo su questo sito.',
    }), 503);
  }
  const ctx = await agentContext(db, request).catch(() => null);
  if (!ctx) {
    return htmlResponse(noticePage({
      heading: 'Accesso non disponibile',
      text: 'Apri il link che hai ricevuto e tocca ??Inizia valutazione?? per entrare.',
    }), 401);
  }
  if (ctx.reason === 'revoked') {
    return htmlResponse(noticePage({
      heading: 'Accesso revocato',
      text: 'Questo accesso ?? stato revocato. Chiedi a Fabrizio un nuovo link: le valutazioni gi?? inviate restano salvate.',
    }), 403);
  }
  if (ctx.reason === 'expired') {
    return htmlResponse(noticePage({
      heading: 'Link scaduto',
      text: 'Le 24 ore sono terminate. Chiedi a Fabrizio un nuovo link: le valutazioni gi?? inviate restano salvate.',
    }), 403);
  }
  return htmlResponse(appPage({ title: ctx.request?.title || 'Valutazione immobili' }));
}

// Un POST qui non serve a nulla: solo /agent-api/* accetta scritture.
export async function onRequestPost() {
  return jsonResponse({ error: 'Metodo non previsto su questa route.' }, 405, { Allow: 'GET' });
}