// ---------------------------------------------------------------------------
// Migrazione UNA TANTUM dei DATI UMANI tra i due D1 (chiusura split-brain).
//
//   node scripts/env-migrate.mjs                     dry-run: mostra, NON scrive
//   node scripts/env-migrate.mjs --dry-run           idem, esplicito
//   node scripts/env-migrate.mjs --yes               scrive davvero
//   node scripts/env-migrate.mjs --yes --force-key   sovrascrive anche le chiavi già presenti
//   node scripts/env-migrate.mjs --only settings     un solo store
//   node scripts/env-migrate.mjs --yes --reverse     direzione inversa (prod → dev)
//   node scripts/env-migrate.mjs --yes --from dev --to prod
//
// Direzione di default dev → prod: impostazioni e regole imparate (store
// `settings` e `filters_learned`) venivano lette/scritte sul D1 di sviluppo
// mentre il sito le gestisce su prod. Da ora il radar legge settingsEnv()
// (core/settings.mjs, default prod) e questa migrazione porta i dati dove
// vengono letti. I REGISTRI MACCHINA (vision, decision, dedup_ai, ai_cache,
// run_reports…) NON si toccano: restano su dev (D38).
//
// Merge NON distruttivo: una chiave già presente a destinazione viene
// conservata e segnalata come «saltata (già presente)»; solo --force-key la
// sovrascrive. Prima di scrivere viene creato uno snapshot di sicurezza
// dell'ambiente di destinazione (snapshot() di core/admin-db.mjs).
//
// Exit code: 0 ok · 1 errore (store/dump illeggibile, argomenti invalidi) ·
// 2 niente da fare. Senza CLOUDFLARE_API_TOKEN funziona comunque col fallback
// wrangler CLI (lento: qualche secondo per chiamata D1).
// ---------------------------------------------------------------------------

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { d1Client } from '../core/d1-api.mjs';
import { kvStore } from '../core/registry-store.mjs';
// Solo snapshot(): il ripristino resta di competenza di scripts/d1-restore.mjs.
import { snapshot } from '../core/admin-db.mjs';

const log = (...a) => console.log('[env-migrate]', ...a);

// Store dei DATI UMANI da allineare. Nessun altro store è ammesso qui.
export const STORES = ['settings', 'filters_learned'];
const AMBIENTI = ['prod', 'dev'];

// --------------------------------------------------------------------- pure
export function parseArgv(argv = []) {
  const a = Array.isArray(argv) ? argv : [];
  const flag = (n) => a.includes(n);
  const val = (n) => { const i = a.indexOf(n); return i >= 0 && a[i + 1] ? a[i + 1] : null; };
  if (flag('--help') || flag('-h')) return { help: true };

  const only = val('--only');
  if (only && !STORES.includes(only)) {
    throw new Error(`--only non valido: ${only} (ammessi: ${STORES.join(', ')})`);
  }
  const reverse = flag('--reverse');
  const from = val('--from') || (reverse ? 'prod' : 'dev');
  const to = val('--to') || (reverse ? 'dev' : 'prod');
  for (const [nome, e] of [['--from', from], ['--to', to]]) {
    if (!AMBIENTI.includes(e)) throw new Error(`${nome} non valido: ${e} (ammessi: ${AMBIENTI.join(', ')})`);
  }
  if (from === to) throw new Error(`ambiente di partenza e arrivo coincidono (${from}): niente da migrare`);

  const yes = flag('--yes');
  return {
    help: false,
    stores: only ? [only] : [...STORES],
    from,
    to,
    yes,
    // Il dry-run è il comportamento di DEFAULT: si scrive solo con --yes.
    dryRun: !yes || flag('--dry-run'),
    forceKey: flag('--force-key'),
  };
}

// Cuore testabile: decide COSA scrivere senza toccare nessun database.
//   sorgente/destinazione → { [store]: { chiave: valore } }
// Ritorna un piano per store: chiavi lette, nuove, sovrascritte, saltate e il
// patch effettivo (solo le chiavi che verrebbero scritte).
export function pianoMigrazione(sorgente, destinazione, { stores = STORES, forceKey = false } = {}) {
  const lista = stores && stores.length ? stores : STORES;
  const piano = [];
  for (const store of lista) {
    const src = (sorgente && sorgente[store]) || {};
    const dst = (destinazione && destinazione[store]) || {};
    const nuove = [];
    const sovrascritte = [];
    const saltate = [];
    const patch = {};
    for (const [k, v] of Object.entries(src)) {
      const presente = Object.prototype.hasOwnProperty.call(dst, k);
      if (!presente) { nuove.push(k); patch[k] = v; continue; }
      const identica = JSON.stringify(dst[k]) === JSON.stringify(v);
      if (identica) { saltate.push({ chiave: k, motivo: 'già presente (valore identico)' }); continue; }
      if (forceKey) { sovrascritte.push(k); patch[k] = v; continue; }
      saltate.push({ chiave: k, motivo: 'già presente (valore diverso — --force-key per sovrascrivere)' });
    }
    piano.push({
      store,
      lette: Object.keys(src).length,
      presenti: Object.keys(dst).length,
      nuove,
      sovrascritte,
      saltate,
      patch,
      scritte: Object.keys(patch).length,
    });
  }
  return piano;
}

