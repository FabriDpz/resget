// node validate-site.mjs [file-data.js] [--profile <id>]
//   exit 1 su errori strutturali, 0 con soli avvisi.
// `--profile <id>`: verifica in più che il profilo sia pubblicato nel payload
// (build mirata riuscita) — utile a run-profile.mjs dopo il ricalcolo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSiteData, validateSiteData, formatSiteValidation } from './core/site-validation.mjs';

const USAGE = 'Uso: node validate-site.mjs [file-data.js] [--profile <id>]';

export function main(args = process.argv.slice(2)) {
  let profileId = '';
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = String(args[i] ?? '');
    if (a === '--profile') { profileId = String(args[i + 1] || ''); i += 1; }
    else if (a.startsWith('--profile=')) profileId = a.slice('--profile='.length);
    else rest.push(a);
  }
  if ((profileId && !/^[a-z][a-z0-9-]{1,31}$/.test(profileId)) || rest.length > 1 || rest[0]?.startsWith('-')) {
    console.error(USAGE);
    return 1;
  }
  const file = rest[0] ? path.resolve(rest[0]) : path.join(path.dirname(fileURLToPath(import.meta.url)), 'site', 'data.js');
  try {
    const data = parseSiteData(fs.readFileSync(file, 'utf8'));
    const report = validateSiteData(data);
    console.log(`File: ${file}`);
    console.log(formatSiteValidation(report));
    if (profileId && !(data.profiles?.items && profileId in data.profiles.items)) {
      console.error(`Profilo "${profileId}" non pubblicato nel payload (data.profiles.items).`);
      return 1;
    }
    return report.errors.length ? 1 : 0;
  } catch (err) {
    console.error(`Validazione sito fallita (${file}): ${err.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
