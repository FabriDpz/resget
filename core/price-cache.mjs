// ---------------------------------------------------------------------------
// Cache in-process dello storico prezzi (D38). Il runner salva dopo OGNI
// dettaglio: senza cache, ogni save() rileggerebbe l'intero store prezzi da
// D1 (secondi di latenza per annuncio). La cache tiene le serie del portale
// in memoria per la durata del processo; il flush verso D1 resta differito
// (sole chiavi mutate) e avviene a fine run o ogni FLUSH_EVERY salvataggi.
//
// Ambiente di processo: un processo scraper = un portale (run-lock D14),
// quindi una sola cache per processo. Gli script multi-portale (build)
// usano loadPriceHistoryD1 diretto, non questa cache.
// ---------------------------------------------------------------------------

import { loadPriceHistoryD1, updatePriceHistoryD1, portaleDaFile } from './history-store.mjs';
import { d1Client } from './d1-api.mjs';
import { kvStore } from './registry-store.mjs';

const FLUSH_EVERY = 15;

let cache = null; // { file, portale, store, serie: {id: [...]}, saves }

// Carica (una volta) le serie del portale e restituisce l'oggetto storico.
export async function storicoCached(file, env) {
  if (!cache || cache.file !== file) {
    const store = kvStore(d1Client(env || process.env.RADAR_REGISTRY_ENV || 'dev'), 'prezzi_storico');
    const all = await store.load();
    const portale = portaleDaFile(file);
    const prefix = `${portale}:`;
    const serie = {};
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith(prefix)) serie[k.slice(prefix.length)] = v;
    }
    // Store vuoto per questo portale → importa il legacy (stessa regola di
    // loadPriceHistoryD1) e lo registra come mutazione da flushare.
    if (!Object.keys(serie).length) {
      const legacy = await loadPriceHistoryD1(file, env);
      for (const [id, s] of Object.entries(legacy)) {
        serie[id] = s;
        store.set(`${prefix}${id}`, s);
      }
    }
    cache = { file, portale, store, serie, saves: 0 };
  }
  return cache.serie;
}

// Aggiorna le serie in memoria con gli annunci del run (stessa semantica di
// updatePriceHistoryD1: una voce per giorno, solo sui cambi) e flusha ogni
// FLUSH_EVERY chiamate. Ritorna le voci cambiate.
export async function updateStoricoCached(ads, file, now = new Date(), env) {
  const serie = await storicoCached(file, env);
  const today = now.toISOString().slice(0, 10);
  let changed = 0;
  for (const ad of ads) {
    if (!ad.id || ad.prezzo == null) continue;
    const s = (serie[ad.id] = serie[ad.id] || []);
    const last = s[s.length - 1];
    if (last && last.data === today) {
      if (last.prezzo !== ad.prezzo) { last.prezzo = ad.prezzo; changed++; cache.store.set(`${cache.portale}:${ad.id}`, s); }
    } else if (!last || last.prezzo !== ad.prezzo) {
      s.push({ data: today, prezzo: ad.prezzo });
      changed++;
      cache.store.set(`${cache.portale}:${ad.id}`, s);
    }
  }
  cache.saves++;
  if (cache.saves % FLUSH_EVERY === 0) await flushStorico();
  return changed;
}

// Flush esplicito (fine run, prima dell'uscita): scrive le sole chiavi mutate.
export async function flushStorico() {
  if (cache) await cache.store.flush();
}

// Test/diagnostica: azzera la cache di processo.
export function resetPriceCache() { cache = null; }