export function totalePiano(piano) {
  return (piano || []).reduce((acc, p) => ({
    lette: acc.lette + p.lette,
    scritte: acc.scritte + p.scritte,
    saltate: acc.saltate + p.saltate.length,
  }), { lette: 0, scritte: 0, saltate: 0 });
}

// ------------------------------------------------------------------------ IO
async function leggiStores(env, stores) {
  const db = d1Client(env);
  const out = {};
  for (const store of stores) {
    // load() lancia se D1 non risponde: l'errore sale a main (exit 1).
    out[store] = (await kvStore(db, store).load()) || {};
  }
  return out;
}

async function scriviStores(env, piano) {
  const db = d1Client(env);
  for (const p of piano) {
    if (!p.scritte) continue;
    const store = kvStore(db, p.store);
    // Reload a destinazione: si scrive sullo stato corrente, non su una
    // fotografia potenzialmente vecchia (set() richiede comunque load()).
    await store.load();
    for (const [k, v] of Object.entries(p.patch)) store.set(k, v);
    await store.flush();
  }
}

function stampaPiano(piano, opts) {
  for (const p of piano) {
    log(`store ${p.store}: ${p.lette} chiavi lette su ${opts.from}, ${p.presenti} già su ${opts.to}`
      + ` → ${p.scritte} da scrivere (${p.nuove.length} nuove, ${p.sovrascritte.length} sovrascritte), ${p.saltate.length} saltate`);
    for (const k of p.nuove) log(`    + nuova          ${k}`);
    for (const k of p.sovrascritte) log(`    ! sovrascritta   ${k}`);
    for (const s of p.saltate) log(`    = saltata (${s.motivo}) ${s.chiave}`);
  }
}

function usage() {
  console.log(`Uso: node scripts/env-migrate.mjs [--dry-run] [--yes] [--force-key]
       [--only ${STORES.join('|')}] [--reverse] [--from prod|dev] [--to prod|dev]
Default: dev → prod, dry-run (nessuna scrittura senza --yes).`);
}

async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgv(argv);
  } catch (e) {
    console.error(`[env-migrate] ${String(e?.message || e)}`);
    usage();
    return 1;
  }
  if (opts.help) { usage(); return 0; }

  // Il token viene caricato anche da .env dentro core/d1-api.mjs (già importato).
  if (!process.env.CLOUDFLARE_API_TOKEN) {
    log('⚠ CLOUDFLARE_API_TOKEN assente: uso il fallback wrangler CLI (lento, qualche secondo per chiamata D1).');
  }
  log(`direzione ${opts.from} → ${opts.to}, store ${opts.stores.join(', ')}${opts.dryRun ? ' [DRY-RUN: nessuna scrittura]' : ''}`);

  let sorgente;
  let destinazione;
  try {
    sorgente = await leggiStores(opts.from, opts.stores);
    destinazione = await leggiStores(opts.to, opts.stores);
  } catch (e) {
    console.error(`[env-migrate] store illeggibile: ${String(e?.message || e).slice(0, 500)}`);
    return 1;
  }

  const piano = pianoMigrazione(sorgente, destinazione, { stores: opts.stores, forceKey: opts.forceKey });
  stampaPiano(piano, opts);
  const tot = totalePiano(piano);
  if (!tot.scritte) {
    log(`niente da fare (${tot.lette} chiavi lette, ${tot.saltate} saltate): nessuna scrittura.`);
    return 2;
  }
  if (opts.dryRun) {
    log(`DRY-RUN: ${tot.scritte} chiavi verrebbero scritte su ${opts.to}. Riesegui con --yes per applicare.`);
    return 0;
  }

  // Rete di sicurezza: lo snapshot dell'ambiente di destinazione precede ogni
  // scrittura. Se fallisce ci si ferma (fail-closed), non si scrive alla cieca.
  try {
    const snap = await snapshot(d1Client(opts.to));
    log(`snapshot di sicurezza su ${opts.to}: suffisso ${snap.suffisso} (${snap.tabelle.length} voci copiate, ${snap.rimossi.length} snapshot vecchi rimossi). Ripristino: scripts/d1-restore.mjs`);
  } catch (e) {
    console.error(`[env-migrate] snapshot di sicurezza fallito su ${opts.to}: ${String(e?.message || e).slice(0, 500)} — nessuna scrittura eseguita.`);
    return 1;
  }

  try {
    await scriviStores(opts.to, piano);
  } catch (e) {
    console.error(`[env-migrate] scrittura fallita su ${opts.to}: ${String(e?.message || e).slice(0, 500)}`);
    return 1;
  }
  log(`fatto: ${tot.scritte} chiavi scritte su ${opts.to} (${tot.saltate} saltate).`);
  return 0;
}

export { main };

// Importabile dai test senza eseguire nulla sul D1 remoto.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().then((code) => { process.exitCode = code; })
    .catch((e) => { console.error(`[env-migrate] ERRORE: ${String(e?.message || e).slice(0, 500)}`); process.exitCode = 1; });
}
