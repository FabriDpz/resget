// ---------------------------------------------------------------------------
// Ponte marks → raccolta (D38): snapshot dei registri azioni per il runner.
//
// UNA lettura a inizio run (strategia S1): marks dell'ambiente servito dal
// sito (default prod — è dove PO e agente operano), passati in memoria al
// runner che li consulta PRIMA di aprire un dettaglio. Fail-open: se lo
// snapshot non arriva si raccoglie tutto (in dubbio, import — regola PO).
//
// Il modulo è PURO nella parte di matching (testabile senza rete): riceve i
// registri nella forma di core/marks-db.mjs listMarks() e le card/annunci
// nella forma del runner. Il matching usa le stesse chiavi del sito
// (portale:id + URL confrontabile), senza dipendere dal DOM.
// ---------------------------------------------------------------------------

import { urlConfrontabile, voceIdentitaScarto } from './scarti.mjs';
import { d1Client } from './d1-api.mjs';
import { listMarks } from './marks-db.mjs';

// Carica lo snapshot. Ritorna null se non disponibile (fail-open).
export async function fetchMarksSnapshot(env = 'prod') {
  try {
    return await listMarks(d1Client(env));
  } catch (err) {
    console.warn(`[marks] snapshot ${env} non disponibile (${String(err.message).slice(0, 120)}): raccolta completa, nessuno skip`);
    return null;
  }
}

// Indice compatto per il matching O(1): chiavi scarto/visitato + URL.
export function marksIndex(registri) {
  const idx = { scarto: new Map(), visitato: new Map(), urlScarto: new Map(), urlVisitato: new Map(), registri };
  for (const kind of ['scarto', 'visitato']) {
    for (const [k, v] of Object.entries(registri?.[kind] || {})) {
      idx[kind].set(k, v);
      const u = urlConfrontabile(v?.url || '');
      if (u) idx[kind === 'scarto' ? 'urlScarto' : 'urlVisitato'].set(u, { k, entry: v });
    }
  }
  return idx;
}

// Match di una card/annuncio contro il registro: chiave diretta, poi URL.
// Ritorna { kind, chiave, entry } oppure null. Lo scarto vince sul visitato
// (un annuncio scartato E visitato si tratta come scarto: può riaprire).
export function matchMarcato(idx, ad) {
  if (!idx || !ad) return null;
  const keys = [];
  if (ad.id && ad.portale) keys.push(`${ad.portale}:${ad.id}`);
  if (ad.id && ad.idPortale) keys.push(`${ad.idPortale}:${ad.id}`);
  for (const kind of ['scarto', 'visitato']) {
    for (const k of keys) {
      const entry = idx[kind].get(k);
      if (entry) return { kind, chiave: k, entry };
    }
    const u = urlConfrontabile(ad.url || '');
    if (u) {
      const hit = idx[kind === 'scarto' ? 'urlScarto' : 'urlVisitato'].get(u);
      if (hit) return { kind, chiave: hit.k, entry: hit.entry };
    }
    const identity = voceIdentitaScarto(ad, idx.registri?.[kind]);
    if (identity) return { kind, ...identity };
  }
  return null;
}

// Regola di riapertura (D38, scelta PO: ≥10%): uno scarto con categoria
// 'prezzo' rientra se il prezzo osservato è sceso di almeno sogliaPct
// rispetto al prezzo registrato al momento dello scarto. Senza prezzo
// salvato o senza prezzo card: nessuna riapertura (fail-closed sul rientro,
// lo skip resta — in dubbio NON si riscarica un giudicato).
export function scartoRiapribile(entry, prezzoCard, sogliaPct = 10) {
  if (!entry || !Array.isArray(entry.categorie) || !entry.categorie.includes('prezzo')) return false;
  const p0 = Number(entry.prezzo);
  const p1 = Number(prezzoCard);
  if (!Number.isFinite(p0) || p0 <= 0 || !Number.isFinite(p1) || p1 <= 0) return false;
  return p1 <= p0 * (1 - sogliaPct / 100);
}

// Decisione per una card in listing: 'scarica' | 'skip' | 'riapri'.
// `riapri` comporta il download E la rimozione del mark scarto (il chiamante
// la esegue via deleteMark sull'ambiente dello snapshot).
export function decisioneCard(idx, card, { sogliaPct = 10, attivo = true } = {}) {
  if (!attivo || !idx) return { azione: 'scarica' };
  const hit = matchMarcato(idx, card);
  if (!hit) return { azione: 'scarica' };
  if (hit.kind === 'scarto' && scartoRiapribile(hit.entry, card.prezzo, sogliaPct)) {
    return { azione: 'riapri', ...hit };
  }
  return { azione: 'skip', ...hit };
}
