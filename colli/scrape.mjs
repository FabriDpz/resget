// Fronte speciale Colli BO/MO (D15): node colli/scrape.mjs [--max-ads N] [--headless]
// [--resume <json>] [--retry-failed] [--no-geocode] [--no-poi] [--refresh-poi]
//
// NON è incluso in run-all.mjs: il radar storico resta indipendente
// (`npm run radar`). Questo fronte si lancia con `npm run radar:colli`.
import { runPortal } from '../core/runner.mjs';
import adapter from './adapter.mjs';
runPortal(adapter, import.meta.url, process.argv.slice(2));
