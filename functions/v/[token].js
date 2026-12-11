// ---------------------------------------------------------------------------
// GET /v/<token> — pagina introduttiva dell'invito.
//
// Una GET non consuma il token: WhatsApp (e ogni anteprima social) può
// visitare questo URL senza bruciare l'invito. Il consumo avviene SOLO con il
// POST /agent-api/redeem che l'agente innesca toccando «Inizia valutazione».
// Qui si legge solo la riga dell'invito (hash del token) per mostrare il
// numero di immobili e la scadenza: nessun dato dell'immobile, nessun token
// riflesso nella pagina, nessun accesso alla richiesta.
// ---------------------------------------------------------------------------

import { isTokenShape, sha256Hex, itDateTime, htmlResponse } from '../../core/crm.mjs';
import { introPage, noticePage } from '../../core/crm-page.mjs';

export async function onRequestGet({ params, env }) {
  const token = String(params.token || '');
  const db = env.CRM_DB;

  if (!db) {
    return htmlResponse(noticePage({
      heading: 'Servizio non configurato',
      text: 'Il CRM di valutazione non è ancora attivo su questo sito.',
    }), 503);
  }
  if (!isTokenShape(token)) {
    return htmlResponse(noticePage({
      heading: 'Link non valido',
      text: 'Questo indirizzo non corrisponde a nessuna valutazione.',
    }), 404);
  }

  const invite = await db.prepare('SELECT * FROM invites WHERE token_hash = ?').bind(await sha256Hex(token)).first();
  if (!invite) {
    return htmlResponse(noticePage({
      heading: 'Link non valido',
      text: 'Questo indirizzo non corrisponde a nessuna valutazione.',
    }), 404);
  }
  if (invite.revoked_at) {
    return htmlResponse(noticePage({
      heading: 'Accesso revocato',
      text: 'Questo link è stato revocato da Fabrizio.',
      detail: 'Chiedine uno nuovo: le valutazioni già inviate restano salvate.',
    }), 410);
  }
  if (Number(invite.expires_at) <= Date.now()) {
    return htmlResponse(noticePage({
      heading: 'Link scaduto',
      text: `Questo invito è scaduto il ${itDateTime(invite.expires_at)}.`,
      detail: 'Chiedi a Fabrizio un nuovo invito: le valutazioni già inviate restano salvate.',
    }), 410);
  }
  if (invite.redeemed_at) {
    return htmlResponse(noticePage({
      heading: 'Link già attivato',
      text: 'Questo invito è già stato attivato su un altro dispositivo.',
      detail: 'Se sei tu, riapri il link sul browser dove hai iniziato la valutazione. Altrimenti chiedi a Fabrizio un nuovo invito: le risposte già salvate restano.',
    }), 409);
  }

  const row = await db.prepare('SELECT item_count, title FROM requests WHERE id = ?').bind(invite.request_id).first();
  return htmlResponse(introPage({
    count: row?.item_count || 0,
      title: row?.title || '',
    expiresAt: Number(invite.expires_at),
  }));
}

// Solo lettura: un POST su questa route non deve esistere.
export async function onRequest() {
  return htmlResponse(noticePage({
    heading: 'Metodo non previsto',
    text: 'Apri questo indirizzo dal link che hai ricevuto.',
  }), 405);
}