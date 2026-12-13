// ---------------------------------------------------------------------------
// Applica le migrazioni a un D1 remoto, con REGISTRO delle già applicate.
//
//   node scripts/d1-migrate.mjs                      → produzione (radar-crm)
//   node scripts/d1-migrate.mjs --dev                → sviluppo   (radar-crm-dev)
//   node scripts/d1-migrate.mjs --env prod|dev       → equivalente esplicito
//   node scripts/d1-migrate.mjs --dry-run            → solo il piano, zero scritture
//   node scripts/d1-migrate.mjs --strict-checksum    → checksum divergente = errore
//
// Perché due trasporti diversi (scelta deliberata):
//   * il CONTENUTO dei file .sql passa da `wrangler d1 execute --file`, come
//     prima: le migrazioni sono SQL multi-statement e --file è l'unico canale
//     che le invia integre (il trasporto REST richiederebbe di spezzarle e di
//     reinventare il parsing di commenti e apici);
//   * il REGISTRO (schema_migrations) passa da `d1Client` di core/d1-api.mjs,
//     coerente col resto del progetto: statement singoli generati dal codice
//     con parametri legati, quindi niente quoting a mano e REST veloce quando
//     c'è CLOUDFLARE_API_TOKEN.
//
// Idempotenza: le ALTER di 0002/0004/0005/0008 NON sono idempotenti. Prima del
// registro l'unico segnale era il messaggio "duplicate column"; ora quel
// controllo resta SOLO come rete di sicurezza per i DB migrati prima di questa
// modifica, e in quel caso la migrazione viene comunque registrata (backfill).
// Le altre (CREATE IF NOT EXISTS, UPDATE/DELETE convergenti) possono essere
// rieseguite senza danno e al primo passaggio finiscono nel registro.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { d1Client, ACCOUNT_ID, D1_NAMES } from '../core/d1-api.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MIG_DIR = path.join(ROOT, 'migrations');
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
export const REGISTRO = '0000_schema_migrations.sql';
const FILE_RE = /^\d{4}_.*\.sql$/;

// --------------------------------------------------------------------- pure
// Checksum del CONTENUTO, non dei byte grezzi: i file sono versionati su
// Windows e un checkout con a capo diversi non deve far sembrare modificata
// una migrazione già applicata.
export function checksumSql(testo) {
  const norm = String(testo ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex');
}

// Elenco ordinato delle migrazioni presenti su disco, col checksum di ognuna.
export function elencoMigrazioni(dir = MIG_DIR) {
  let nomi;
  try { nomi = fs.readdirSync(dir); } catch { return []; }
  return nomi
    .filter((f) => FILE_RE.test(f))
    .sort()
    .map((nome) => ({ nome, file: path.join(dir, nome), checksum: checksumSql(fs.readFileSync(path.join(dir, nome), 'utf8')) }));
}

// Cuore testabile: decide COSA applicare senza toccare il database.
//   disponibili  → [{nome, file, checksum}] (elencoMigrazioni)
//   giaApplicate → [{nome, checksum}] righe di schema_migrations
//                  (checksum null = backfill registrato prima del checksum)
// Ritorna { daApplicare, saltate, checksumDiversi }; ogni voce di daApplicare
// conserva il campo `file`, che è ciò che eseguiFile passa a wrangler --file.
export function pianoMigrazioni(disponibili = [], giaApplicate = []) {
  const registro = new Map();
  for (const r of giaApplicate || []) {
    if (!r || !r.nome) continue;
    registro.set(String(r.nome), r.checksum == null ? null : String(r.checksum));
  }
  const daApplicare = [];
  const saltate = [];
  const checksumDiversi = [];
  for (const m of disponibili || []) {
    if (!registro.has(m.nome)) { daApplicare.push({ nome: m.nome, file: m.file, checksum: m.checksum }); continue; }
    saltate.push(m.nome);
    const registrato = registro.get(m.nome);
    if (registrato !== null && m.checksum && registrato !== m.checksum) {
      checksumDiversi.push({ nome: m.nome, registrato, attuale: m.checksum });
    }
  }
  return { daApplicare, saltate, checksumDiversi };
}

// ------------------------------------------------------------------ registro
// null = la tabella non esiste ancora (DB mai migrato col registro);
// []   = esiste ed è vuota. La distinzione serve al --dry-run, che non scrive.
export async function leggiRegistro(db) {
  try {
    const r = await db.prepare('SELECT nome, checksum FROM schema_migrations ORDER BY nome').bind().all();
    return (r?.results || []).map((x) => ({ nome: String(x.nome), checksum: x.checksum == null ? null : String(x.checksum) }));
  } catch (e) {
    const msg = `${e?.message || e}`;
    if (/no such table|doesn't exist|does not exist/i.test(msg)) return null;
    throw e;
  }
}

export async function registraMigrazione(db, nome, checksum) {
  const ora = new Date().toISOString();
  await db.prepare(
    `INSERT INTO schema_migrations (nome, applicata_il, checksum) VALUES (?, ?, ?)
     ON CONFLICT(nome) DO UPDATE SET applicata_il = excluded.applicata_il, checksum = excluded.checksum`,
  ).bind(nome, ora, checksum ?? null).run();
  return ora;
}

// Esegue UN file di migrazione via wrangler. Ritorna 'ok' | 'duplicate'.
function eseguiFile(dbName, file, log) {
  try {
    // stdio pipe (non inherit): l'errore "duplicate column" va riconosciuto
    // dall'output, che con inherit non arriva al catch.
    execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', dbName, '--remote', '--file', file], {
      cwd: ROOT, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024,
    });
    return 'ok';
  } catch (e) {
    const out = `${e?.stdout || ''}${e?.stderr || ''}${e?.message || ''}`;
    if (/duplicate column name/i.test(out)) return 'duplicate';
    log(out);
    throw e;
  }
}

