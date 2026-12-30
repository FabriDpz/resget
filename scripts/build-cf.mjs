// ---------------------------------------------------------------------------
// Prepara il bundle per Cloudflare Pages (produzione remota):
//   1. node build-site.mjs             → site/ (dati + UI, sorgente unico)
//   2. statici                         → dist-cf/
//   3. data.mjs (root)                 → modulo ES dei dati per il Worker
//      (data.js assegna window.RADAR_DATA, che nel runtime Worker non esiste)
//   4. wrangler pages functions build  → dist-cf/_worker.js: functions/ + core/
//      senza incorporare il catalogo: le API lo caricano da env.ASSETS
//   5. routes custom                   → dist-cf/_routes.json: include ["/*"],
//      TUTTO passa dal Worker (gate password sull'intero sito, non solo /api/*);
//      gli asset arrivano via next() → env.ASSETS dopo il controllo del cookie
//
// Uso: npm run build:cf (solo bundle). Deploy completo: npm run deploy.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import { writeCatalogAssets } from '../core/catalog-assets.mjs';
import { parseSiteData, assertValidSiteData, formatSiteValidation } from '../core/site-validation.mjs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SITE = path.join(ROOT, 'site');
const OUT = path.join(ROOT, 'dist-cf');

const argv = process.argv.slice(2);
if (!argv.includes('--skip-build')) {
  execFileSync(process.execPath, [path.join(ROOT, 'build-site.mjs')], { stdio: 'inherit', cwd: ROOT });
}

if (!fs.existsSync(path.join(SITE, 'data.js'))) {
  console.error('site/data.js mancante: esegui prima node build-site.mjs');
  process.exit(1);
}

// Valida anche con --skip-build, PRIMA di toccare il bundle precedente.
const txt = fs.readFileSync(path.join(SITE, 'data.js'), 'utf8');
const payload = parseSiteData(txt);
console.log(formatSiteValidation(assertValidSiteData(payload)));
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// Modulo legacy per script locali; il Worker usa il catalogo da env.ASSETS.
fs.writeFileSync(path.join(ROOT, 'data.mjs'), 'export const RADAR_DATA = ' + JSON.stringify(payload).replace(/</g, '\\u003c') + ';\n');

// data.js serve alla build locale e può superare i 25 MiB di Pages.
// In produzione writeCatalogAssets collega index.html al catalogo compatto.
for (const f of fs.readdirSync(SITE)) {
  if (f === 'data.js') continue;
  const src = path.join(SITE, f);
  if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(OUT, f));
}
// Also upgrades older site/ output when --skip-build is used.
writeCatalogAssets(OUT, payload);

// Compila functions/ e core/ in un unico modulo ES, senza incorporare i dati.
// --outdir produce un modulo piano (index.js); --outfile produrrebbe un
// multipart non eseguibile da pages dev. wrangler via node diretto: niente
// shell/npx (EINVAL su Windows con .cmd).
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const FN_TMP = path.join(ROOT, 'dist-cf-functions');
fs.rmSync(FN_TMP, { recursive: true, force: true });
execFileSync(process.execPath, [
  WRANGLER, 'pages', 'functions', 'build', 'functions',
  '--outdir', FN_TMP,
  '--compatibility-date', '2026-11-01',
], { stdio: 'inherit', cwd: ROOT });
fs.renameSync(path.join(FN_TMP, 'index.js'), path.join(OUT, '_worker.js'));
fs.rmSync(FN_TMP, { recursive: true, force: true });

// Gate su tutto il sito: il Worker deve vedere OGNI richiesta, anche gli asset.
// _routes.json generato da wrangler coprirebbe solo /api/*: lo sostituiamo.
fs.writeFileSync(path.join(OUT, '_routes.json'), JSON.stringify({ version: 1, include: ['/*'], exclude: [] }, null, 2) + '\n');

// Manifest per /api/admin-local/bundle (D39): env.ASSETS non elenca le
// directory, l'elenco dei file statici viaggia come asset. Esclusi i file
// interni del Worker (_worker.js, _routes.json) e il manifest stesso.
const statici = fs.readdirSync(OUT).filter((f) =>
  fs.statSync(path.join(OUT, f)).isFile() && !f.startsWith('_') && f !== '__bundle-manifest.json');
fs.writeFileSync(path.join(OUT, '__bundle-manifest.json'), JSON.stringify({ files: statici }, null, 2) + '\n');

console.log(`Bundle Cloudflare pronto: ${OUT}`);
