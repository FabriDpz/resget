// node validate-site.mjs [file-data.js] - exit 1 su errori strutturali, 0 con soli avvisi.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSiteData, validateSiteData, formatSiteValidation } from './core/site-validation.mjs';

export function main(args = process.argv.slice(2)) {
  if (args.length > 1 || args[0]?.startsWith('-')) {
    console.error('Uso: node validate-site.mjs [file-data.js]');
    return 1;
  }
  const file = args[0] ? path.resolve(args[0]) : path.join(path.dirname(fileURLToPath(import.meta.url)), 'site', 'data.js');
  try {
    const data = parseSiteData(fs.readFileSync(file, 'utf8'));
    const report = validateSiteData(data);
    console.log(`File: ${file}`);
    console.log(formatSiteValidation(report));
    return report.errors.length ? 1 : 0;
  } catch (err) {
    console.error(`Validazione sito fallita (${file}): ${err.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
