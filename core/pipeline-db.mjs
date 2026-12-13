// ---------------------------------------------------------------------------
// Pipeline operativa post-selezione su D1 (D39, migration 0006).
// Una riga per chiave `portale:id` (come i marks: il client salva una riga
// per chiave del cluster dedup). Fasi in ordine, note per fase nello storico
// append-only, offerta con importo/data/esito. Modulo dbLike-compatibile: gira
// nel Worker (binding) e negli script Node (core/d1-api.mjs).
// ---------------------------------------------------------------------------

import { scartoKey, urlConfrontabile } from './scarti.mjs';
// Identità operatore: stessa normalizzazione dei marks (core/site-auth.mjs).
import { CHI_DEFAULT, normalizzaChi } from './site-auth.mjs';

// D42: 'selezionato' è la fase d'ingresso. «Selezionato» = il supporter ha
// approvato l'annuncio e l'utente deve contattare l'agenzia che lo gestisce;
// solo dopo la chiamata la trattativa passa a 'contattato'. Nata come fase
// 'contattato' implicita (D40), ora esplicita per non confondere i due momenti.
export const FASI = ['selezionato', 'contattato', 'appuntamento', 'visitato', 'offerta', 'risposta', 'chiuso'];
export const OFFERTA_ESITI = ['', 'accettata', 'rifiutata', 'trattativa'];
// D40: esito tipizzato della scheda visita (fase 'visitato').
export const VISITA_ESITI = ['', 'interessato', 'da_rivedere', 'scartare'];
// D40: chi ha aperto la riga. 'agente' = accetta della valutazione (fasi
// FASI_AGENTE, rimovibile al cambio esito); 'manuale' = salvata dal sito.
export const ORIGINI = ['manuale', 'agente'];
// Fasi in cui la riga appartiene ancora al supporter: oltre, la trattativa è
// lavorata dall'utente e un cambio di esito della valutazione non la tocca.
export const FASI_AGENTE = ['selezionato', 'contattato'];
export const NOTA_MAX = 2000;
const MAX_KEYS_PER_WRITE = 50;

const now = () => Date.now();
const KEY_RE = /^[a-z0-9._-]+:.+$/i;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export function isFase(f) { return FASI.includes(String(f || '')); }

// Normalizza un salvataggio di fase. `v` = { fase, data?, note?, offerta?, url?, titolo? }.
// Lancia su fase/chiave non valide (l'API traduce in 400).
export function normalizeFase(k, v = {}, nowMs = now()) {
  const key = String(k || '').trim();
  if (!KEY_RE.test(key) || key.length > 200) throw new Error(`chiave non valida: ${key}`);
  const [p, ...rest] = key.split(':');
  if (scartoKey({ portale: p, id: rest.join(':') }) !== key) throw new Error(`chiave non valida: ${key}`);
  const fase = String(v.fase || '');
  if (!isFase(fase)) throw new Error(`fase non valida: ${fase}`);
  const data = /^\d{4}-\d{2}-\d{2}$/.test(String(v.data || '')) ? String(v.data) : isoDay(nowMs);
  const note = String(v.note || '').slice(0, NOTA_MAX);
  const out = {
    k: key, fase, data, note, url: urlConfrontabile(v.url || ''), titolo: String(v.titolo || '').slice(0, 300), updated_at: nowMs,
    origine: ORIGINI.includes(String(v.origine || '')) ? String(v.origine) : 'manuale',
    visitaEsito: VISITA_ESITI.includes(String(v.visitaEsito || '')) ? String(v.visitaEsito || '') : '',
    // `chi`: etichetta dell'operatore che ha scritto il passaggio (dal cookie).
    chi: normalizzaChi(v.chi),
      // Scrittura non regressiva: la sync del 🏠 deve poter registrare «visitato»
      // senza riportare indietro una trattativa già a offerta/risposta/chiuso.
      nonRegredire: v.nonRegredire === true,
  };
  if (v.offerta && typeof v.offerta === 'object') {
    const imp = Number(v.offerta.importo);
    out.offerta = {
      importo: Number.isFinite(imp) && imp > 0 ? Math.round(imp) : null,
      data: /^\d{4}-\d{2}-\d{2}$/.test(String(v.offerta.data || '')) ? String(v.offerta.data) : '',
      esito: OFFERTA_ESITI.includes(String(v.offerta.esito || '')) ? String(v.offerta.esito || '') : '',
    };
  }
  return out;
}

const toEntry = (r) => ({
  fase: r.fase, data: r.data, note: r.note,
  offerta: {
    importo: r.offerta_importo != null ? Number(r.offerta_importo) : null,
    data: r.offerta_data || '', esito: r.offerta_esito || '',
  },
  storico: JSON.parse(r.storico || '[]'),
  url: r.url, titolo: r.titolo, updatedAt: Number(r.updated_at),
  origine: r.origine || 'manuale', visitaEsito: r.visita_esito || '',
  chi: r.chi || CHI_DEFAULT,
});

