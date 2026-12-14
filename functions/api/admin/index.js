// ---------------------------------------------------------------------------
// /api/admin — sezione Admin (D38/D39). Dietro il gate password esistente
// (functions/_middleware.js + api/_middleware.js) PIÙ un gate più stretto
// (decisione PO 13/12): la password è condivisa, quindi da sola non basta per
// le operazioni che toccano dati e impostazioni di tutti. Qui serve
// l'etichetta operatore del cookie firmato nella whitelist admin (default:
// solo 'proprietario') e la password distinta obbligatoria ADMIN_PASSWORD.
// Credenziale fornita come header X-Admin-Auth o cookie radar_admin del login.
// Chi non passa prende 403 JSON con l'operatore nell'header X-Radar-Operatore.
//
//   GET  ?view=cruscotto         → storico run + conteggi (default)
//        ?view=dump-sql          → dump SQL completo (download)
//        ?view=dump-json         → dump JSON completo (download)
//        ?view=settings          → impostazioni globali correnti
//        ?view=sync              → ultimi job di sync prod→dev (sync_jobs)
//        ?view=filters-learned   → regole imparate dai motivi di scarto (D41)
//        ?view=revisione         → coda di revisione degli scarti + funnel (D56)
//        ?view=accesso           → chi sono e cosa posso fare (per il client)
//   POST { op:'snapshot' }       → snapshot D1 con retention
//        { op:'settings', patch } → salva impostazioni (solo chiavi note)
//        { op:'filters-learned', id, azione } → revoca|attiva|quarantena (D41)
//        { op:'revisione', chiave, esito, nota } → esito della revisione (D56)
//
// op:'revisione' registra SOLO l'esito sulla coda e restituisce il segnale di
// cosa fare dopo ({ rientraNelFunnel, segnalaRegola, azioneRegola, azioni }):
// le scritture conseguenti restano esplicite e separate, così l'operatore le
// conferma una per una — cancellare lo scarto è POST /api/marks op:'delete',
// mettere in quarantena la regola è POST qui con op:'filters-learned'.
//
// Il sync prod→dev si avvia dalla macchina locale (scripts/sync-dev.mjs):
// il Worker non può leggere l'altro database. Qui si legge solo lo stato.
// ---------------------------------------------------------------------------

import { jsonResponse, readJson } from '../../../core/crm.mjs';
import { cruscotto, dumpSql, dumpJson, snapshot } from '../../../core/admin-db.mjs';
import { transizione } from '../../../core/filters-learned.mjs';
// D56: coda di revisione degli scarti e funnel persistito. Modulo dbLike,
// senza import Node → sicuro nel Worker.
import {
  ESITI_REVISIONE, STATI_REVISIONE, NOTA_MAX,
  listaRevisione, applicaEsitoRevisione, funnel, funnelPersistito,
} from '../../../core/scarti-revisione.mjs';
// Modulo puro: settings.mjs importa il trasporto CLI wrangler (d1-api),
// che nel Worker esploderebbe a top level (fileURLToPath di import.meta.url).
import { SETTINGS_DEFAULTS } from '../../../core/settings-defaults.mjs';
import { adminAccess, adminDenied, operatoriAdmin } from '../../../core/site-auth.mjs';

// Gate unico per GET e POST: ritorna l'accesso ammesso ({ ok:true, operatore })
// oppure la risposta di rifiuto già pronta (401/403 JSON).
const gate = async (request, env) => {
  const acc = await adminAccess(request, env);
  return acc.ok ? acc : { ok: false, res: adminDenied(acc) };
};

