// Test D27 (già applicata l'11/12): soglia di raccolta 20 m² su tutti i
// portali standard, confini inclusivi, eccezione Colli 40, URL/probe/reti
// client coerenti. OFFLINE: verifica le URL COSTRUITE e le guardie nel
// sorgente; i token idealista/attico restano "da verificare live"
// (nessuna prova live successiva nel registro: la verifica è PENDENTE).
//   node test-d27.mjs
import fs from 'node:fs';
import path from 'node:path';
import { applyColli } from './core/colli-filters.mjs';
import { MQ_MIN, QUOTA_MIN } from './core/colli-config.mjs';
import { PROFILES } from './core/filters.mjs';
import { getPortalSearchFilters } from './core/portal-search-config.mjs';

let ok = 0, ko = 0;
const check = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  OK   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};
const src = (f) => fs.readFileSync(path.resolve(f), 'utf8');

console.log('— Confini di profilo (D27 non tocca i minimi di profilo) —');
check('minSuperficie MIC = 20 (D18)', PROFILES.mic.minSuperficie === 20);
check('minSuperficie BIG/SMA = 45 (D17)', PROFILES.big.minSuperficie === 45 && PROFILES.sma.minSuperficie === 45);
{
  const portalIds = [
    'abitarebologna', 'alfaeomega', 'ars', 'attico', 'bakeca', 'caasa', 'casadaprivato',
    'casait', 'cavallo', 'flatsearch', 'gabetti', 'giacopini', 'grandicase', 'grimaldi',
    'idealista', 'immobiliare', 'immobiliaresanlazzaro', 'intesasanpaolo', 'kapitalre',
    'limmobiliare', 'livingin', 'millecase', 'mitula', 'mondore', 'professionecasa',
    'reportimmobiliare', 'remax', 'subito', 'tecnocasa', 'tempocasa', 'toscano',
    'trovacasa', 'trovit', 'vivacasa', 'wikicasa',
  ];
  check('config centrale: tetto 170k su tutti i portali standard',
    portalIds.every((id) => getPortalSearchFilters(id).maxPrice === 170000));
  check('config centrale: minimo area 20 m², salvo Intesa senza filtro area',
    portalIds.every((id) => getPortalSearchFilters(id).minAreaSqm === (id === 'intesasanpaolo' ? null : 20)));
  let unknownPortalRejected = false;
  try { getPortalSearchFilters('unknown-portal'); } catch { unknownPortalRejected = true; }
  check('config centrale: portale sconosciuto rifiutato', unknownPortalRejected);
}

console.log('— Colli: eccezione esplicita 40 m² (D15/D24, non toccata da D27) —');
check('MQ_MIN colli = 40', MQ_MIN === 40);
{
  const base = {
    id: 'c1', comune: 'Monzuno', prezzo: 35000, camere: 2, bagni: 1, stato: 'Buono',
    titolo: 'Casa indipendente con giardino',
    descrizione: 'Ingresso indipendente, cucina abitabile, orto e piazzale per camper 7 metri.',
    lat: 44.29, lon: 11.26,
    clima: { ok: true, deltaMax: 5.6, mediaMax: 26.4, elev: 750, motivazione: 'ok' },
    quota: { ok: true, elev: 750, fonte: 'test', motivazione: 'quota 750 m' },
  };
  const cr = (p) => (p.colli.criteri || []).find((c) => c.label === `Superficie ≥ ${MQ_MIN} mq (se nota)`);
  check('colli 39 m² → hard mq KO', cr(applyColli({ ...base, superficieMq: 39 })).ok === false);
  check('colli 40 m² → hard mq OK (inclusivo)', cr(applyColli({ ...base, superficieMq: 40 })).ok === true);
  check('colli mq assente → fail-open (Number(null)=0 non è una violazione)', cr(applyColli({ ...base, superficieMq: null })).ok === true);
  check('colli mq stringa vuota → fail-open', cr(applyColli({ ...base, superficieMq: '' })).ok === true);
}

console.log('— Runner: scarto authoritative sul dettaglio a 20 —');
{
  const s = src('core/runner.mjs');
  check('fuoriTargetMq: soglia letta dalla config centrale', /getPortalSearchFilters\(adapter\.id\)\.minAreaSqm/.test(s)
    && /superficie \$\{partial\.superficieMq\} m² < \$\{minAreaSqm\}/.test(s));
  check('nessun residuo "< 40" nel runner', !/m² < 40/.test(s));
}

