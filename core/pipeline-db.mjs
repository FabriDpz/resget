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
// D63: orario dell'appuntamento 'HH:MM' (24h), '' = senza orario.
const ORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---------------------------------------------------------------------------
// D55 — Macchina a stati delle fasi.
// Forma scelta: mappa esplicita `fase → fasi raggiungibili`, scritta a mano e
// non derivata, perché deve poter essere letta (e citata nei messaggi d'errore)
// senza ricostruire la regola; la coerenza con le regole è garantita da un test
// (test-pipeline-transizioni.mjs) che la ricalcola e la confronta.
// Le regole sono TRE:
//   1. passo avanti naturale di UN livello (+1);
//   2. passo indietro di UN livello (-1) = correzione di un clic sbagliato;
//   3. ripartenza da capo: 'chiuso' → 'selezionato' (trattativa riaperta).
// Niente salti in avanti di più di un livello: era il buco per cui un clic
// sbagliato (o una POST duplicata) portava 'selezionato' → 'chiuso' senza
// lasciare traccia del perché.
// La stessa fase (da === a) NON è in tabella: è ammessa a priori da
// transizioneValida perché è la correzione della nota sullo stesso passaggio,
// già prevista dallo storico append-only.
// ---------------------------------------------------------------------------
export const TRANSIZIONI = {
  selezionato: ['contattato'],
  contattato: ['selezionato', 'appuntamento'],
  appuntamento: ['contattato', 'visitato'],
  visitato: ['appuntamento', 'offerta'],
  offerta: ['visitato', 'risposta'],
  risposta: ['offerta', 'chiuso'],
  chiuso: ['risposta', 'selezionato'],
};

// Codice stabile dell'errore di transizione: l'API lo mappa su 409 senza fare
// parsing del messaggio (che resta leggibile per i log e per il client).
export const ERR_TRANSIZIONE = 'TRANSIZIONE_NON_VALIDA';

const now = () => Date.now();
const KEY_RE = /^[a-z0-9._-]+:.+$/i;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export function isFase(f) { return FASI.includes(String(f || '')); }

// Fasi raggiungibili da `da`, nell'ordine di FASI (include `da` stessa: la
// correzione della nota è sempre ammessa). `da` vuoto = riga nuova → tutte.
export function fasiAmmesse(da) {
  const d = String(da || '').trim();
  if (!isFase(d)) return FASI.slice();
  return FASI.filter((f) => f === d || (TRANSIZIONI[d] || []).includes(f));
}

// Pura: dice se il passaggio `da → a` è ammesso.
//   • `da` nullo/vuoto (riga nuova)  → qualunque fase valida: è l'ingresso;
//   • `da === a`                     → ammessa (correzione nota/data);
//   • `da` non è una fase nota       → ammessa: un dato legacy/corrotto non
//                                      deve bloccare la trattativa per sempre;
//   • altrimenti                     → consulta TRANSIZIONI.
export function transizioneValida(da, a) {
  const arrivo = String(a || '');
  if (!isFase(arrivo)) return false;
  const d = String(da || '').trim();
  if (!d || !isFase(d)) return true;
  if (d === arrivo) return true;
  return (TRANSIZIONI[d] || []).includes(arrivo);
}

// Motivo leggibile in italiano (usato come `error` del 409 e nei log).
export function motivoTransizione(da, a) {
  const d = String(da || '').trim();
  const arrivo = String(a || '');
  const quote = (f) => `'${f}'`;
  if (!isFase(d)) {
    return `Nessuna fase registrata: ${quote(arrivo)} è ammessa come ingresso della trattativa.`;
  }
  const ammesse = fasiAmmesse(d).map(quote).join(', ');
  return `Da ${quote(d)} si può passare solo a ${ammesse} (richiesta: ${quote(arrivo)}).`;
}

