// ---------------------------------------------------------------------------
// POST /agent-api/answer — salvataggio di un esito, di una nota e delle
// categorie di scarto.
//
// Ogni chiamata ripete i controlli lato server dentro saveAnswer():
// sessione valida → richiesta non revocata/scaduta/conclusa → immobile
// appartenente alla richiesta → revisione non superata (last-write-wins).
// Restituisce la riga effettivamente salvata, così il client allinea il
// proprio stato senza indovinare.
// ---------------------------------------------------------------------------

import { jsonResponse, readJson } from '../../core/crm.mjs';
import { saveAnswer } from '../../core/crm-db.mjs';
import { loadPublishedData } from '../../core/published-data.mjs';

export async function onRequestPost({ request, env }) {
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'CRM non configurato.' }, 503);

  let body;
  try {
    body = await readJson(request, 20_000);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Body non valido.') }, 400);
  }

  const res = await saveAnswer(db, request, {
    loadPublished: () => loadPublishedData(env),
    itemId: body.itemId,
    esito: body.esito,
    note: body.note === undefined ? null : body.note,
        tags: body.tags,
    rev: Number(body.rev) || Date.now(),
  });
  if (!res.ok) return jsonResponse({ error: 'Salvataggio rifiutato.', reason: res.reason }, res.status);
  return jsonResponse(res);
}

export async function onRequest() {
  return jsonResponse({ error: 'Metodo non previsto.' }, 405, { Allow: 'POST' });
}
