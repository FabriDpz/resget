// Scraper immobiliaresanlazzaro.it — BIG/SMA + flip. Uso: node immobiliaresanlazzaro/scrape.mjs [--headless] [--max-ads N] [--resume]
import { runPortal } from '../core/runner.mjs';
// D64: l'adapter si carica DOPO setActiveProfile (filtri di raccolta del profilo).
const loadAdapter = () => import('./adapter.mjs').then((m) => m.default);
runPortal(loadAdapter, import.meta.url, process.argv.slice(2));