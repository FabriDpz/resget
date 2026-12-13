// ---------------------------------------------------------------------------
// Collaudo delle parti PURE di scripts/d1-migrate.mjs: piano di applicazione,
// checksum, lettura/scrittura del registro (su node:sqlite in memoria, mai sul
// D1 remoto) e parsing degli argomenti.
//
//   node test-d1-migrate.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import {
  REGISTRO, checksumSql, elencoMigrazioni, pianoMigrazioni,
  leggiRegistro, registraMigrazione, parseArgv,
} from './scripts/d1-migrate.mjs';

let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
};

const MIG = (nome, checksum = null) => ({ nome, file: '/mig/' + nome, checksum });
// DB in memoria con SOLO la tabella del registro (la 0000 reale).
function dbRegistro() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('./migrations/0000_schema_migrations.sql', import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}
function dbSenzaRegistro() {
  return { db: dbLike(new DatabaseSync(':memory:')) };
}

console.log('checksumSql');
await test('stesso contenuto con a capo diversi → stesso checksum', async () => {
  const a = checksumSql('CREATE TABLE t (a TEXT);\n');
  const b = checksumSql('CREATE TABLE t (a TEXT);\r\n');
  const c = checksumSql('CREATE TABLE t (a TEXT);   \n\n  ');
  if (a !== b || a !== c) throw new Error('checksum sensibile a CRLF/spazi finali');
  if (!/^[0-9a-f]{64}$/.test(a)) throw new Error('non è uno sha256 esadecimale: ' + a);
});
await test('contenuto diverso → checksum diverso', async () => {
  if (checksumSql('ALTER TABLE marks ADD COLUMN a TEXT;') === checksumSql('ALTER TABLE marks ADD COLUMN b TEXT;')) {
    throw new Error('collisione su contenuti diversi');
  }
});
await test('checksumSql tollera null/undefined', async () => {
  if (checksumSql(null) !== checksumSql('')) throw new Error('null non normalizzato a stringa vuota');
});

