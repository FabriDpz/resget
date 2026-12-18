// ---------------------------------------------------------------------------
// CRM di valutazione annunci — accesso a D1 (binding CRM_DB) e regole comuni.
//
// Ruoli distinti, mai intercambiabili:
//   ADMIN  → crea/elenca/revoca/riemette richieste. Gira SEMPRE dietro il gate
//            password esistente (functions/_middleware.js), mai toccato qui.
//   SUPPORTER → legge e scrive solo gli immobili della propria richiesta, con
//            una sessione dedicata (cookie radar_agent, solo hash in tabella).
//            È la persona (o l'AI) che valuta e approva — da non confondere con
//            l'agenzia immobiliare che gestisce l'annuncio: quella la contatta
//            l'utente, passando la fase a «contattato».
//
// Ogni scrittura del supporter ripete i controlli lato server: appartenenza
// dell'immobile alla richiesta, scadenza, revoca, stato. Nessuna fiducia nel
// client. Le risposte sono last-write-wins con `rev` (un retry vecchio non
// sovrascrive una nota più recente, un retry identico è innocuo).
// ---------------------------------------------------------------------------

import { INVITE_TTL_MS, newToken, sha256Hex, readCookie, sameHash, AGENT_COOKIE,
  canAgentWrite, tally, snapshotItems } from './crm.mjs';
import { normalizzaCategorie } from './motivi-scarto.mjs';
import { saveMark, deleteMark, normalizeMark } from './marks-db.mjs';
import { publishedReference } from './scarti-memoria.mjs';
import { saveFase, FASI_AGENTE, normalizeFase } from './pipeline-db.mjs';

const SESSION_TTL_MS = INVITE_TTL_MS; // la sessione agente vive quanto l'invito
const now = () => Date.now();
const row = (r) => r?.results?.[0] || null;

