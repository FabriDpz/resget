// ---------------------------------------------------------------------------
// Storico prezzi per-portale su D1 (D38). Sostituisce
// <portale>/output/prezzi-storico.json.
//
// Store registry unico `prezzi_storico`, chiavi `<portale>:<adId>` → serie
// [{data, prezzo}]. Le funzioni sono ASYNC e parlano D1 direttamente (niente
// oggetti store da passare tra moduli): ogni chiamata apre il kvStore, carica
// le sole chiavi del portale, muta, flusha. Il volume è piccolo (serie di
// cambi prezzo, una voce per giorno per annuncio).
//
// Compatibilità: `file` resta il primo parametro storico (path del vecchio
// JSON): da esso si ricava il portale (cartella genitore di output/) e, se lo
// store D1 è vuoto, si importa il file legacy una volta sola.
// ---------------------------------------------------------------------------

import path from 'node:path';
import { d1Client } from './d1-api.mjs';
import { kvStore } from './registry-store.mjs';

const STORE = 'prezzi_storico';

// <root>/<portale>/output/prezzi-storico.json → portale (id cartella).
// immobiliare.it usa la cartella col punto: l'id health è canonicalizzato
// altrove, qui la cartella è la chiave (build-site legge con la stessa regola).
export function portaleDaFile(file) {
  const outDir = path.dirname(path.resolve(file));
  return path.basename(path.dirname(outDir));
}

function openStore(env = process.env.RADAR_REGISTRY_ENV || 'dev') {
  return kvStore(d1Client(env), STORE);
}

// Serie del portale: { adId: [{data, prezzo}] }.
// Store vuoto per questo portale + file legacy presente → import one-shot.
export async function loadPriceHistoryD1(file, env) {
  const portale = portaleDaFile(file);
  const s = openStore(env);
  const all = await s.load();
  const out = {};
  const prefix = `${portale}:`;
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
  }
  if (!Object.keys(out).length) {
    const fs = await import('node:fs');
    try {
      const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (legacy && typeof legacy === 'object' && Object.keys(legacy).length) {
        for (const [id, serie] of Object.entries(legacy)) s.set(`${prefix}${id}`, serie);
        await s.flush();
        return legacy;
      }
    } catch { /* nessun legacy: storico vuoto */ }
  }
  return out;
}

// TUTTI i portali in UNA lettura: { portale: { adId: serie } }. Per la build,
// che altrimenti rileggerebbe l'intero store una volta per portale (38×).
// Niente import legacy qui: store vuoto → mappa vuota (la build non scrive).
export async function loadAllPriceHistoriesD1(env) {
  const all = await openStore(env).load();
  const out = {};
  for (const [k, v] of Object.entries(all)) {
    const i = k.indexOf(':');
    if (i <= 0) continue;
    const p = k.slice(0, i);
    (out[p] = out[p] || {})[k.slice(i + 1)] = v;
  }
  return out;
}

// Aggiorna le serie con gli annunci del run. STESSA semantica del vecchio
// updatePriceHistory (core/flip.mjs): una voce per giorno, solo sui cambi,
// run multiple nello stesso giorno aggiornano senza duplicare. Ritorna il
// numero di voci cambiate.
// `store` opzionale: kvStore('prezzi_storico') già caricato dal chiamante
// (loop multi-portale: una sola lettura per processo, flush condiviso).
export async function updatePriceHistoryD1(ads, file, now = new Date(), env, store = null) {
  const portale = portaleDaFile(file);
  const s = store || openStore(env);
  if (!store) await s.load();
  const prefix = `${portale}:`;
  const today = now.toISOString().slice(0, 10);
  let changed = 0;
  for (const ad of ads) {
    if (!ad.id || ad.prezzo == null) continue;
    const k = `${prefix}${ad.id}`;
    const series = s.get(k) || [];
    const last = series[series.length - 1];
    if (last && last.data === today) {
      if (last.prezzo !== ad.prezzo) { last.prezzo = ad.prezzo; changed++; s.set(k, series); }
    } else if (!last || last.prezzo !== ad.prezzo) {
      series.push({ data: today, prezzo: ad.prezzo });
      changed++;
      s.set(k, series);
    }
  }
  if (changed) await s.flush();
  return changed;
}