console.log('elencoMigrazioni');
await test('elenca solo NNNN_*.sql, ordinate, col checksum', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'radar-mig-'));
  try {
    writeFileSync(join(dir, '0002_b.sql'), 'SELECT 2;');
    writeFileSync(join(dir, '0001_a.sql'), 'SELECT 1;');
    writeFileSync(join(dir, '0010_c.sql'), 'SELECT 10;');
    writeFileSync(join(dir, 'README.md'), 'da ignorare');
    writeFileSync(join(dir, 'notes.sql'), 'senza prefisso numerico');
    writeFileSync(join(dir, '12_troppo_corto.sql'), 'prefisso non a 4 cifre');
    const e = elencoMigrazioni(dir);
    if (JSON.stringify(e.map((m) => m.nome)) !== JSON.stringify(['0001_a.sql', '0002_b.sql', '0010_c.sql'])) {
      throw new Error('elenco errato: ' + JSON.stringify(e.map((m) => m.nome)));
    }
    for (const m of e) {
      if (m.file !== join(dir, m.nome)) throw new Error('percorso sbagliato: ' + m.file);
      if (!/^[0-9a-f]{64}$/.test(m.checksum)) throw new Error('checksum mancante per ' + m.nome);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
await test('directory inesistente → elenco vuoto (non eccezione)', async () => {
  const e = elencoMigrazioni(join(tmpdir(), 'radar-dir-che-non-esiste-xyz'));
  if (!Array.isArray(e) || e.length !== 0) throw new Error('atteso [], got ' + JSON.stringify(e));
});
await test('le migrazioni reali contengono il registro e sono ordinate', async () => {
  const e = elencoMigrazioni();
  if (!e.length) throw new Error('nessuna migrazione trovata nella repo');
  if (!e.some((m) => m.nome === REGISTRO)) throw new Error('manca ' + REGISTRO);
  if (e[0].nome !== REGISTRO) throw new Error('il registro non è primo in ordine: ' + e[0].nome);
  const nomi = e.map((m) => m.nome);
  if (JSON.stringify(nomi) !== JSON.stringify([...nomi].sort())) throw new Error('elenco non ordinato');
});

console.log('pianoMigrazioni');
await test('registro vuoto → tutte da applicare, nessuna saltata', async () => {
  const p = pianoMigrazioni([MIG('0001_a.sql', 'aa'), MIG('0002_b.sql', 'bb')], []);
  if (p.daApplicare.length !== 2) throw new Error('attese 2 da applicare');
  if (p.saltate.length || p.checksumDiversi.length) throw new Error('saltate/checksum inattesi');
  if (p.daApplicare[0].checksum !== 'aa') throw new Error('checksum perso nel piano');
});
await test('il piano CONSERVA il campo file di ogni migrazione da applicare (regressione --file undefined)', async () => {
  const p = pianoMigrazioni([MIG('0001_a.sql', 'aa'), MIG('0002_b.sql', 'bb')], [{ nome: '0001_a.sql', checksum: 'aa' }]);
  if (p.daApplicare.length !== 1 || p.daApplicare[0].nome !== '0002_b.sql') throw new Error('piano errato: ' + JSON.stringify(p.daApplicare));
  if (p.daApplicare[0].file !== '/mig/0002_b.sql') {
    throw new Error('campo file perso nel piano (eseguiFile passerebbe --file undefined): ' + JSON.stringify(p.daApplicare[0]));
  }
});
await test('migrazioni già registrate → saltate e in ordine', async () => {
  const disp = [MIG('0001_a.sql', 'aa'), MIG('0002_b.sql', 'bb'), MIG('0003_c.sql', 'cc')];
  const reg = [{ nome: '0002_b.sql', checksum: 'bb' }, { nome: '0001_a.sql', checksum: 'aa' }];
  const p = pianoMigrazioni(disp, reg);
  if (JSON.stringify(p.daApplicare.map((m) => m.nome)) !== JSON.stringify(['0003_c.sql'])) {
    throw new Error('piano errato: ' + JSON.stringify(p.daApplicare));
  }
  if (JSON.stringify(p.saltate) !== JSON.stringify(['0001_a.sql', '0002_b.sql'])) {
    throw new Error('saltate errate: ' + JSON.stringify(p.saltate));
  }
  if (p.checksumDiversi.length) throw new Error('checksum segnalato nonostante coincidano');
});
await test('checksum divergente su migrazione applicata → segnalato, non rieseguito', async () => {
  const p = pianoMigrazioni([MIG('0001_a.sql', 'nuovo')], [{ nome: '0001_a.sql', checksum: 'vecchio' }]);
  if (p.daApplicare.length) throw new Error('una migrazione applicata NON deve essere rieseguita');
  if (p.checksumDiversi.length !== 1) throw new Error('divergenza non segnalata');
  if (p.checksumDiversi[0].registrato !== 'vecchio' || p.checksumDiversi[0].attuale !== 'nuovo') {
    throw new Error('dettaglio divergenza errato: ' + JSON.stringify(p.checksumDiversi[0]));
  }
  if (!p.saltate.includes('0001_a.sql')) throw new Error('deve comunque risultare saltata');
});
await test('riga di BACKFILL (checksum null) → saltata senza falso allarme', async () => {
  const p = pianoMigrazioni([MIG('0004_d.sql', 'aa')], [{ nome: '0004_d.sql', checksum: null }]);
  if (p.daApplicare.length) throw new Error('il backfill non deve essere rieseguito');
  if (p.checksumDiversi.length) throw new Error('falso allarme sul backfill senza checksum');
  if (!p.saltate.includes('0004_d.sql')) throw new Error('backfill non saltato');
});
await test('righe di registro malformate ignorate, input assenti tollerati', async () => {
  const p = pianoMigrazioni([MIG('0001_a.sql', 'aa')], [null, {}, { nome: '' }, undefined]);
  if (p.daApplicare.length !== 1) throw new Error('righe spurie hanno inquinato il piano');
  const vuoto = pianoMigrazioni();
  if (vuoto.daApplicare.length || vuoto.saltate.length || vuoto.checksumDiversi.length) throw new Error('default non vuoti');
  const soloRegistro = pianoMigrazioni([], [{ nome: '0001_a.sql', checksum: 'aa' }]);
  if (soloRegistro.saltate.length) throw new Error('saltate anche se non presente su disco');
});

console.log('registro su dbLike (nessun accesso remoto)');
await test('leggiRegistro → null se la tabella non esiste, [] se esiste ed è vuota', async () => {
  const { db } = dbSenzaRegistro();
  if ((await leggiRegistro(db)) !== null) throw new Error('atteso null su tabella assente');
  const { db: db2 } = dbRegistro();
  const vuoto = await leggiRegistro(db2);
  if (!Array.isArray(vuoto) || vuoto.length !== 0) throw new Error('atteso [] su registro vuoto, got ' + JSON.stringify(vuoto));
});
await test('registraMigrazione scrive nome, data ISO e checksum; rilettura coerente', async () => {
  const { db } = dbRegistro();
  const ora = await registraMigrazione(db, '0001_a.sql', 'aa11');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(ora)) throw new Error('timestamp non ISO: ' + ora);
  const reg = await leggiRegistro(db);
  if (reg.length !== 1 || reg[0].nome !== '0001_a.sql' || reg[0].checksum !== 'aa11') {
    throw new Error('rilettura incoerente: ' + JSON.stringify(reg));
  }
});
await test('registraMigrazione è idempotente (upsert) e accetta checksum null', async () => {
  const { db } = dbRegistro();
  await registraMigrazione(db, '0004_d.sql', 'aa');
  await registraMigrazione(db, '0004_d.sql', 'bb');
  let reg = await leggiRegistro(db);
  if (reg.length !== 1 || reg[0].checksum !== 'bb') throw new Error('upsert fallito: ' + JSON.stringify(reg));
  await registraMigrazione(db, '0005_e.sql', null);
  reg = await leggiRegistro(db);
  if (reg.find((r) => r.nome === '0005_e.sql').checksum !== null) throw new Error('checksum null non conservato');
});
await test('ciclo completo: registro → piano → applicazione → backfill', async () => {
  const { db } = dbRegistro();
  const disponibili = [MIG('0001_a.sql', 'aa'), MIG('0002_b.sql', 'bb'), MIG('0003_c.sql', 'cc')];

  // Primo giro: tutto da applicare.
  let piano = pianoMigrazioni(disponibili, (await leggiRegistro(db)) || []);
  if (piano.daApplicare.length !== 3) throw new Error('primo giro: attese 3 da applicare');
  for (const m of piano.daApplicare) await registraMigrazione(db, m.nome, m.checksum);

  // Secondo giro: niente da fare.
  piano = pianoMigrazioni(disponibili, await leggiRegistro(db));
  if (piano.daApplicare.length || piano.saltate.length !== 3) throw new Error('secondo giro errato: ' + JSON.stringify(piano));

  // Backfill: una migrazione già nel DB ma non nel registro (duplicate column).
  const conNuova = [...disponibili, MIG('0004_d.sql', 'dd')];
  piano = pianoMigrazioni(conNuova, await leggiRegistro(db));
  if (JSON.stringify(piano.daApplicare.map((m) => m.nome)) !== JSON.stringify(['0004_d.sql'])) {
    throw new Error('backfill: piano errato ' + JSON.stringify(piano.daApplicare));
  }
  await registraMigrazione(db, '0004_d.sql', 'dd');
  piano = pianoMigrazioni(conNuova, await leggiRegistro(db));
  if (piano.daApplicare.length || piano.checksumDiversi.length) throw new Error('backfill non stabilizzato');
});

console.log('parseArgv');
await test('default storico: prod, nessuna opzione', async () => {
  const a = parseArgv(['node', 'scripts/d1-migrate.mjs']);
  if (a.env !== 'prod' || a.dryRun || a.strictChecksum) throw new Error('default errati: ' + JSON.stringify(a));
});
await test('--dev (compatibilità) e --env prod|dev', async () => {
  if (parseArgv(['node', 'x', '--dev']).env !== 'dev') throw new Error('--dev non riconosciuto');
  if (parseArgv(['node', 'x', '--env', 'dev']).env !== 'dev') throw new Error('--env dev non riconosciuto');
  if (parseArgv(['node', 'x', '--env', 'prod']).env !== 'prod') throw new Error('--env prod non riconosciuto');
  if (parseArgv(['node', 'x', '--dry-run', '--dev']).env !== 'dev') throw new Error('combinazione flag errata');
});
await test('--env con valore sconosciuto → errore (fail-closed)', async () => {
  let lanciato = false;
  try { parseArgv(['node', 'x', '--env', 'boh']); } catch { lanciato = true; }
  if (!lanciato) throw new Error('--env boh accettato');
});
await test('--dry-run e --strict-checksum sono indipendenti', async () => {
  const a = parseArgv(['node', 'x', '--dev', '--dry-run']);
  if (!a.dryRun || a.strictChecksum) throw new Error('flag letti male: ' + JSON.stringify(a));
  const b = parseArgv(['node', 'x', '--strict-checksum']);
  if (b.dryRun || !b.strictChecksum) throw new Error('flag letti male: ' + JSON.stringify(b));
});

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);