// Tutte le righe: { 'portale:id': entry }.
export async function listPipeline(db) {
  const rows = (await db.prepare('SELECT * FROM pipeline').bind().all()).results || [];
  const out = {};
  for (const r of rows) out[r.k] = toEntry(r);
  return out;
}

// Avanza/aggiorna la fase di una o più chiavi dello stesso annuncio.
// Lo storico è append-only: una riga per passaggio {fase,data,note}; ripetere
// la stessa fase con stessa data aggiorna la nota dell'ultimo passaggio
// (correzione), non duplica. L'offerta si conserva tra le fasi.
export async function saveFase(db, keys, v, nowMs = now()) {
  if (!Array.isArray(keys) || !keys.length) throw new Error('nessuna chiave');
  if (keys.length > MAX_KEYS_PER_WRITE) throw new Error('troppe chiavi per scrittura');
  const stmts = [];
  for (const k of keys) {
    const m = normalizeFase(k, v, nowMs);
    const prev = (await db.prepare('SELECT * FROM pipeline WHERE k = ?').bind(m.k).all()).results?.[0] || null;
        // Fix 1: nonRegredire salta la chiave se la fase corrente è più avanti.
        // A parità di fase si passa (aggiorna la nota del passaggio).
        if (m.nonRegredire && prev && FASI.indexOf(prev.fase) > FASI.indexOf(m.fase)) continue;
    let storico = [];
    try { storico = JSON.parse(prev?.storico || '[]'); } catch { storico = []; }
    const last = storico[storico.length - 1];
    if (last && last.fase === m.fase && last.data === m.data) {
      last.note = m.note; // correzione della nota sull'ultimo passaggio
    } else {
      storico.push({ fase: m.fase, data: m.data, note: m.note });
    }
    const off = m.offerta || {
      importo: prev?.offerta_importo != null ? Number(prev.offerta_importo) : null,
      data: prev?.offerta_data || '', esito: prev?.offerta_esito || '',
    };
    // L'origine 'agente' si conserva finché la riga resta sua: un salvataggio
    // manuale la promuove a 'manuale' (l'agente non può più rimuoverla).
    const origine = prev ? 'manuale' : m.origine;
    // L'esito visita si conserva tra le fasi; si aggiorna solo se passato.
    const visitaEsito = m.visitaEsito || (prev?.visita_esito || '');
    // `chi` si aggiorna se il passaggio arriva con un operatore riconoscibile;
    // se assente (scritture di servizio/sync senza cookie) si conserva il
    // precedente: è lo stesso pattern già usato per offerta e visitaEsito.
    const chi = m.chi !== CHI_DEFAULT ? m.chi : (prev?.chi || CHI_DEFAULT);
    stmts.push(db.prepare(
      `INSERT INTO pipeline (k, fase, data, note, offerta_importo, offerta_data, offerta_esito, storico, url, titolo, updated_at, origine, visita_esito, chi)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(k) DO UPDATE SET
         fase = excluded.fase, data = excluded.data, note = excluded.note,
         offerta_importo = excluded.offerta_importo, offerta_data = excluded.offerta_data,
         offerta_esito = excluded.offerta_esito, storico = excluded.storico,
         url = excluded.url, titolo = excluded.titolo, updated_at = excluded.updated_at,
         origine = excluded.origine, visita_esito = excluded.visita_esito, chi = excluded.chi`
    ).bind(m.k, m.fase, m.data, m.note, off.importo, off.data, off.esito, JSON.stringify(storico), m.url, m.titolo, m.updated_at, origine, visitaEsito, chi));
  }
  await db.batch(stmts);
  return keys;
}

// Aggiorna solo l'esito dell'offerta (fase 'risposta' implicita se non oltre).
export async function saveOffertaEsito(db, keys, esito, nowMs = now()) {
  if (!OFFERTA_ESITI.includes(String(esito || ''))) throw new Error(`esito offerta non valido: ${esito}`);
  const stmts = (keys || []).map((k) => db.prepare(
    'UPDATE pipeline SET offerta_esito = ?, updated_at = ? WHERE k = ?'
  ).bind(String(esito || ''), nowMs, String(k)));
  if (!stmts.length) throw new Error('nessuna chiave');
  await db.batch(stmts);
  return { ok: true };
}

// Rimuove la pipeline di un annuncio (tutte le chiavi del cluster).
export async function deletePipeline(db, keys) {
  if (!Array.isArray(keys) || !keys.length) throw new Error('nessuna chiave');
  const ph = keys.map(() => '?').join(',');
  await db.batch([db.prepare(`DELETE FROM pipeline WHERE k IN (${ph})`).bind(...keys)]);
  return { ok: true };
}