console.log('— Adapter standard: URL, guardie client, probeChecks a 20 —');
{
  const s = src('subito/adapter.mjs');
  const code = s.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  check('subito: URL e probe usano la config centrale', /szs=\$\{MIN_MQ\}/.test(code)
    && /probeChecks[\s\S]{0,220}SEARCH/.test(s));
  check('subito: guardia client usa la config centrale', /size < MIN_MQ/.test(s));
}
{
  const s = src('immobiliare.it/scrape.mjs');
  check('immobiliare.it: query usa la config centrale', /superficieMinima=\$\{SEARCH_FILTERS\.minAreaSqm\}/.test(s));
}
{
  const s = src('flatsearch/adapter.mjs');
  check('flatsearch: URL e guardia usano la config centrale', /surface_min=\$\{MIN_MQ\}/.test(s) && /mqCard < MIN_MQ/.test(s));
}
{
  const s = src('wikicasa/adapter.mjs');
  check('wikicasa: rete client e dettaglio usano la config centrale',
    /r\.mq < MIN_MQ/.test(s) && /Number\(me\.floorSize\.value\) < MIN_MQ/.test(s));
}
{
  const s = src('mondore/adapter.mjs');
  check('mondore: preset server min-area=10 (per ammettere 20-29), vincolo ≥20 a valle', /min-area=10/.test(s) && /20/.test(s));
}
{
  const s = src('remax/adapter.mjs');
  check('remax: superficie_min usa la config centrale', (s.match(/superficie_min=\$\{MIN_MQ\}/g) || []).length >= 2);
}
{
  const s = src('caasa/adapter.mjs');
  check('caasa: probeChecks usa FILTRI e config centrale', /listingUrl: `[^`]*\$\{FILTRI\}/.test(s)
    && /getPortalSearchFilters\('caasa'\)/.test(s));
}
{
  const s = src('mitula/refresh-links.mjs');
  check('mitula refresh-links: minArea usa la config centrale', /minArea=\$\{SEARCH_FILTERS\.minAreaSqm\}/.test(s));
}
{
  const s = src('trovit/adapter.mjs');
  check('trovit: URL e probe usano la config centrale', /minArea=\$\{MIN_MQ\}/.test(s)
    && /getPortalSearchFilters\('trovit'\)/.test(s));
}
console.log('— Token da verificare LIVE (offline: solo URL costruita, verifica PENDENTE) —');
{
  const cases = [
    ['idealista/adapter.mjs', /dimensione_\$\{MIN_MQ\}/, 'idealista dimensione'],
    ['attico/adapter.mjs', /dimensione-\$\{MIN_MQ\}-qualsiasi-per-0-\$\{MAX_PREZZO\}/, 'attico dimensione'],
  ];
  for (const [file, re, label] of cases) {
    const s = src(file);
    check(`${label}: URL costruita col token 20 (verifica live PENDENTE, D27)`, re.test(s));
    check(`${label}: nota "verificare live" presente nel sorgente`, /verificat\w* live|non verificato live|verificare al primo run|Da verificare/i.test(s));
  }
}

{
  const { default: bakeca } = await import('./bakeca/adapter.mjs');
  const url = new URL(bakeca.probeChecks.listingUrl);
  check('Bakeca usa il primo tetto disponibile sopra 170.000 e omette il minimo non supportato',
    url.pathname === '/annunci/vendita-case/prezzoimmobile/0-190000/');
  const pagina = {
    goto: async () => ({ status: () => 200 }),
    evaluate: async (_fn, n) => {
      if (n != null) return false;
      return ['170.001 €\n50 mq', '170.000 €\n19 mq', '170.000 €\n20 mq', 'Trattativa riservata']
        .map((text, i) => ({ url: 'https://bologna.bakeca.it/dettaglio/vendita-case/casa-123456' + i, text }));
    },
    mouse: { wheel: async () => {} },
  };
  const cards = await bakeca.collectListings(pagina, { log: () => {}, maxAds: 2, dismissCookies: async () => {} });
  check('Bakeca applica i limiti inclusivi ed esamina i dati mancanti nel dettaglio',
    cards.map((c) => c.id).join(',') === '1234562,1234563');
}

console.log('— Nessun residuo 40/45 di raccolta negli adapter standard —');
{
  // MIN_MQ/MQ_MIN/surface/superficie/minArea/min_area/min-area/szs/dimensione:
  // valori 40 o 45 sarebbero residui pre-D27. Eccezioni: colli (40 voluto),
  // abitarebologna probe prezzo 200k (deviazione PREZZO documentata, non mq).
  const dirs = fs.readdirSync('.', { withFileTypes: true })
    .filter((d) => d.isDirectory() && !['node_modules', 'core', 'site', 'site-src', 'dist-cf', 'media', 'probe-archive', 'logs', 'scripts', 'functions', '.git', 'colli'].includes(d.name))
    .map((d) => d.name);
  const residui = [];
  for (const d of dirs) {
    for (const f of ['adapter.mjs', 'refresh-links.mjs']) {
      const p = path.join(d, f);
      if (!fs.existsSync(p)) continue;
      // I COMMENTI storici (prove 22/11, "con szs=45 i monolocali…") citano i
      // vecchi valori: cronologia, non codice. Si scartano le righe di commento.
      const s = fs.readFileSync(p, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      for (const m of s.matchAll(/(?:MIN_MQ|MQ_MIN)\s*=\s*(\d+)|(?:surface_min|superficie_min|superficieMinima|minArea|mq-da|szs|min_surface)[=:]\s*(\d+)|min-area=(\d+)|dimensione[_-](\d+)/g)) {
        const v = parseInt(m[1] || m[2] || m[3] || m[4], 10);
        if (v === 40 || v === 45 || v === 55) residui.push(`${p}: ${m[0]}`);
        // mondore min-area=10 è il preset documentato, non un residuo.
      }
    }
  }
  check('0 residui 40/45/55 nelle soglie mq degli adapter', residui.length === 0, residui.join(' | '));
}

console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko === 0 ? 0 : 1);
