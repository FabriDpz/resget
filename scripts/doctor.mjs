// Local diagnostics only: never contacts Cloudflare or prints configuration values.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const MIN_NODE = '22.12.0';
const atLeast = (version, minimum) => {
  const a = version.replace(/^v/, '').split('.').map(Number), b = minimum.split('.').map(Number);
  if (a.length !== 3 || a.some((n) => !Number.isInteger(n) || n < 0)) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

export function inspectProject({ root = ROOT, env = process.env, nodeVersion = process.versions.node } = {}) {
  const findings = [];
  const add = (level, component, message) => findings.push({ level, component, message });
  add(atLeast(nodeVersion, MIN_NODE) ? 'OK' : 'ERROR', 'Node', `Richiesto Node >= ${MIN_NODE}.`);
  function read(relative, missingLevel = 'ERROR') {
    try { return fs.readFileSync(path.join(root, relative), 'utf8').replace(/^\uFEFF/, ''); }
    catch (e) { add(missingLevel, relative, e.code === 'ENOENT' ? 'File assente.' : 'File non leggibile.'); return null; }
  }
  function envFile(relative) {
    const text = read(relative, 'WARN');
    if (text === null) return {};
    try { return parseEnv(text); }
    catch { add('ERROR', relative, 'Formato non valido; controllare il file localmente.'); return {}; }
  }
  const local = envFile('.env'), secrets = envFile('.dev.vars');
  const runtime = { ...local, ...env };
  for (const [key, fallback, description] of [
    ['RADAR_ENV', 'prod', 'Dati umani'], ['RADAR_REGISTRY_ENV', 'dev', 'Registri macchina'],
  ]) {
    const value = runtime[key] || fallback;
    add(['prod', 'dev'].includes(value) ? 'OK' : 'ERROR', key,
      ['prod', 'dev'].includes(value) ? `${description}: ${value}.` : 'Valore non valido: usare prod oppure dev.');
  }
  add(runtime.CLOUDFLARE_API_TOKEN ? 'OK' : 'WARN', 'Cloudflare', runtime.CLOUDFLARE_API_TOKEN
    ? 'Token configurato; validita remota non verificata.' : 'Token assente: serve una sessione Wrangler OAuth per D1/deploy.');
  const worker = { ...secrets, ...env };
  add(worker.CHAT_PASSWORD ? 'OK' : 'ERROR', 'Login locale', worker.CHAT_PASSWORD ? 'Password configurata.' : 'Impostare CHAT_PASSWORD in .dev.vars.');
  if (!worker.ADMIN_PASSWORD) add('WARN', 'Admin locale', 'ADMIN_PASSWORD assente: accesso Admin disabilitato.');
  else add(worker.ADMIN_PASSWORD === worker.CHAT_PASSWORD ? 'ERROR' : 'OK', 'Admin locale', worker.ADMIN_PASSWORD === worker.CHAT_PASSWORD
    ? 'ADMIN_PASSWORD deve essere diversa da CHAT_PASSWORD.' : 'Password Admin distinta.');
  add(worker.AI_API_KEY ? 'OK' : 'WARN', 'Chat AI locale', worker.AI_API_KEY ? 'Chiave configurata; validita remota non verificata.' : 'AI_API_KEY assente: chat AI non configurata.');
  const databases = [];
  for (const [file, name] of [['wrangler.toml', 'radar-crm'], ['wrangler.dev.toml', 'radar-crm-dev']]) {
    const text = read(file);
    if (text === null) continue;
    const clean = text.split(/\r?\n/).map((line) => line.replace(/#.*$/, '')).join('\n');
    const blocks = [...clean.matchAll(/\[\[d1_databases\]\]([^]*?)(?=\n\s*\[|$)/g)].map((m) => m[1]);
    const field = (block, key) => block.match(new RegExp('^\\s*'+key+'\\s*=\\s*["\x27]([^"\x27]+)["\x27]\\s*$', 'm'))?.[1];
    const db = blocks.filter((b) => field(b, 'binding') === 'CRM_DB');
    const id = db.length === 1 ? field(db[0], 'database_id') : '';
    const valid = db.length === 1 && field(db[0], 'database_name') === name && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id || '');
    if (valid) databases.push(id);
    add(valid ? 'OK' : 'ERROR', file, valid ? 'Binding CRM_DB e database configurati.' : `Atteso un solo binding CRM_DB con database ${name} e ID UUID valido.`);
  }
  if (databases.length === 2 && databases[0] === databases[1]) add('ERROR', 'D1', 'Produzione e sviluppo puntano allo stesso database.');
  const pkgText = read('package.json');
  if (pkgText !== null) {
    try {
      const pkg = JSON.parse(pkgText), require = createRequire(path.join(root, 'package.json'));
      for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
        let installed = true;
        try { require.resolve(name); } catch { installed = false; }
        add(installed ? 'OK' : 'ERROR', `Dipendenza ${name}`, installed ? 'Disponibile.' : 'Non disponibile: eseguire npm ci.');
      }
    } catch { add('ERROR', 'package.json', 'File JSON non valido.'); }
  }
  try {
    const names = fs.readdirSync(path.join(root, 'migrations')).filter((f) => /^\d{4}_.+\.sql$/.test(f));
    const unique = new Set(names.map((f) => f.slice(0, 4)));
    add(names.length > 0 && unique.size === names.length ? 'OK' : 'ERROR', 'Migrazioni',
      names.length > 0 && unique.size === names.length ? `${names.length} file SQL, numerazione univoca. Schema remoto non verificato.` : 'File SQL assenti o numerazione duplicata.');
  } catch { add('ERROR', 'Migrazioni', 'Directory migrations non leggibile.'); }
  return findings;
}

export async function main() {
  const findings = inspectProject();
  try { const { DatabaseSync } = await import('node:sqlite'); const db = new DatabaseSync(':memory:'); db.close(); findings.push({ level: 'OK', component: 'SQLite', message: 'DatabaseSync disponibile.' }); }
  catch { findings.push({ level: 'ERROR', component: 'SQLite', message: 'node:sqlite DatabaseSync non disponibile nel runtime.' }); }
  for (const f of findings) console.log(`[${f.level}] ${f.component}: ${f.message}`);
  const errors = findings.filter((f) => f.level === 'ERROR').length;
  const warnings = findings.filter((f) => f.level === 'WARN').length;
  console.log(`\n${errors} errori, ${warnings} avvisi. Controllo locale: nessuna richiesta remota.`);
  return errors ? 1 : 0;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
