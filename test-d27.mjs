// Test D27 (già applicata l'11/12): soglia di raccolta 20 m² su tutti i
// portali standard, confini inclusivi, eccezione Colli 40, URL/probe/reti
// client coerenti. OFFLINE: verifica le URL COSTRUITE e le guardie nel
// sorgente; i token idealista/attico/bakeca restano "da verificare live"
// (nessuna prova live successiva nel registro: la verifica è PENDENTE).
//   node test-d27.mjs
import fs from 'node:fs';
import path from 'node:path';
import { applyColli } from './core/colli-filters.mjs';
import { MQ_MIN, QUOTA_MIN } from './core/colli-config.mjs';
import { PROFILES } from './core/filters.mjs';

let ok = 0, ko = 0;
const check = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  OK   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};
const src = (f) => fs.readFileSync(path.resolve(f), 'utf8');

console.log('— Confini di profilo (D27 non tocca i minimi di profilo) —');
check('minSuperficie MIC = 20 (D18)', PROFILES.mic.minSuperficie === 20);
check('minSuperficie BIG/SMA = 45 (D17)', PROFILES.big.minSuperficie === 45 && PROFILES.sma.minSuperficie === 45);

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
  check('fuoriTargetMq: messaggio "< 20"', /superficie \$\{partial\.superficieMq\} m² < 20/.test(s));
  check('nessun residuo "< 40" nel runner', !/m² < 40/.test(s));
}

console.log('— Adapter standard: URL, guardie client, probeChecks a 20 —');
{
  const s = src('subito/adapter.mjs');
  const code = s.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  check('subito: URL szs=20 (commenti storici esclusi)', /szs=20/.test(code) && !/szs=4[05]/.test(code));
  check('subito: guardia client size < 20', /size < 20/.test(s));
  check('subito: probeChecks szs=20', /probeChecks[\s\S]{0,220}szs=20/.test(s));
}
{
  const s = src('immobiliare.it/scrape.mjs');
  check('immobiliare.it: query autonoma superficieMinima=20', /superficieMinima=20/.test(s) && !/superficieMinima=4[05]/.test(s));
}
{
  const s = src('flatsearch/adapter.mjs');
  check('flatsearch: surface_min=20 + guardia < 20', /surface_min=20/.test(s) && /mqCard < 20/.test(s));
}
{
  const s = src('wikicasa/adapter.mjs');
  check('wikicasa: rete client a 20 (fuoriTargetMq)', /< 20/.test(s) && !/price < 40\b/.test(s));
}
{
  const s = src('mondore/adapter.mjs');
  check('mondore: preset server min-area=10 (per ammettere 20-29), vincolo ≥20 a valle', /min-area=10/.test(s) && /20/.test(s));
}
{
  const s = src('remax/adapter.mjs');
  check('remax: superficie_min=20 in URL e probe (residuo D27 corretto)', (s.match(/superficie_min=20/g) || []).length >= 2 && !/superficie_min=40/.test(s));
}
{
  const s = src('caasa/adapter.mjs');
  check('caasa: probeChecks con FILTRI interpolation (mq-da=20)', /listingUrl: `[^`]*\$\{FILTRI\}/.test(s) && /mq-da=20/.test(s));
}
{
  const s = src('mitula/refresh-links.mjs');
  check('mitula refresh-links: minArea=20', /minArea=20/.test(s) && !/minArea=40/.test(s));
}
{
  const s = src('trovit/adapter.mjs');
  check('trovit: MIN_MQ interpolato e probe minArea=20', /minArea=\$\{MIN_MQ\}/.test(s) && /MIN_MQ = 20/.test(s));
}
console.log('— Token da verificare LIVE (offline: solo URL costruita, verifica PENDENTE) —');
{
  const cases = [
    ['idealista/adapter.mjs', /dimensione_20/, 'idealista dimensione_20'],
    ['attico/adapter.mjs', /dimensione-20-qualsiasi-per-0-160000/, 'attico dimensione-20'],
    ['bakeca/adapter.mjs', /mqcaseinvendita\/20-0\/prezzoimmobile\/0-160000/, 'bakeca 20-0'],
  ];
  for (const [file, re, label] of cases) {
    const s = src(file);
    check(`${label}: URL costruita col token 20 (verifica live PENDENTE, D27)`, re.test(s));
    check(`${label}: nota "verificare live" presente nel sorgente`, /verificat\w* live|non verificato live|verificare al primo run|Da verificare/i.test(s));
  }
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