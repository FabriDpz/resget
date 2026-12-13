// ---------------------------------------------------------------------------
// Ripristino da snapshot o da dump JSON (gap di sicurezza dati B).
//
//   node scripts/d1-restore.mjs --dev --list
//   node scripts/d1-restore.mjs --dev --snapshot 20261213 [--dry-run] [--yes]
//   node scripts/d1-restore.mjs --dev --dump output/dump.json [--dry-run] [--yes]
//   (default senza --dev: PROD → --yes obbligatorio)
//
// Fail-safe di default: senza --yes lo script NON scrive nulla, stampa solo il
// piano (equivalente a --dry-run). Con --yes esegue; su prod, se lo stdin è un
// terminale, chiede anche una conferma interattiva oltre al flag.
//
// Prima di ogni restore reale fa uno SNAPSHOT DI SICUREZZA dello stato
// corrente: l'operazione resta reversibile anche se il ripristino era sbagliato.
// Il giorno usato non è necessariamente oggi — se oggi ospita già lo snapshot
// che si sta ripristinando, sovrascriverlo distruggerebbe la sorgente stessa
// (vedi giornoSicurezza in core/admin-db.mjs).
//
// La logica di ripristino vera (transazioni, chunk, guard sui nomi) vive in
// core/admin-db.mjs ed è collaudata con dbLike in test-admin-db.mjs; qui c'è
// solo CLI, conferma e trasporto (d1Client di core/d1-api.mjs).
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { d1Client, D1_NAMES } from '../core/d1-api.mjs';
import { elencoSnapshot, restoreDaSnapshot, restoreDaDump, snapshot, giornoSicurezza, normalizzaSuffisso, TABELLE_DATI } from '../core/admin-db.mjs';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const opt = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };

function help(errore) {
  if (errore) console.error(`❌ ${errore}\n`);
  console.log(`Uso:
  node scripts/d1-restore.mjs [--dev] --list
  node scripts/d1-restore.mjs [--dev] --snapshot 20261213 [--dry-run] [--yes]
  node scripts/d1-restore.mjs [--dev] --dump <percorso.json> [--dry-run] [--yes]

  --list        elenca gli snapshot disponibili con il conteggio righe
  --snapshot D  ripristina lo snapshot del giorno D (YYYYMMDD)
  --dump F      ripristina da un JSON prodotto da dumpJson (Admin → dump)
  --dry-run     solo il piano, nessuna scrittura
  --yes         esegue davvero (OBBLIGATORIO su prod, con conferma al terminale)
  --dev         ambiente sviluppo (default: produzione)`);
}

async function conferma(testo) {
  // Senza terminale (CI, pipe) non si può chiedere: vale il flag --yes.
  if (!process.stdin.isTTY) return true;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const ans = await new Promise((r) => rl.question(`${testo} [s/N] `, r));
    return /^s/i.test(String(ans).trim());
  } finally { rl.close(); }
}