const download = (body, filename, type) => new Response(body, {
  status: 200,
  headers: { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${filename}"` },
});

export async function onRequestGet({ request, env }) {
  const g = await gate(request, env);
  if (!g.ok) return g.res;
  const view = new URL(request.url).searchParams.get('view') || 'cruscotto';
  // Vista di servizio: dice al client chi è e se l'admin è ammesso, così la
  // sezione può nascondersi da sola invece di mostrare bottoni che danno 403.
  // Non tocca D1, quindi risponde anche senza binding (utile per il debug).
  if (view === 'accesso') {
    return jsonResponse({ ok: true, operatore: g.operatore, ammessi: operatoriAdmin(env), secondoFattore: Boolean(env.ADMIN_PASSWORD) });
  }
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);
  const giorno = new Date().toISOString().slice(0, 10);
  try {
    if (view === 'cruscotto') return jsonResponse({ ok: true, operatore: g.operatore, ...(await cruscotto(db)) });
    if (view === 'dump-sql') return download(await dumpSql(db), `radar-d1-${giorno}.sql`, 'application/sql');
    if (view === 'dump-json') return download(JSON.stringify(await dumpJson(db)), `radar-d1-${giorno}.json`, 'application/json');
    if (view === 'settings') {
      const rows = (await db.prepare("SELECT k, v FROM registry WHERE store = 'settings'").bind().all()).results || [];
      const cur = { ...SETTINGS_DEFAULTS };
      for (const r of rows) { try { cur[r.k] = JSON.parse(r.v); } catch { /* valore corrotto: default */ } }
      return jsonResponse({ ok: true, settings: cur, defaults: SETTINGS_DEFAULTS });
    }
    if (view === 'sync') {
      const rows = (await db.prepare('SELECT * FROM sync_jobs ORDER BY started_at DESC LIMIT 5').bind().all()).results || [];
      return jsonResponse({ ok: true, jobs: rows });
    }
    if (view === 'filters-learned') {
      // D41: registro delle regole imparate dai motivi di scarto.
      const rows = (await db.prepare("SELECT k, v, updated_at FROM registry WHERE store = 'filters_learned' ORDER BY k").bind().all()).results || [];
      const regole = [];
      for (const r of rows) { try { regole.push({ ...JSON.parse(r.v), updatedAt: Number(r.updated_at) }); } catch { /* riga corrotta */ } }
      return jsonResponse({ ok: true, regole });
    }
    if (view === 'revisione') {
      // D56: coda di revisione degli scarti + funnel (calcolato ora e
      // persistito a fine run). `stati`/`esiti` sono i vocabolari chiusi: la
      // UI li usa per i bottoni invece di riscriverli lato client.
      const p = new URL(request.url).searchParams;
      const coda = await listaRevisione(db, { stato: p.get('stato') || '', limite: Number(p.get('limite')) || 50 });
      return jsonResponse({ ok: true, operatore: g.operatore, stati: STATI_REVISIONE, esiti: ESITI_REVISIONE, coda, funnel: await funnel(db), funnelPersistito: await funnelPersistito(db) });
    }
    return jsonResponse({ error: `view ignota: ${view}` }, 400);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Operazione non riuscita.') }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const g = await gate(request, env);
  if (!g.ok) return g.res;
  const db = env.CRM_DB;
  if (!db) return jsonResponse({ error: 'DB non configurato: binding CRM_DB mancante.' }, 503);
  let body;
  try {
    body = await readJson(request, 100_000);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Body non valido.') }, 400);
  }
  try {
    if (body.op === 'snapshot') {
      const ret = Number(body.retention);
      const res = await snapshot(db, Number.isFinite(ret) && ret > 0 ? Math.min(ret, 30) : 7);
      return jsonResponse({ ok: true, ...res });
    }
    if (body.op === 'settings') {
      const patch = body.patch || {};
      const stmts = [];
      for (const [k, v] of Object.entries(patch)) {
        if (!(k in SETTINGS_DEFAULTS)) return jsonResponse({ error: `setting ignota: ${k}` }, 400);
        stmts.push(db.prepare(
          `INSERT INTO registry (store, k, v, updated_at) VALUES ('settings', ?, ?, ?)
           ON CONFLICT(store, k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`
        ).bind(k, JSON.stringify(v), Date.now()));
      }
      if (stmts.length) await db.batch(stmts);
      return jsonResponse({ ok: true });
    }
    if (body.op === 'filters-learned') {
      // D41: revoca / attiva / quarantena di una regola imparata. La regola
      // deve esistere; l'attivazione manuale dalla quarantena è una scelta
      // consapevole del PO (la non-regressione automatica resta del ciclo).
      const id = String(body.id || '');
      const azione = String(body.azione || '');
      if (!id) return jsonResponse({ error: 'id mancante' }, 400);
      const row = (await db.prepare("SELECT v FROM registry WHERE store = 'filters_learned' AND k = ?").bind(id).all()).results?.[0];
      if (!row) return jsonResponse({ error: `regola non trovata: ${id}` }, 404);
      let rule;
      try { rule = JSON.parse(row.v); } catch { return jsonResponse({ error: 'regola corrotta a registro' }, 500); }
      const next = transizione(rule, azione);
      await db.prepare(
        `INSERT INTO registry (store, k, v, updated_at) VALUES ('filters_learned', ?, ?, ?)
         ON CONFLICT(store, k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`
      ).bind(id, JSON.stringify(next), Date.now()).run();
      return jsonResponse({ ok: true, regola: next });
    }
    if (body.op === 'revisione') {
      // D56: esito della revisione di uno scarto campionato. `chi` arriva dal
      // cookie firmato (gate), MAI dal body: come in marks.js/pipeline.js dopo
      // la D53 un client non può attribuire l'azione a un altro operatore.
      const chiave = String(body.chiave || '');
      if (!chiave) return jsonResponse({ error: 'chiave mancante' }, 400);
      if (!ESITI_REVISIONE.includes(String(body.esito || ''))) {
        return jsonResponse({ error: `esito non ammesso: ${body.esito || '(vuoto)'} — attesi: ${ESITI_REVISIONE.join(', ')}` }, 400);
      }
      let res;
      try {
        res = await applicaEsitoRevisione(db, chiave, {
          esito: body.esito, nota: String(body.nota || '').slice(0, NOTA_MAX), chi: g.operatore,
        });
      } catch (err) {
        if (err?.code === 'chiave_non_trovata') return jsonResponse({ error: String(err.message) }, 404);
        throw err;
      }
      // Il segnale di cosa fare dopo viene restituito ma NON eseguito qui: il
      // rientro nel funnel (cancellazione del mark 'scarto') e la quarantena
      // della regola restano chiamate esplicite dell'operatore.
      return jsonResponse({
        ok: true, chiave: res.chiave, esito: res.esito, stato: res.stato, chi: g.operatore,
        rientraNelFunnel: res.rientraNelFunnel, segnalaRegola: res.segnalaRegola,
        azioneRegola: res.azioneRegola, confermaRegola: res.confermaRegola, azioni: res.azioni,
      });
    }
    return jsonResponse({ error: 'op non valida: snapshot | settings | filters-learned | revisione.' }, 400);
  } catch (err) {
    return jsonResponse({ error: String(err.message || 'Operazione non riuscita.') }, 400);
  }
}