// Adattatore minimo: la stessa logica gira su D1 in produzione e su
// node:sqlite nei test, senza due implementazioni da tenere allineate.
export function dbLike(sqlite) {
  const prep = (sql) => {
    const wrap = (args) => ({
      all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      first: async () => sqlite.prepare(sql).get(...args) ?? null,
      run: async () => { const r = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    });
    return { bind: (...args) => wrap(args) };
  };
  return { prepare: prep, batch: async (stmts) => { const out = []; for (const st of stmts) out.push(await st.run()); return out; } };
}

// ---------------------------------------------------------------- D1 helpers
const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
const one = async (db, sql, ...args) => row(await db.prepare(sql).bind(...args).all());
const run = async (db, sql, ...args) => db.prepare(sql).bind(...args).run();

// ------------------------------------------------------------------- admin
// Crea la richiesta e il suo invito. Idempotente su clientRequestId: un doppio
// tap sul pulsante ritrova la richiesta già creata invece di duplicarla.
// Restituisce { request, items, token, url, expiresAt, reused }.
export async function createRequest(db, { items, title = '', recipient = '', clientRequestId, origin, nowMs = now() }) {
  const frozen = snapshotItems(items);
  if (!frozen.length) throw new Error('nessun immobile valido nella selezione');
  if (!clientRequestId) throw new Error('clientRequestId mancante');

  const existing = await one(db, 'SELECT * FROM requests WHERE client_request_id = ?', clientRequestId);
  if (existing) {
      // Il token in chiaro non è recuperabile (in tabella c'è solo l'impronta):
      // `invitePending` dice all'admin che il link già consegnato è ancora valido,
      // quindi non serve rigenerarlo. Nessun effetto collaterale: la richiesta
      // resta una sola.
    const invite = await latestUsableInvite(db, existing.id);
    return {
      request: existing,
      items: await listItems(db, existing.id),
        token: null,
        url: null,
        expiresAt: Number(invite?.expires_at ?? existing.expires_at),
      reused: true,
        invitePending: Boolean(invite),
    };
  }

  const reqId = newToken(18);
  const expiresAt = nowMs + INVITE_TTL_MS;
  await db.batch([
    db.prepare(
      'INSERT INTO requests (id, title, recipient, created_at, expires_at, client_request_id, item_count) VALUES (?,?,?,?,?,?,?)',
    ).bind(reqId, String(title).slice(0, 200), String(recipient).slice(0, 120), nowMs, expiresAt, clientRequestId, frozen.length),
    ...frozen.map((it, i) => db.prepare(
      'INSERT INTO request_items (id, request_id, pos, ad_id, portal, title, zone, price, sqm, rooms, url, sources_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    ).bind(`${reqId}-${i}`, reqId, i, it.adId, it.portal, it.title, it.zone, it.price, it.sqm, it.rooms, it.url, JSON.stringify(it.sources))),
  ]);

  const token = await issueInvite(db, reqId, nowMs);
  return {
    request: await one(db, 'SELECT * FROM requests WHERE id = ?', reqId),
    items: await listItems(db, reqId),
    token,
    url: `${origin}/v/${token}`,
    expiresAt,
    reused: false,
  };
}

// Invito nuovo (in chiaro restituito una sola volta) + scadenza del lotto.
export async function issueInvite(db, requestId, nowMs = now()) {
  const token = newToken();
  const expiresAt = nowMs + INVITE_TTL_MS;
  await db.batch([
    db.prepare('INSERT INTO invites (token_hash, request_id, created_at, expires_at) VALUES (?,?,?,?)')
      .bind(await sha256Hex(token), requestId, nowMs, expiresAt),
    db.prepare('UPDATE requests SET expires_at = ?, closed_at = NULL, revoked_at = NULL WHERE id = ?')
      .bind(expiresAt, requestId),
  ]);
  return token;
}

// Ultimo invito ancora utilizzabile (non riscattato, non revocato, non scaduto).
async function latestUsableInvite(db, requestId, nowMs = now()) {
  return one(db, `SELECT * FROM invites WHERE request_id = ? AND redeemed_at IS NULL
    AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1`, requestId, nowMs);
}

// Riemissione: invalida invito e sessione precedenti, CONSERVA le risposte.
export async function reissue(db, requestId, nowMs = now()) {
  const req = await one(db, 'SELECT * FROM requests WHERE id = ?', requestId);
  if (!req) return null;
  await db.batch([
    db.prepare('UPDATE invites SET revoked_at = ? WHERE request_id = ? AND revoked_at IS NULL').bind(nowMs, requestId),
    db.prepare('UPDATE agent_sessions SET revoked_at = ? WHERE request_id = ? AND revoked_at IS NULL').bind(nowMs, requestId),
  ]);
  const token = await issueInvite(db, requestId, nowMs);
  return { token, expiresAt: nowMs + INVITE_TTL_MS };
}

// Revoca: chiude invito e sessione. Le risposte restano leggibili all'admin.
export async function revoke(db, requestId, nowMs = now()) {
  const req = await one(db, 'SELECT * FROM requests WHERE id = ?', requestId);
  if (!req) return null;
  await db.batch([
    db.prepare('UPDATE invites SET revoked_at = ? WHERE request_id = ? AND revoked_at IS NULL').bind(nowMs, requestId),
    db.prepare('UPDATE agent_sessions SET revoked_at = ? WHERE request_id = ? AND revoked_at IS NULL').bind(nowMs, requestId),
    db.prepare('UPDATE requests SET revoked_at = ? WHERE id = ?').bind(nowMs, requestId),
  ]);
  return { ok: true };
}

export const listItems = (db, requestId) =>
  all(db, 'SELECT * FROM request_items WHERE request_id = ? ORDER BY pos', requestId);

const listAnswers = (db, requestId) =>
  all(db, 'SELECT * FROM answers WHERE request_id = ?', requestId);

// Elenco per la vista Valutazioni: stato, progresso e destinatario.
export async function listRequests(db, nowMs = now()) {
  const rows = await all(db, 'SELECT * FROM requests ORDER BY created_at DESC LIMIT 100');
  const out = [];
  for (const r of rows) {
    const items = await listItems(db, r.id);
    const answers = await listAnswers(db, r.id);
    const t = tally(items, answers);
    const session = await one(db, `SELECT * FROM agent_sessions WHERE request_id = ?
      AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1`, r.id, nowMs);
    out.push({
      id: r.id,
      title: r.title,
      recipient: r.recipient,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      closedAt: r.closed_at,
      revokedAt: r.revoked_at,
      itemCount: items.length,
      total: t,
      redeemedAt: session?.created_at || null,
      sessionActive: Boolean(session),
    });
  }
  return out;
}

// Dettaglio con gli esiti: accettati, scartati, mancanti + note.
export async function getRequest(db, requestId, nowMs = now()) {
  const req = await one(db, 'SELECT * FROM requests WHERE id = ?', requestId);
  if (!req) return null;
  const items = await listItems(db, requestId);
  const answers = await listAnswers(db, requestId);
  const byItem = new Map(answers.map((a) => [a.request_item_id, a]));
  const session = await one(db, `SELECT * FROM agent_sessions WHERE request_id = ?
    AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1`, requestId, nowMs);
  return {
    request: req,
    items: items.map((it) => {
      const a = byItem.get(it.id);
      return {
        id: it.id,
        pos: it.pos,
        adId: it.ad_id,
        portal: it.portal,
        title: it.title,
        zone: it.zone,
        price: it.price,
        sqm: it.sqm,
        rooms: it.rooms,
        url: it.url,
        sources: safeParse(it.sources_json, []),
        esito: a?.esito || null,
        note: a?.note || '',
                tags: parseTags(a?.note_tags),
        rev: a?.rev || 0,
        updatedAt: a?.updated_at || null,
      };
    }),
    tally: tally(items, answers),
    redeemedAt: session?.created_at || null,
    sessionActive: Boolean(session),
  };
}

function safeParse(s, fallback) {
  try { const v = JSON.parse(s); return v ?? fallback; } catch { return fallback; }
}

// Categorie di scarto salvate in `note_tags`: array JSON di id. Mai throw:
// un valore corrotto o un id sconosciuto sparisce (normalizzaCategorie filtra
// contro il catalogo), così una riga sporca non rompe la pagina dell'agente.
export function parseTags(raw) {
  if (Array.isArray(raw)) return normalizzaCategorie(raw);
  if (typeof raw !== 'string') return [];
  let list;
  try { list = JSON.parse(raw); } catch { list = raw; }
  return normalizzaCategorie(list);
}

// ------------------------------------------------------------------- agente
// Riscatto ATOMICO: un solo UPDATE condizionato, quindi due browser in gara
// producono un solo vincitore (changes === 1). L'anteprima WhatsApp fa una GET
// e non arriva qui: il token si consuma solo con questo POST esplicito.
export async function redeemToken(db, token, nowMs = now()) {
  if (!token) return { ok: false, reason: 'missing' };
  const hash = await sha256Hex(token);
  const invite = await one(db, 'SELECT * FROM invites WHERE token_hash = ?', hash);
  if (!invite) return { ok: false, reason: 'unknown' };
  if (invite.revoked_at) return { ok: false, reason: 'revoked' };
  if (Number(invite.expires_at) <= nowMs) return { ok: false, reason: 'expired' };
  if (invite.redeemed_at) return { ok: false, reason: 'used' };

  const res = await run(db, `UPDATE invites SET redeemed_at = ? WHERE token_hash = ?
    AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at > ?`, nowMs, hash, nowMs);
  if (Number(res?.meta?.changes ?? res?.changes ?? 0) !== 1) return { ok: false, reason: 'used' };

  const req = await one(db, 'SELECT * FROM requests WHERE id = ?', invite.request_id);
  if (!canAgentWrite(req, nowMs)) return { ok: false, reason: 'closed' };

  const session = newToken(32);
  await run(db, 'INSERT INTO agent_sessions (session_hash, request_id, invite_hash, created_at, expires_at) VALUES (?,?,?,?,?)',
    await sha256Hex(session), invite.request_id, hash, nowMs, Number(invite.expires_at));
  return { ok: true, session, requestId: invite.request_id, expiresAt: Number(invite.expires_at) };
}

// Sessione agente → richiesta. Un solo punto di verifica: hash del cookie,
// sessione viva, richiesta scrivibile. Ritorna null se la credenziale manca o
// non esiste; `reason` segnala solo gli accessi non più validi in assoluto.
// La richiesta CONCLUSA resta leggibile (l'agente deve vedere il riepilogo):
// si distingue per `writable === false`, non per un errore.
export async function agentContext(db, request, nowMs = now()) {
  const token = readCookie(request, AGENT_COOKIE);
  if (!token) return null;
  const hash = await sha256Hex(token);
  const s = await one(db, 'SELECT * FROM agent_sessions WHERE session_hash = ?', hash);
  if (!s) return null;
  if (s.revoked_at) return { reason: 'revoked' };
  if (Number(s.expires_at) <= nowMs) return { reason: 'expired' };
  const req = await one(db, 'SELECT * FROM requests WHERE id = ?', s.request_id);
  if (!req) return { reason: 'unknown' };
  if (req.revoked_at) return { reason: 'revoked' };
  const writable = canAgentWrite(req, nowMs);
  if (!writable && !req.closed_at) return { reason: 'expired' };
  return { request: req, session: s, writable, reason: '' };
}

// Stato completo per la pagina dell'agente. NESSUN dato fuori dalla richiesta.
export async function agentState(db, request, nowMs = now()) {
  const ctx = await agentContext(db, request, nowMs);
  if (!ctx) return null;
  if (ctx.reason) return { reason: ctx.reason };
  const items = await listItems(db, ctx.request.id);
  const answers = await listAnswers(db, ctx.request.id);
  const byItem = new Map(answers.map((a) => [a.request_item_id, a]));
  return {
    requestId: ctx.request.id,
    title: ctx.request.title,
    recipient: ctx.request.recipient,
    expiresAt: ctx.request.expires_at,
    closedAt: ctx.request.closed_at,
    writable: ctx.writable,
      reason: '', // richiesta leggibile: `writable` dice se si può ancora scrivere
    tally: tally(items, answers),
    items: items.map((it) => {
      const a = byItem.get(it.id);
      return {
        id: it.id,
        pos: it.pos,
        title: it.title,
        zone: it.zone,
        price: it.price,
        sqm: it.sqm,
        rooms: it.rooms,
        url: it.url,
        sources: safeParse(it.sources_json, []),
        esito: a?.esito || null,
        note: a?.note || '',
                tags: parseTags(a?.note_tags),
        rev: a?.rev || 0,
      };
    }),
  };
}

// Scrittura di un esito/nota/categorie. Controlli ripetuti a ogni chiamata:
// sessione → richiesta scrivibile → immobile appartenente alla richiesta.
// `esito`: omesso conserva, null annulla esplicitamente la scelta.
// `tags`: undefined/null = conserva le categorie salvate, altrimenti sostituisce
// (array vuoto = svuota). Gli id ignoti sono scartati da normalizzaCategorie.
export async function saveAnswer(db, request, { itemId, esito, note = null, tags, rev = 0, loadPublished = null }, nowMs = now()) {
  const ctx = await agentContext(db, request, nowMs);
  if (!ctx) return { ok: false, status: 401, reason: 'unauthorized' };
  if (ctx.reason) return { ok: false, status: 403, reason: ctx.reason };
  if (!ctx.writable) return { ok: false, status: 403, reason: 'closed' };

  const item = await one(db, 'SELECT * FROM request_items WHERE id = ? AND request_id = ?', String(itemId || ''), ctx.request.id);
  if (!item) return { ok: false, status: 404, reason: 'item' };

  const clean = esito === null || esito === undefined ? null : String(esito);
  if (clean !== null && clean !== 'accetta' && clean !== 'scarta') {
    return { ok: false, status: 400, reason: 'esito' };
  }
  const noteText = note === null || note === undefined ? null : String(note).slice(0, 2000);

  const incoming = Number(rev);
  if (!Number.isSafeInteger(incoming) || incoming < 0) return { ok: false, status: 400, reason: 'rev' };
  const keepTags = tags === undefined || tags === null;
  const nextTags = JSON.stringify(keepTags ? [] : normalizzaCategorie(tags));
  // Il confronto della revisione e le proiezioni marks/pipeline sono nella
  // STESSA transazione D1. I campi omessi si conservano nel database, anche se
  // un altro salvataggio li modifica mentre questa richiesta resta in attesa.
  const write = db.prepare(
    `INSERT INTO answers (request_item_id, request_id, esito, note, note_tags, rev, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(request_item_id) DO UPDATE SET
       esito = CASE WHEN ? THEN answers.esito ELSE excluded.esito END,
       note = CASE WHEN ? THEN answers.note ELSE excluded.note END,
       note_tags = CASE WHEN ? THEN answers.note_tags ELSE excluded.note_tags END,
       rev = excluded.rev, updated_at = excluded.updated_at
     WHERE excluded.rev >= answers.rev`
  ).bind(item.id, ctx.request.id, clean, noteText ?? '', nextTags, incoming, nowMs,
    esito === undefined ? 1 : 0, noteText === null ? 1 : 0, keepTags ? 1 : 0);
  const identita = await publishedReference(agentScartoKeys(item), item.url, loadPublished);
  await db.batch([write, ...agentAnswerSyncStatements(db, item, ctx.request, incoming, nowMs, identita)]);
  const actual = await one(db, 'SELECT * FROM answers WHERE request_item_id = ?', item.id);
  return {
    ok: true,
    ...(Number(actual.rev) > incoming ? { reason: 'stale' } : {}),
    item: { id: item.id, esito: actual.esito, note: actual.note, tags: parseTags(actual.note_tags), rev: Number(actual.rev) },
    tally: tally(await listItems(db, ctx.request.id), await listAnswers(db, ctx.request.id)),
  };
}

// Proiezioni condizionate all'esito effettivo della revisione appena scritta.
// Una revisione superata non modifica neppure marks o pipeline. Gli helper
// pubblici di backfill restano disponibili, con la stessa normalizzazione.
function agentAnswerSyncStatements(db, item, request, rev, nowMs, identita) {
  const keys = agentScartoKeys(item);
  if (!keys.length) return [];
  const k = keys[0];
  const chi = String(request?.recipient || '').trim() || 'supporter';
  const active = 'SELECT 1 FROM answers WHERE request_item_id = ? AND rev = ?';
  const stmts = [];
  for (const [kind, esito, fallback] of [
    ['scarto', 'scarta', `Scartato dal supporter ${chi} (valutazione senza nota)`],
    ['accettato', 'accetta', `Selezionato dal supporter ${chi}`],
  ]) {
    const m = normalizeMark(kind, k, { ...agentScartoEntry(item, {}, request, nowMs), prezzo: item.price, identita: kind === 'scarto' ? identita : null }, nowMs);
    stmts.push(db.prepare(
      `INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, origine, prezzo, chi, updated_at, identita)
       SELECT ?, ?, substr(CASE WHEN trim(a.note) != '' THEN trim(a.note) ELSE ? END, 1, ?),
         CASE WHEN ? = 'scarto' AND a.note_tags = '[]' THEN '["altro"]' ELSE a.note_tags END,
         ?, ?, ?, 'agente', ?, ?, ?, ?
       FROM answers a WHERE a.request_item_id = ? AND a.rev = ? AND a.esito = ?
       ON CONFLICT(kind, k) DO UPDATE SET motivo = excluded.motivo, categorie = excluded.categorie,
         data = excluded.data, url = excluded.url, titolo = excluded.titolo,
         prezzo = excluded.prezzo, chi = excluded.chi, updated_at = excluded.updated_at,
         identita = COALESCE(marks.identita, excluded.identita)
       WHERE marks.origine = 'agente'`
    ).bind(kind, k, fallback, 2000, kind, m.data, m.url, m.titolo, m.prezzo, m.chi, nowMs, m.identita, item.id, rev, esito));
    stmts.push(db.prepare(
      `DELETE FROM marks WHERE kind = ? AND k = ? AND origine = 'agente'
       AND EXISTS (${active} AND esito IS NOT ?)`
    ).bind(kind, k, item.id, rev, esito));
  }
  const p = normalizeFase(k, { fase: 'selezionato', origine: 'agente', url: item.url, titolo: item.title }, nowMs);
  const prefix = `Selezionato dal supporter ${chi}`;
  const suffix = ". Contattare l'agenzia che gestisce l'annuncio per fissare la visita.";
  // json_object conserva le note nello storico senza interpolare testo in SQL.
  stmts.push(db.prepare(
    `INSERT INTO pipeline (k, fase, data, note, storico, url, titolo, updated_at, origine, chi)
     SELECT ?, 'selezionato', ?, note,
       json_array(json_object('fase', 'selezionato', 'data', ?, 'note', note)), ?, ?, ?, 'agente', ?
     FROM (SELECT substr(? || CASE WHEN trim(note) != '' THEN ' — ' || trim(note) ELSE '' END || ?, 1, 2000) AS note
       FROM answers WHERE request_item_id = ? AND rev = ? AND esito = 'accetta') WHERE 1
     ON CONFLICT(k) DO NOTHING`
  ).bind(k, p.data, p.data, p.url, p.titolo, nowMs, p.chi, prefix, suffix, item.id, rev));
  const fph = FASI_AGENTE.map(() => '?').join(',');
  stmts.push(db.prepare(
    `DELETE FROM pipeline WHERE k = ? AND origine = 'agente' AND fase IN (${fph})
     AND EXISTS (${active} AND esito IS NOT 'accetta')`
  ).bind(k, ...FASI_AGENTE, item.id, rev));
  return stmts;
}

// ---------------------------------------------------------------------------
// D37 — Ponte valutazione → scarti. Un esito 'scarta' dell'agente diventa uno
// scarto a tutti gli effetti (origine 'agente', la nota come motivo), così
// l'annuncio sparisce dalle liste operative e compare in Scarti col badge.
// La chiave è portale:id dell'item (le sources congelate non riportano l'id
// delle altre fonti). Il sito espande le fonti al caricamento del registro.
// Se l'agente cambia idea (accetta / nessun esito) lo scarto-agente si rimuove;
// gli scarti MANUALI non si toccano mai. Stessa logica nel backfill one-shot
// (scripts/import-agent-scarti.mjs).
// ---------------------------------------------------------------------------
export function agentScartoKeys(item) {
  return item?.portal && item?.ad_id ? [`${item.portal}:${item.ad_id}`] : [];
}

export function agentScartoEntry(item, answer, request, nowMs = now()) {
  const nota = String(answer?.note || '').trim();
  const chi = String(request?.recipient || '').trim() || 'supporter';
  const cats = normalizzaCategorie(parseTags(answer?.note_tags));
  return {
    motivo: nota || `Scartato dal supporter ${chi} (valutazione senza nota)`,
    categorie: cats.length ? cats : ['altro'],
    data: new Date(Number(answer?.updated_at) || nowMs).toISOString().slice(0, 10),
    url: item.url || '',
    titolo: item.title || '',
    origine: 'agente',
  };
}

export async function syncAgentScarto(db, item, answer, request, nowMs = now()) {
  const keys = agentScartoKeys(item);
  if (!keys.length) return;
  if (answer?.esito === 'scarta') {
    const entry = agentScartoEntry(item, answer, request, nowMs);
    // D38: prezzo congelato dell'item, per la riapertura al ribasso ≥ soglia.
    if (Number.isFinite(Number(item.price)) && Number(item.price) > 0) entry.prezzo = Number(item.price);
    await saveMark(db, 'scarto', keys, entry, nowMs);
  } else {
    // Solo le righe 'agente': un eventuale scarto manuale resta.
    await deleteMark(db, 'scarto', keys, '', 'agente');
  }
}

// ---------------------------------------------------------------------------
// D38 — Ponte simmetrico per l'esito 'accetta': marks kind 'accettato' con
// origine 'agente'. NON nasconde l'annuncio (come i preferiti): evidenzia nel
// sito gli annunci selezionati dal supporter. Cambio esito → rimozione della
// sola riga agente. Il prezzo congelato dell'item viaggia nell'entry.
// ---------------------------------------------------------------------------
export async function syncAgentAccettato(db, item, answer, request, nowMs = now()) {
  const keys = agentScartoKeys(item);
  if (!keys.length) return;
  if (answer?.esito === 'accetta') {
    const chi = String(request?.recipient || '').trim() || 'supporter';
    const nota = String(answer?.note || '').trim();
    const entry = {
      motivo: nota || `Selezionato dal supporter ${chi}`,
      categorie: normalizzaCategorie(parseTags(answer?.note_tags)),
      data: new Date(Number(answer?.updated_at) || nowMs).toISOString().slice(0, 10),
      url: item.url || '',
      titolo: item.title || '',
      origine: 'agente',
    };
    if (Number.isFinite(Number(item.price)) && Number(item.price) > 0) entry.prezzo = Number(item.price);
    await saveMark(db, 'accettato', keys, entry, nowMs);
    // D41: l'accetta è l'ok del supporter → l'annuncio entra in pipeline come
    // 'selezionato' (da contattare), NON come 'contattato': il contatto con
    // l'agenzia che gestisce l'annuncio lo registra l'utente. Solo se non
    // esiste già una riga: una trattativa in corso non si tocca.
    await syncAgentPipeline(db, item, answer, request, nowMs);
  } else {
    await deleteMark(db, 'accettato', keys, '', 'agente');
    await removeAgentPipeline(db, keys);
  }
}

// D41 — Apre la pipeline 'selezionato' per l'item accettato, origine 'agente'.
// «Selezionato» ≠ «contattato»: il supporter ha approvato, l'agenzia che
// gestisce l'annuncio non è ancora stata chiamata. Idempotente: se una riga
// esiste già (manuale o agente) non fa nulla.
export async function syncAgentPipeline(db, item, answer, request, nowMs = now()) {
  const keys = agentScartoKeys(item);
  if (!keys.length) return;
  const chi = String(request?.recipient || '').trim() || 'supporter';
  const nota = String(answer?.note || '').trim();
  for (const k of keys) {
    const prev = row(await db.prepare('SELECT k FROM pipeline WHERE k = ?').bind(k).all());
    if (prev) continue;
    await saveFase(db, [k], {
      fase: 'selezionato',
      data: new Date(nowMs).toISOString().slice(0, 10),
      note: `Selezionato dal supporter ${chi}${nota ? ` — ${nota}` : ''}. Contattare l'agenzia che gestisce l'annuncio per fissare la visita.`,
      url: item.url || '', titolo: item.title || '', origine: 'agente',
      // D55: scrittura di SERVIZIO, non un clic umano: la macchina a stati è
      // pensata per i passaggi del sito e qui non si applica. In pratica la
      // riga non esiste mai (vedi il `continue` sopra) quindi sarebbe comunque
      // un ingresso lecito, ma allowAnyPhase rende l'intenzione esplicita e
      // tiene la sync al riparo da futuri inasprimenti di transizioneValida.
      allowAnyPhase: true,
    }, nowMs);
  }
}

// D41 — Cambio esito dell'agente: rimuove SOLO le righe pipeline ancora in
// una fase dell'agente ('selezionato' o 'contattato') E di origine 'agente'.
// Una trattativa lavorata dall'utente (fase avanzata, appuntamento, offerta o
// salvataggio manuale) resta, sempre.
// D55 — interazione con la macchina a stati: la rimozione CANCELLA la riga, non
// la sposta, quindi non è una transizione e non passa da TRANSIZIONI. L'effetto
// voluto è che un successivo accetta dell'agente rientri come riga nuova
// ('selezionato' = ingresso sempre ammesso): senza la cancellazione il
// rientro sarebbe stato un passaggio 'contattato' → 'selezionato', lecito ma
// con uno storico spurio.
export async function removeAgentPipeline(db, keys) {
  if (!keys.length) return;
  const ph = keys.map(() => '?').join(',');
  const fph = FASI_AGENTE.map(() => '?').join(',');
  await db.prepare(`DELETE FROM pipeline WHERE k IN (${ph}) AND origine = 'agente' AND fase IN (${fph})`)
    .bind(...keys, ...FASI_AGENTE).run();
}

// Conclusione: blocca le modifiche. Solo con ogni immobile valutato.
export async function closeRequest(db, request, nowMs = now()) {
  const ctx = await agentContext(db, request, nowMs);
  if (!ctx) return { ok: false, status: 401, reason: 'unauthorized' };
  if (ctx.reason) return { ok: false, status: 403, reason: ctx.reason };
  if (!ctx.writable) return { ok: false, status: 403, reason: 'closed' };
  const items = await listItems(db, ctx.request.id);
  const t = tally(items, await listAnswers(db, ctx.request.id));
  if (t.mancanti > 0) return { ok: false, status: 409, reason: 'missing', tally: t };
  await run(db, 'UPDATE requests SET closed_at = ? WHERE id = ?', nowMs, ctx.request.id);
  return { ok: true, tally: t };
}
