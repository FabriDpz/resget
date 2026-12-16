// ---------------------------------------------------------------------------
// /api/pipeline — pipeline operativa post-selezione su D1 (D39).
// Dietro il gate password esistente (functions/_middleware.js + api/_middleware).
//   GET  → tutte le righe { pipeline: { 'portale:id': entry }, fasi: [...], operatori: [...] }
//   POST → { op:'save', keys:[...], v:{fase,data,note,ora,offerta,url,titolo} }
//          { op:'esito', keys:[...], esito }   aggiorna l'esito dell'offerta
//          { op:'delete', keys:[...] }         rimuove la pipeline
//   Un passaggio di fase non ammesso dalla macchina a stati (D55) → 409 con
//   { error, code:'TRANSIZIONE_NON_VALIDA', da, a, ammesse }; la validazione
//   generica (chiave/fase/data) resta 400.
// Un'operazione per richiesta, come /api/marks. Ogni passaggio è firmato con
// `chi` = operatore del cookie (migration 0011); il `chi` del body si ignora.
// ---------------------------------------------------------------------------

import { jsonResponse, readJson } from '../../core/crm.mjs';
import { ERR_TRANSIZIONE, FASI, NOTA_MAX, listPipeline, saveFase, saveOffertaEsito, deletePipeline } from '../../core/pipeline-db.mjs';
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
      // D55: `allowAnyPhase` è la via di fuga delle scritture di servizio
      // (sync agente) e NON è attivabile dall'esterno: se il client la manda la
      // si ignora, così un body manipolato non può scavalcare la macchina a
      // stati. Vale per gli altri flag di servizio allo stesso modo.
      const { allowAnyPhase: _ignored, ...vClient } = { ...(body.v || {}) };
      const keys = await saveFase(db, body.keys, { ...vClient, chi });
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
    // D55: transizione rifiutata → 409 con i dati che servono al client per
    // spiegare il rifiuto e proporre le fasi raggiungibili (niente parsing del
    // messaggio: il `code` è stabile).
    if (err && err.code === ERR_TRANSIZIONE) {
      return jsonResponse({
        error: String(err.message || 'Transizione non ammessa.'),
        code: ERR_TRANSIZIONE,
        da: err.da || null,
        a: err.a || '',
        ammesse: err.ammesse || FASI,
      }, 409);
    }
    return jsonResponse({ error: String(err.message || 'Operazione non riuscita.') }, 400);
  }
}