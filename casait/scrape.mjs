// Scraper Casa.it — usa il runner condiviso.
// Uso: node casait/scrape.mjs [--headless] [--max-ads 200] [--resume <json>]
import { runPortal } from '../core/runner.mjs';
// D64: l'adapter si carica DOPO setActiveProfile (filtri di raccolta del profilo).
const loadAdapter = () => import('./adapter.mjs').then((m) => m.default);
runPortal(loadAdapter, import.meta.url, process.argv.slice(2));