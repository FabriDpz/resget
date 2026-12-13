// ---------------------------------------------------------------------------
// Collaudo delle guardie di scripts/deploy.mjs e scripts/dev.mjs sullo scambio
// di wrangler.toml (D37). Nasce da un incidente reale del 13/12: partendo dal
// toml già DEV, `deploy:dev` scriveva la configurazione DEV dentro
// wrangler.prod.toml; il successivo `npm run deploy` la "ripristinava" e
// pubblicava la PRODUZIONE sul progetto Pages radar-flip-dev.
//
// OFFLINE e isolato: gli script vengono copiati in una cartella temporanea
// (ROOT = dirname(dirname(script))), con build e wrangler sostituiti da stub
// che non fanno rete. Il repo reale non viene mai toccato.
//
//   node test-deploy-guard.mjs
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

let ok = 0, ko = 0;
const check = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  OK   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};

const TOML_PROD = [
  '# produzione',
  'name = "radar-flip"',
  'pages_build_output_dir = "dist-cf"',
  '',
  '[[d1_databases]]',
  'binding = "CRM_DB"',
  'database_name = "radar-crm"',
  'database_id = "66eb08be"',
  '',
].join('\n');
const TOML_DEV = [
  '# sviluppo',
  'name = "radar-flip-dev"',
  'pages_build_output_dir = "dist-cf"',
  '',
  '[[d1_databases]]',
  'binding = "CRM_DB"',
  'database_name = "radar-crm-dev"',
  'database_id = "ec919642"',
  'remote = true',
  '',
].join('\n');

// Un "repo" usa-e-getta: script reali, build/wrangler finti. Lo stub di wrangler
// registra il toml che ha visto al momento del deploy, così il test può
// verificare QUALE progetto sarebbe stato pubblicato.
const sandbox = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resget-deploy-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'node_modules', 'wrangler', 'bin'), { recursive: true });
  for (const f of ['deploy.mjs', 'dev.mjs']) {
    fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(dir, 'scripts', f));
  }
  fs.copyFileSync(path.join(ROOT, 'wrangler.dev.toml'), path.join(dir, 'wrangler.dev.toml'));
  fs.writeFileSync(path.join(dir, 'scripts', 'build-cf.mjs'), '// stub: nessuna build nel collaudo\n');
  fs.writeFileSync(path.join(dir, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), [
    "const fs = require('node:fs');",
    "const toml = fs.readFileSync('wrangler.toml', 'utf8');",
    "const nome = (toml.match(/^name\\s*=\\s*\"(.+)\"/m) || [])[1] || '?';",
    "fs.writeFileSync('stub-visto.txt', nome);",
    '',
  ].join('\n'));
  return dir;
};

const run = (dir, script, args = []) => {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts', script), ...args], {
    cwd: dir, encoding: 'utf8',
  });
  return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}` };
};
const read = (dir, f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null);
const nomeVisto = (dir) => read(dir, 'stub-visto.txt');
const cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true });

console.log('— deploy di produzione: si ferma se il toml è DEV e il backup non è la produzione —');
{
  const dir = sandbox();
  fs.writeFileSync(path.join(dir, 'wrangler.toml'), TOML_DEV);

  const a = run(dir, 'deploy.mjs');
  check('toml DEV senza backup → exit 1', a.code === 1, `exit=${a.code}`);
  check('toml DEV senza backup → messaggio di annullamento', /deploy annullato per sicurezza/.test(a.out), a.out.trim());
  check('toml DEV senza backup → non pubblica nulla', nomeVisto(dir) === null);

  fs.writeFileSync(path.join(dir, 'wrangler.prod.toml'), TOML_DEV);
  const b = run(dir, 'deploy.mjs');
  check('toml DEV + backup DEV (incidente 13/12) → exit 1', b.code === 1, `exit=${b.code}`);
  check('toml DEV + backup DEV → non pubblica su radar-flip-dev', nomeVisto(dir) === null);
  check('toml DEV + backup DEV → il backup dev non viene promosso a produzione',
    /radar-crm-dev/.test(read(dir, 'wrangler.toml')), read(dir, 'wrangler.toml'));

  fs.writeFileSync(path.join(dir, 'wrangler.prod.toml'), TOML_PROD);
  const c = run(dir, 'deploy.mjs');
  check('toml DEV + backup produzione valido → ripara e deploya', c.code === 0, `exit=${c.code} ${c.out.trim()}`);
  check('toml DEV + backup produzione valido → pubblica radar-flip', nomeVisto(dir) === 'radar-flip', String(nomeVisto(dir)));
  check('toml DEV + backup produzione valido → wrangler.toml torna produzione',
    /database_name\s*=\s*"radar-crm"/.test(read(dir, 'wrangler.toml')));
  check('toml DEV + backup produzione valido → backup rimosso', read(dir, 'wrangler.prod.toml') === null);
  cleanup(dir);
}

console.log('— deploy:dev: non degradare il backup di produzione —');
{
  const dir = sandbox();
  fs.writeFileSync(path.join(dir, 'wrangler.toml'), TOML_PROD);

  const a = run(dir, 'deploy.mjs', ['--dev']);
  check('partendo dalla produzione → exit 0', a.code === 0, `exit=${a.code} ${a.out.trim()}`);
  check('deploy:dev → il worker vede radar-flip-dev', nomeVisto(dir) === 'radar-flip-dev', String(nomeVisto(dir)));
  check('deploy:dev → wrangler.toml ripristinato in produzione',
    /database_name\s*=\s*"radar-crm"/.test(read(dir, 'wrangler.toml')));
  check('deploy:dev → backup rimosso a fine corsa', read(dir, 'wrangler.prod.toml') === null);

  fs.writeFileSync(path.join(dir, 'wrangler.toml'), TOML_DEV);
  fs.writeFileSync(path.join(dir, 'wrangler.prod.toml'), TOML_PROD);
  fs.rmSync(path.join(dir, 'stub-visto.txt'), { force: true });
  const b = run(dir, 'deploy.mjs', ['--dev']);
  check('toml già DEV + backup produzione → il backup resta la produzione',
    /database_name\s*=\s*"radar-crm"/.test(read(dir, 'wrangler.prod.toml') || ''), read(dir, 'wrangler.prod.toml'));
  check('toml già DEV + backup produzione → deploya comunque su dev', nomeVisto(dir) === 'radar-flip-dev', String(nomeVisto(dir)));
  check('toml già DEV + backup produzione → exit 0', b.code === 0, `exit=${b.code}`);
  cleanup(dir);
}

console.log('— npm run dev: stesso divieto sul backup degradato —');
{
  const dir = sandbox();
  fs.writeFileSync(path.join(dir, 'wrangler.toml'), TOML_DEV);
  fs.writeFileSync(path.join(dir, 'wrangler.prod.toml'), TOML_DEV);
  const a = run(dir, 'dev.mjs', ['--skip-build']);
  check('toml DEV + backup DEV → exit 1', a.code === 1, `exit=${a.code}`);
  check('toml DEV + backup DEV → messaggio di stop', /impossibile ripristinare in sicurezza/.test(a.out), a.out.trim());
  cleanup(dir);
}

console.log(ko === 0 ? `\n${ok} OK — guardie deploy/dev verdi.` : `\n${ok} OK, ${ko} FAIL`);
if (ko > 0) process.exit(1);