async function main() {
  if (has('--help') || has('-h')) { help(); return; }
  const env = has('--env') ? opt('--env') : has('--dev') ? 'dev' : 'prod';
  if (!['prod', 'dev'].includes(env)) throw new Error(`--env accetta solo prod|dev (ricevuto: ${env})`);
  const yes = has('--yes');
  const dryChiesto = has('--dry-run');
  // Senza --yes NON si scrive mai: il dry-run è il default fail-safe.
  const dryRun = dryChiesto || !yes;

  const modo = has('--list') ? 'list' : opt('--snapshot') ? 'snapshot' : opt('--dump') ? 'dump' : null;
  if (!modo) { help('indica --list, --snapshot <giorno> oppure --dump <file>.'); process.exit(1); }
  if (!D1_NAMES[env]) throw new Error(`ambiente sconosciuto: ${env}`);

  const db = d1Client(env);
  const tag = `[restore:${env}]`;
  const elenco = await elencoSnapshot(db);

  if (modo === 'list') {
    if (!elenco.suffissi.length) { console.log(`${tag} nessuno snapshot presente su ${D1_NAMES[env]}.`); return; }
    console.log(`${tag} snapshot disponibili su ${D1_NAMES[env]}:`);
    for (const s of elenco.suffissi) {
      const tab = elenco.tabelle[s] || [];
      const righe = elenco.righe[s] || {};
      const tot = tab.reduce((n, t) => n + Number(righe[t] || 0), 0);
      console.log(`  ${s}  — ${tab.length}/${TABELLE_DATI.length} tabelle dati (${tot} righe totali)`);
      console.log(`         tabelle: ${tab.map((t) => `${t}=${righe[t]}`).join(', ') || '—'}`);
      console.log(`         store:   ${(elenco.store[s] || []).join(', ') || '—'}`);
    }
    console.log('\nPer ripristinare: node scripts/d1-restore.mjs'
      + (env === 'dev' ? ' --dev' : '') + ` --snapshot <giorno> --dry-run (poi --yes)`);
    return;
  }

  if (env === 'prod') {
    console.warn('\n' + '!'.repeat(72));
    console.warn('!!!  RIPRISTINO SU PRODUZIONE (radar-crm): I DATI VIVI VERRANNO  !!!');
    console.warn('!!!  SOVRASCRITTI. OPERAZIONE IRREVERSIBILE SENZA UNO SNAPSHOT.  !!!');
    console.warn('!'.repeat(72) + '\n');
    if (!yes) {
      console.log(`${tag} su prod serve --yes esplicito. Ora stampo solo il piano.`);
    } else if (!(await conferma(`${tag} confermi il ripristino su PRODUZIONE?`))) {
      console.log(`${tag} annullato dall'operatore.`);
      return;
    }
  } else if (yes && !dryChiesto && !(await conferma(`${tag} ripristino su ${D1_NAMES[env]}: confermi?`))) {
    console.log(`${tag} annullato dall'operatore.`);
    return;
  }

  if (modo === 'dump') {
    const file = opt('--dump');
    if (!fs.existsSync(file)) { console.error(`${tag} file di dump non trovato: ${file}`); process.exit(1); }
    let dump;
    try { dump = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
      // Fail-closed: un dump corrotto non deve azzerare le tabelle vive.
      console.error(`${tag} dump non leggibile (${e.message}): nessuna scrittura eseguita.`);
      process.exit(1);
    }
    if (!dump || typeof dump !== 'object' || !dump.tabelle) {
      console.error(`${tag} il file non è un dump JSON valido (manca "tabelle"): nessuna scrittura eseguita.`);
      process.exit(1);
    }
    console.log(`${tag} dump: ${path.resolve(file)} (generato il ${dump.generatoIl || 'sconosciuto'})`);
    console.log(`${tag} tabelle nel dump: ${Object.keys(dump.tabelle).length}, righe: ${Object.values(dump.tabelle).reduce((n, r) => n + (Array.isArray(r) ? r.length : 0), 0)}`);
    if (!dryRun) await snapshotSicurezza(db, elenco.suffissi, tag);
    const r = await restoreDaDump(db, dump, { dryRun });
    stampaConsuntivo(tag, r.tabelle.map((t) => ({ nome: t.nome, righe: t.righe, note: t.colonne ? `${t.colonne} colonne, ${t.batch} batch` : 'vuota nel dump → svuotata' })), [], r.saltate, dryRun);
    return;
  }

  // modo === 'snapshot'
  const suffisso = normalizzaSuffisso(opt('--snapshot'));
  if (!elenco.suffissi.includes(suffisso)) {
    console.error(`${tag} snapshot ${suffisso} non presente. Disponibili: ${elenco.suffissi.join(', ') || 'nessuno'}`);
    process.exit(1);
  }
  const piano = await restoreDaSnapshot(db, suffisso, { dryRun: true });
  console.log(`${tag} piano di ripristino da ${suffisso}:`);
  for (const t of piano.tabelle) console.log(`    tabella ${t.nome}: ${(elenco.righe[suffisso] || {})[t.nome] ?? t.righe} righe dallo snapshot`);
  for (const s of piano.store) console.log(`    ${s.tipo} store ${s.nome}: ${s.righe} righe`);
  if (piano.mancanti.length) console.log(`    assenti nello snapshot (NON toccati): ${piano.mancanti.join(', ')}`);
  if (dryRun) {
    console.log(`\n${tag} DRY RUN: nessuna scrittura eseguita. Per ripristinare aggiungi --yes${env === 'prod' ? ' (prod: obbligatorio)' : ''}.`);
    return;
  }
  await snapshotSicurezza(db, elenco.suffissi, tag);
  const r = await restoreDaSnapshot(db, suffisso, { dryRun: false });
  stampaConsuntivo(tag,
    r.tabelle.map((t) => ({ nome: t.nome, righe: t.righe, note: 'da ' + t.snapshot })),
    r.store.map((s) => ({ nome: `${s.tipo}:${s.nome}`, righe: s.righe, note: 'store' })),
    r.mancanti, false);
}

// Snapshot di sicurezza dello stato corrente, prima di scrivere.
// Retention enorme di proposito: un restore non deve MAI cancellare snapshot
// vecchi (sono l'unica altra via di ritorno), quindi qui la retention non
// scarta niente.
async function snapshotSicurezza(db, suffissiEsistenti, tag) {
  const ms = giornoSicurezza({ suffissiEsistenti, sorgente: opt('--snapshot'), nowMs: Date.now() });
  if (ms === null) {
    // Fail-closed: senza un giorno libero non posso garantire la reversibilità.
    throw new Error('nessun giorno libero per lo snapshot di sicurezza: ripristino annullato');
  }
  const snap = await snapshot(db, 3650, ms);
  console.log(`${tag} snapshot di SICUREZZA creato: ${snap.suffisso} (${snap.tabelle.length} elementi) — ripristino reversibile`);
  return snap;
}

function stampaConsuntivo(tag, tabelle, store, saltate, dryRun) {
  const prefisso = dryRun ? '[piano] ' : '';
  for (const t of tabelle) console.log(`  ${tag} ${dryRun ? '→' : '✔'} ${prefisso}tabella ${t.nome}: ${t.righe} righe${t.note ? ` (${t.note})` : ''}`);
  for (const s of store) console.log(`  ${tag} ${dryRun ? '→' : '✔'} ${prefisso}${s.nome}: ${s.righe} righe`);
  if (saltate?.length) console.log(`  ${tag} non toccati: ${saltate.join(', ')}`);
  console.log(dryRun
    ? `\n${tag} DRY RUN: nessuna scrittura eseguita.`
    : `\n${tag} ripristino completato.`);
}

main().catch((e) => { console.error(`[restore] fallito: ${String(e?.message || e).slice(0, 800)}`); process.exit(1); });