// ----------------------------------------------------------------------- CLI
export function parseArgv(argv) {
  const a = (argv || []).slice(2);
  const flag = (n) => a.includes(n);
  const val = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
  let env = 'prod'; // default storico: senza flag si migra la produzione
  if (flag('--dev')) env = 'dev';
  const envArg = val('--env');
  if (envArg) {
    if (!['prod', 'dev'].includes(envArg)) throw new Error(`--env accetta solo prod|dev (ricevuto: ${envArg})`);
    env = envArg;
  }
  return { env, dryRun: flag('--dry-run'), strictChecksum: flag('--strict-checksum') };
}

async function main() {
  const { env, dryRun, strictChecksum } = parseArgv(process.argv);
  // d1-api lo imposta per il proprio canale CLI; qui serve anche al execFileSync
  // diretto usato per i file .sql.
  process.env.CLOUDFLARE_ACCOUNT_ID = ACCOUNT_ID;
  const dbName = D1_NAMES[env];
  const tag = `[migrate:${env}]`;
  const log = (m) => console.log(m);

  const disponibili = elencoMigrazioni();
  if (!disponibili.length) { console.error(`${tag} nessuna migrazione trovata in ${MIG_DIR}`); process.exit(1); }
  const migRegistro = disponibili.find((m) => m.nome === REGISTRO);
  if (!migRegistro) { console.error(`${tag} manca ${REGISTRO}: il registro delle migrazioni non può essere creato`); process.exit(1); }

  const db = d1Client(env);
  let registro = await leggiRegistro(db);
  const registroNuovo = registro === null;
  if (registro === null) registro = [];

  // La 0000 va SEMPRE eseguita: garantisce l'esistenza della tabella del
  // registro ed è idempotente (CREATE TABLE IF NOT EXISTS).
  if (dryRun) {
    log(`${tag} DRY RUN su ${dbName} — nessuna scrittura eseguita.`);
    log(registroNuovo
      ? `${tag}   tabella schema_migrations ASSENTE → verrebbe creata con ${REGISTRO}`
      : `${tag}   registro presente: ${registro.length} migrazioni già registrate`);
  } else {
    if (registroNuovo) log(`${tag} registro assente: applico ${REGISTRO}…`);
    eseguiFile(dbName, migRegistro.file, log);
    if (registroNuovo) await registraMigrazione(db, migRegistro.nome, migRegistro.checksum);
    registro = (await leggiRegistro(db)) || [];
  }

  // La 0000 è già gestita sopra: il piano riguarda solo le altre.
  const piano = pianoMigrazioni(disponibili.filter((m) => m.nome !== REGISTRO), registro);

  for (const s of piano.saltate) log(`${tag} già applicata, salto: ${s}`);

  if (piano.checksumDiversi.length) {
    for (const c of piano.checksumDiversi) {
      console.warn(`${tag} ⚠ ${c.nome} è stata MODIFICATA dopo l'applicazione\n`
        + `         checksum registrato ${c.registrato.slice(0, 12)}… ≠ attuale ${c.attuale.slice(0, 12)}…\n`
        + `         Il DB NON riceverà la modifica: una migrazione applicata non si riesegue.`);
    }
    if (strictChecksum) { console.error(`${tag} --strict-checksum: mi fermo.`); process.exit(1); }
  }

  if (!piano.daApplicare.length) { log(`${tag} nessuna migrazione da applicare su ${dbName}.`); return; }

  if (dryRun) {
    log(`${tag} verrebbero applicate ${piano.daApplicare.length} migrazioni:`);
    for (const m of piano.daApplicare) log(`${tag}   → ${m.nome} (${(m.checksum || '').slice(0, 12)}…)`);
    return;
  }

  for (const m of piano.daApplicare) {
    const esito = eseguiFile(dbName, m.file, log);
    if (esito === 'duplicate') {
      // Rete di sicurezza: DB migrato PRIMA dell'introduzione del registro.
      // La struttura c'è già, quindi la registrazione è un backfill e non una
      // applicazione: va detto a voce alta nel log.
      await registraMigrazione(db, m.nome, m.checksum);
      log(`${tag} backfill: ${m.nome} era già applicata (duplicate column) → registrata nel registro`);
      continue;
    }
    await registraMigrazione(db, m.nome, m.checksum);
    log(`${tag} ok ${m.nome}`);
  }
  log(`Migrazioni completate su ${dbName} (${piano.daApplicare.length} applicate, ${piano.saltate.length} saltate).`);
}

// Importabile dai test senza eseguire nulla sul DB remoto.
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((e) => { console.error(`[migrate] fallito: ${String(e?.message || e).slice(0, 500)}`); process.exit(1); });
}