// Errore distinguibile per il rifiuto di una transizione: `code` fisso più i
// dati che servono al client (da/a/ammesse), così l'API non fa parsing.
export class TransizioneNonValida extends Error {
  constructor({ da = '', a = '', chiave = '' } = {}) {
    super(motivoTransizione(da, a));
    this.name = 'TransizioneNonValida';
    this.code = ERR_TRANSIZIONE;
    this.da = String(da || '') || null;
    this.a = String(a || '');
    this.ammesse = fasiAmmesse(da);
    this.chiave = String(chiave || '');
  }
}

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
    // D63: `ora` segue la stessa semantica di visitaEsito — omessa = conserva
    // quella già registrata (scritture di servizio/sync), stringa vuota o non
    // valida = azzera esplicitamente.
    ora: Object.hasOwn(v, 'ora') ? (ORA_RE.test(String(v.ora || '')) ? String(v.ora) : '') : undefined,
    visitaEsito: Object.hasOwn(v, 'visitaEsito') ? (VISITA_ESITI.includes(v.visitaEsito) ? v.visitaEsito : '') : undefined,
    // `chi`: etichetta dell'operatore che ha scritto il passaggio (dal cookie).
    chi: normalizzaChi(v.chi),
      // Scrittura non regressiva: la sync del 🏠 deve poter registrare «visitato»
      // senza riportare indietro una trattativa già a offerta/risposta/chiuso.
      nonRegredire: v.nonRegredire === true,
      // D55: via di fuga NOMINATA per le scritture di servizio (sync agente):
      // salta il controllo di transizione. NON è attivabile dall'esterno:
      // functions/api/pipeline.js la rimuove dal body del client.
      allowAnyPhase: v.allowAnyPhase === true,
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
  fase: r.fase, data: r.data, note: r.note, ora: r.ora || '',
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
// Lo storico è append-only: una riga per passaggio {fase,data,note,ora?}; ripetere
// la stessa fase con stessa data aggiorna la nota (e l'ora) dell'ultimo passaggio
// (correzione), non duplica. L'offerta si conserva tra le fasi.
//
// D55 — due passi, per atomicità: il PRIMO legge lo stato corrente di ogni
// chiave e valida la transizione, il SECONDO costruisce gli statement. Una
// transizione non ammessa lancia TransizioneNonValida prima di qualsiasi
// scrittura: su chiavi multiple o passano tutte o non si scrive nulla (un
// batch parziale lascerebbe lo stesso annuncio con chiavi in fasi diverse).
export async function saveFase(db, keys, v, nowMs = now()) {
  if (!Array.isArray(keys) || !keys.length) throw new Error('nessuna chiave');
  if (keys.length > MAX_KEYS_PER_WRITE) throw new Error('troppe chiavi per scrittura');
  const righe = [];
  for (const k of keys) {
    const m = normalizeFase(k, v, nowMs);
    const prev = (await db.prepare('SELECT * FROM pipeline WHERE k = ?').bind(m.k).all()).results?.[0] || null;
    // Fix 1: nonRegredire salta la chiave se la fase corrente è più avanti.
    // A parità di fase si passa (aggiorna la nota del passaggio).
    if (m.nonRegredire && prev && FASI.indexOf(prev.fase) > FASI.indexOf(m.fase)) continue;
    // Macchina a stati: si applica solo alle scritture "umane". Le scritture di
    // servizio (sync dell'agente) passano allowAnyPhase e la saltano: scrivono
    // 'selezionato' come ingresso e non devono dipendere dai clic del sito.
    if (!m.allowAnyPhase && !transizioneValida(prev?.fase || '', m.fase)) {
      throw new TransizioneNonValida({ da: prev?.fase || '', a: m.fase, chiave: m.k });
    }
    righe.push({ m, prev });
  }
  const stmts = [];
  for (const { m, prev } of righe) {
    let storico = [];
    try { storico = JSON.parse(prev?.storico || '[]'); } catch { storico = []; }
    const last = storico[storico.length - 1];
    // D63: l'ora segue la semantica di visitaEsito: se non è passata nel body
    // (scritture di servizio/sync) si conserva quella registrata.
    const ora = m.ora ?? (prev?.ora || '');
    if (last && last.fase === m.fase && last.data === m.data) {
      last.note = m.note; // correzione della nota sull'ultimo passaggio
      if (ora) last.ora = ora; else delete last.ora;
    } else {
      storico.push({ fase: m.fase, data: m.data, note: m.note, ...(ora ? { ora } : {}) });
    }
    const off = m.offerta || {
      importo: prev?.offerta_importo != null ? Number(prev.offerta_importo) : null,
      data: prev?.offerta_data || '', esito: prev?.offerta_esito || '',
    };
    // L'origine 'agente' si conserva finché la riga resta sua: un salvataggio
    // manuale la promuove a 'manuale' (l'agente non può più rimuoverla).
    const origine = prev ? 'manuale' : m.origine;
    // L'esito visita si conserva tra le fasi; si aggiorna solo se passato.
    const visitaEsito = m.visitaEsito ?? (prev?.visita_esito || '');
    // `chi` si aggiorna se il passaggio arriva con un operatore riconoscibile;
    // se assente (scritture di servizio/sync senza cookie) si conserva il
    // precedente: è lo stesso pattern già usato per offerta e visitaEsito.
    const chi = m.chi !== CHI_DEFAULT ? m.chi : (prev?.chi || CHI_DEFAULT);
    stmts.push(db.prepare(
      `INSERT INTO pipeline (k, fase, data, note, ora, offerta_importo, offerta_data, offerta_esito, storico, url, titolo, updated_at, origine, visita_esito, chi)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(k) DO UPDATE SET
         fase = excluded.fase, data = excluded.data, note = excluded.note, ora = excluded.ora,
         offerta_importo = excluded.offerta_importo, offerta_data = excluded.offerta_data,
         offerta_esito = excluded.offerta_esito, storico = excluded.storico,
         url = excluded.url, titolo = excluded.titolo, updated_at = excluded.updated_at,
         origine = excluded.origine, visita_esito = excluded.visita_esito, chi = excluded.chi`
    ).bind(m.k, m.fase, m.data, m.note, ora, off.importo, off.data, off.esito, JSON.stringify(storico), m.url, m.titolo, m.updated_at, origine, visitaEsito, chi));
  }
  // Tutte le chiavi saltate da nonRegredire → nessuna scrittura: un batch vuoto
  // è un errore per il binding D1 (per node:sqlite è indifferente).
  if (stmts.length) await db.batch(stmts);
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

// ---------------------------------------------------------------------------
// D55 — UNA sola verità per «visitato».
//
// Il concetto esisteva in due posti che potevano contraddirsi: il mark
// 'visitato' (🏠, core/marks-db.mjs MARK_KINDS) e la fase 'visitato' della
// pipeline. Regola decisa: la fonte primaria è la FASE, perché è quella che ha
// data, nota, operatore e storico; il mark è il fallback per gli annunci
// marcati prima dell'introduzione della pipeline (o con la riga rimossa).
//
// Contano come «già visitati» anche visitato/offerta/risposta/chiuso: la visita
// è un fatto accaduto, non si disfa quando la trattativa va avanti.
//
// Chi dovrebbe usarla: core/marks-snapshot.mjs (ponte marks→raccolta,
// marksIndex/matchMarcato/decisioneCard) — oggi indice solo i marks e quindi
// salta il ri-dettaglio in base a una verità incompleta. L'aggancio è
// pianificato in un'onda successiva: questa funzione NON viene chiamata da
// nessuna parte della raccolta, per ora.
// ---------------------------------------------------------------------------
const SOGLIA_VISITATO = FASI.indexOf('visitato');

// Dettaglio per chiave: Map chiave → { visitato, fonte, fase }.
//   fonte = 'pipeline' | 'mark' | 'nessuna'   ('nessuna' → visitato false)
export async function dettaglioVisitato(db, chiavi) {
  const keys = [...new Set((Array.isArray(chiavi) ? chiavi : [chiavi]).map((k) => String(k || '').trim()).filter(Boolean))];
  const out = new Map(keys.map((k) => [k, { visitato: false, fonte: 'nessuna', fase: '' }]));
  if (!keys.length) return out;
  const ph = keys.map(() => '?').join(',');
  const pipeRows = (await db.prepare(`SELECT k, fase FROM pipeline WHERE k IN (${ph})`).bind(...keys).all()).results || [];
  for (const r of pipeRows) {
    const voce = out.get(r.k);
    if (!voce) continue;
    const i = FASI.indexOf(r.fase);
    voce.fase = r.fase || '';
    // Riga pipeline presente → decide la fase, anche se dice "non visitato":
    // un mark 🏠 più vecchio non può contraddire una trattativa più avanti.
    voce.visitato = i >= 0 && i >= SOGLIA_VISITATO;
    voce.fonte = 'pipeline';
  }
  // Fallback solo per le chiavi senza riga pipeline: lettura in sola lettura su
  // `marks` (stessa forma di core/marks-db.mjs listMarks, ma limitata alle
  // chiavi richieste: niente tabella intera in memoria).
  const mancanti = keys.filter((k) => out.get(k).fonte === 'nessuna');
  if (mancanti.length) {
    const mph = mancanti.map(() => '?').join(',');
    const markRows = (await db.prepare(`SELECT k FROM marks WHERE kind = 'visitato' AND k IN (${mph})`).bind(...mancanti).all()).results || [];
    for (const r of markRows) {
      const voce = out.get(r.k);
      if (!voce) continue;
      voce.visitato = true;
      voce.fonte = 'mark';
    }
  }
  return out;
}

// Forma semplice: Map chiave → booleano. È il contratto da usare nei punti di
// decisione (skip del runner, conteggi del sito) perché non lascia scegliere
// quale delle due verità guardare.
export async function isVisitato(db, chiavi) {
  const dettaglio = await dettaglioVisitato(db, chiavi);
  const out = new Map();
  for (const [k, v] of dettaglio) out.set(k, v.visitato);
  return out;
}
