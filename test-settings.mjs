// ---------------------------------------------------------------------------
// Collaudo dell'ambiente dei DATI UMANI (settingsEnv, D38+) e del piano di
// migrazione dev↔prod. Test PURI: nessuna chiamata D1/rete reale — il fetch
// usato dal trasporto REST di core/d1-api.mjs viene sostituito in memoria, così
// si verifica QUALE database viene interrogato senza toccare i D1 veri.
//
//   node test-settings.mjs
// ---------------------------------------------------------------------------

import { loadSettings, settingsEnv, saveSettings, SETTINGS_DEFAULTS, SETTINGS_ENV_DEFAULT } from './core/settings.mjs';
import { loadLearnedRules, resetLearnedRulesCache } from './core/filters-learned-load.mjs';
import { D1_IDS } from './core/d1-api.mjs';
import { pianoMigrazione, totalePiano, parseArgv, STORES } from './scripts/env-migrate.mjs';

let passed = 0;
const ko = (name, err) => {
  console.error(`  FAIL ${name}\n       ${err.message}`);
  process.exitCode = 1;
};
// Gestisce sia test sincroni (ordine di stampa garantito) sia asincroni.
const test = (name, fn) => {
  let r;
  try { r = fn(); } catch (err) { ko(name, err); return Promise.resolve(); }
  if (r && typeof r.then === 'function') {
    return r.then(() => { passed++; console.log(`  ok   ${name}`); }, (err) => ko(name, err));
  }
  passed++;
  console.log(`  ok   ${name}`);
  return Promise.resolve();
};
const eq = (got, exp, what = '') => {
  if (got !== exp) throw new Error(`${what}atteso ${JSON.stringify(exp)}, ottenuto ${JSON.stringify(got)}`);
};

// Esegue fn con RADAR_ENV forzato (anche a undefined = assente) e ripristina.
function conRadarEnv(valore, fn) {
  const prev = process.env.RADAR_ENV;
  const aveva = Object.prototype.hasOwnProperty.call(process.env, 'RADAR_ENV');
  try {
    if (valore === undefined) delete process.env.RADAR_ENV;
    else process.env.RADAR_ENV = valore;
    return fn();
  } finally {
    if (aveva) process.env.RADAR_ENV = prev;
    else delete process.env.RADAR_ENV;
  }
}

// Sostituisce globalThis.fetch col trasporto REST finto: registra gli URL e
// risponde con le righe passate (o lancia se `errore`). Ripristina tutto.
async function conFetch({ righe = [], errore = null }, fn) {
  const fetchVero = globalThis.fetch;
  const tokenVero = process.env.CLOUDFLARE_API_TOKEN;
  const visti = [];
  try {
    process.env.CLOUDFLARE_API_TOKEN = 'token-finto-solo-per-il-test';
    globalThis.fetch = async (url) => {
      visti.push(String(url));
      if (errore) throw new Error(errore);
      return {
        ok: true, status: 200,
        json: async () => ({ success: true, result: [{ results: righe, meta: {}, success: true }] }),
      };
    };
    await fn(visti);
  } finally {
    globalThis.fetch = fetchVero;
    if (tokenVero === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = tokenVero;
  }
}

// Quale D1 (prod|dev) è stato interrogato nell'ultimo URL visto.
function envChiamato(url) {
  if (url.includes(D1_IDS.prod)) return 'prod';
  if (url.includes(D1_IDS.dev)) return 'dev';
  throw new Error(`URL senza database id noto: ${url.slice(0, 120)}`);
}

console.log('settingsEnv — valore esplicito');
test('default dichiarato prod', () => eq(SETTINGS_ENV_DEFAULT, 'prod'));
await test("'prod' esplicito vince su RADAR_ENV=dev", () => {
  conRadarEnv('dev', () => eq(settingsEnv('prod'), 'prod'));
});
await test("'dev' esplicito vince su RADAR_ENV=prod", () => {
  conRadarEnv('prod', () => eq(settingsEnv('dev'), 'dev'));
});
await test('valore assurdo esplicito → RADAR_ENV, poi prod', () => {
  conRadarEnv('dev', () => eq(settingsEnv('staging'), 'dev'));
  conRadarEnv('staging', () => eq(settingsEnv('staging'), 'prod'));
});
await test('stringa vuota / soli spazi esplicita → RADAR_ENV', () => {
  conRadarEnv('dev', () => eq(settingsEnv(''), 'dev'));
  conRadarEnv('dev', () => eq(settingsEnv('   '), 'dev'));
});
await test('non-stringa (undefined/null/numero/oggetto) → RADAR_ENV', () => {
  conRadarEnv('dev', () => {
    eq(settingsEnv(undefined), 'dev');
    eq(settingsEnv(null), 'dev');
    eq(settingsEnv(0), 'dev');
    eq(settingsEnv({}), 'dev');
  });
});
await test('esplicito con spazi intorno è accettato', () => {
  conRadarEnv(undefined, () => eq(settingsEnv(' dev '), 'dev'));
});

console.log('settingsEnv — RADAR_ENV');
await test("RADAR_ENV='dev' → dev; 'prod' → prod", () => {
  conRadarEnv('dev', () => eq(settingsEnv(), 'dev'));
  conRadarEnv('prod', () => eq(settingsEnv(), 'prod'));
});
await test('RADAR_ENV con spazi è tollerato', () => {
  conRadarEnv(' dev ', () => eq(settingsEnv(), 'dev'));
});
await test('RADAR_ENV assente → prod (default della decisione)', () => {
  conRadarEnv(undefined, () => eq(settingsEnv(), 'prod'));
});
await test('RADAR_ENV vuoto → prod', () => {
  conRadarEnv('', () => eq(settingsEnv(), 'prod'));
});
await test('RADAR_ENV assurdo → prod', () => {
  conRadarEnv('PROD-2', () => eq(settingsEnv(), 'prod'));
  conRadarEnv('pippo', () => eq(settingsEnv(), 'prod'));
});
await test('RADAR_ENV maiuscolo non valido → prod (nessuna normalizzazione)', () => {
  conRadarEnv('DEV', () => eq(settingsEnv(), 'prod'));
});

console.log('loadSettings — compatibilità dei chiamanti');
await test('loadSettings() senza argomenti legge prod', async () => {
  await conRadarEnv(undefined, async () => {
    await conFetch({ righe: [] }, async (visti) => {
      const s = await loadSettings();
      eq(envChiamato(visti[0]), 'prod', 'ambiente: ');
      eq(s.riaperturaRibassoPct, SETTINGS_DEFAULTS.riaperturaRibassoPct, 'default: ');
    });
  });
});
await test("loadSettings('prod') legge prod; loadSettings('dev') legge dev", async () => {
  await conFetch({ righe: [] }, async (visti) => {
    await loadSettings('prod');
    eq(envChiamato(visti[visti.length - 1]), 'prod');
    await loadSettings('dev');
    eq(envChiamato(visti[visti.length - 1]), 'dev');
  });
});
await test("RADAR_ENV=dev: loadSettings() legge dev (via locale)", async () => {
  await conRadarEnv('dev', async () => {
    await conFetch({ righe: [] }, async (visti) => {
      await loadSettings();
      eq(envChiamato(visti[0]), 'dev');
    });
  });
});
await test('valore dallo store vince sul default, chiavi ignote passano', async () => {
  await conFetch({
    righe: [
      { k: 'riaperturaRibassoPct', v: '7' },
      { k: 'portaliDisabilitati', v: '["subito"]' },
      { k: 'chiaveNonNeiDefault', v: '"x"' },
    ],
  }, async () => {
    const s = await loadSettings('prod');
    eq(s.riaperturaRibassoPct, 7);
    eq(JSON.stringify(s.portaliDisabilitati), '["subito"]');
    eq(s.chiaveNonNeiDefault, 'x');
    eq(s.skipMarcatiAttivo, SETTINGS_DEFAULTS.skipMarcatiAttivo, 'setting non salvata: ');
  });
});
await test('fail-open: D1 che lancia → SETTINGS_DEFAULTS, nessuna eccezione', async () => {
  await conFetch({ errore: 'D1 irraggiungibile' }, async () => {
    const s = await loadSettings();
    eq(JSON.stringify(s), JSON.stringify({ ...SETTINGS_DEFAULTS }));
  });
});
await test('saveSettings usa lo stesso ambiente di loadSettings e rifiuta setting ignote', async () => {
  await conFetch({ righe: [] }, async (visti) => {
    let err = null;
    try { await saveSettings('dev', { chiaveInesistente: 1 }); } catch (e) { err = e; }
    if (!err) throw new Error('setting ignota non rifiutata');
    if (!/chiave ignota|setting ignota/.test(err.message)) throw new Error(`messaggio inatteso: ${err.message}`);
    await saveSettings('dev', { riaperturaRibassoPct: 12 });
    eq(envChiamato(visti[visti.length - 1]), 'dev');
  });
});

console.log('loadLearnedRules — ambiente');
await test('default: store filters_learned su prod (RADAR_ENV assente)', async () => {
  resetLearnedRulesCache();
  await conRadarEnv(undefined, async () => {
    await conFetch({ righe: [] }, async (visti) => {
      const r = await loadLearnedRules({});
      eq(JSON.stringify(r), '[]');
      eq(envChiamato(visti[0]), 'prod');
    });
  });
});
await test("env='dev' esplicito legge dev; fail-open → []", async () => {
  resetLearnedRulesCache();
  await conFetch({ errore: 'store illeggibile' }, async (visti) => {
    const r = await loadLearnedRules({ env: 'dev' });
    eq(envChiamato(visti[0]), 'dev');
    eq(JSON.stringify(r), '[]');
  });
});
await test('regola attiva letta dallo store viene restituita', async () => {
  resetLearnedRulesCache();
  await conFetch({
    righe: [{ k: 'rl-1', v: JSON.stringify({ id: 'rl-1', pattern: 'nuda proprietà', campo: 'testo', categoria: 'tipo', stato: 'attiva', flags: 'i', evidenze: ['subito:1'] }) }],
  }, async () => {
    const r = await loadLearnedRules({ env: 'prod' });
    eq(r.length, 1, 'regole attive: ');
    eq(r[0].id, 'rl-1');
  });
  resetLearnedRulesCache();
});

console.log('env-migrate — parseArgv');
test('default: dev → prod, dry-run, entrambi gli store', () => {
  const o = parseArgv([]);
  eq(o.from, 'dev'); eq(o.to, 'prod'); eq(o.dryRun, true); eq(o.yes, false);
  eq(o.stores.join(','), STORES.join(',')); eq(o.forceKey, false);
});
test('--dry-run esplicito resta dry-run anche con --yes', () => {
  eq(parseArgv(['--dry-run']).dryRun, true);
  eq(parseArgv(['--yes', '--dry-run']).dryRun, true);
});
test('--yes scrive; --force-key sovrascrive', () => {
  eq(parseArgv(['--yes']).dryRun, false);
  eq(parseArgv(['--yes', '--force-key']).forceKey, true);
});
test('--only filtra lo store; valore ignoto → errore', () => {
  eq(parseArgv(['--only', 'settings']).stores.join(','), 'settings');
  eq(parseArgv(['--only', 'filters_learned']).stores.join(','), 'filters_learned');
  let err = null;
  try { parseArgv(['--only', 'run_reports']); } catch (e) { err = e; }
  if (!err) throw new Error('--only illegale accettato (i registri macchina non si migrano)');
});
test('--reverse inverte la direzione; --from/--to espliciti vincono', () => {
  const r = parseArgv(['--reverse']);
  eq(r.from, 'prod'); eq(r.to, 'dev');
  const e = parseArgv(['--from', 'prod', '--to', 'dev']);
  eq(e.from, 'prod'); eq(e.to, 'dev');
});
test('argomenti invalidi → throw (from==to, ambiente ignoto)', () => {
  let n = 0;
  for (const argv of [['--from', 'dev', '--to', 'dev'], ['--from', 'staging'], ['--to', 'pippo']]) {
    try { parseArgv(argv); } catch { n++; }
  }
  eq(n, 3, 'errori attesi: ');
});
test('--help non tocca gli argomenti di direzione', () => eq(parseArgv(['--help']).help, true));

console.log('env-migrate — pianoMigrazione');
const SRC = {
  settings: { riaperturaRibassoPct: 7, skipMarcatiAttivo: false, nuovaChiave: 'x' },
  filters_learned: { 'rl-1': { id: 'rl-1', stato: 'attiva' } },
};
test('chiave nuova → nel patch, conteggiata come scritta', () => {
  const p = pianoMigrazione({ settings: { a: 1 } }, { settings: {} }, { stores: ['settings'] });
  eq(p.length, 1);
  eq(p[0].nuove.join(','), 'a');
  eq(p[0].scritte, 1);
  eq(p[0].saltate.length, 0);
});
test('chiave già presente con valore identico → saltata, non scritta', () => {
  const p = pianoMigrazione({ settings: { a: { x: 1 } } }, { settings: { a: { x: 1 } } }, { stores: ['settings'] });
  eq(p[0].scritte, 0);
  eq(p[0].saltate.length, 1);
  if (!/già presente/.test(p[0].saltate[0].motivo)) throw new Error('motivo non segnalato');
});
test('chiave presente con valore diverso: senza --force-key resta, con --force-key si sovrascrive', () => {
  const senza = pianoMigrazione(SRC, { settings: { riaperturaRibassoPct: 10 } });
  const p = senza[0];
  eq(p.sovrascritte.length, 0);
  eq('riaperturaRibassoPct' in p.patch, false, 'chiave esistente: ');
  if (!p.saltate.some((s) => s.chiave === 'riaperturaRibassoPct' && /force-key/.test(s.motivo))) throw new Error('salto non segnalato');
  const con = pianoMigrazione(SRC, { settings: { riaperturaRibassoPct: 10 } }, { forceKey: true })[0];
  eq(con.sovrascritte.join(','), 'riaperturaRibassoPct');
  eq(con.patch.riaperturaRibassoPct, 7);
  eq(con.patch.skipMarcatiAttivo, false, 'valore false preservato nel patch: ');
});
test('store vuoto in sorgente → niente da scrivere; contatori coerenti', () => {
  const p = pianoMigrazione({ settings: {}, filters_learned: {} }, { settings: { a: 1 } })[0];
  eq(p.lette, 0); eq(p.scritte, 0); eq(p.presenti, 1);
});
test('store assente (undefined) da una parte → non lancia', () => {
  const p = pianoMigrazione({}, { settings: { a: 1 } });
  eq(p.length, STORES.length);
  for (const x of p) eq(x.scritte, 0);
  const p2 = pianoMigrazione({ settings: { b: 2 } }, {})[0];
  eq(p2.nuove.join(','), 'b'); eq(p2.scritte, 1);
});
test('--only limita gli store del piano', () => {
  const p = pianoMigrazione(SRC, {}, { stores: ['filters_learned'] });
  eq(p.length, 1); eq(p[0].store, 'filters_learned');
});
test('totalePiano somma lette/scritte/saltate', () => {
  const p = pianoMigrazione(SRC, { settings: { riaperturaRibassoPct: 10 } });
  const t = totalePiano(p);
  eq(t.lette, 4);
  eq(t.scritte, 3); // skipMarcatiAttivo + nuovaChiave + rl-1
  eq(t.saltate, 1);
  eq(totalePiano([]).scritte, 0);
});
test('il piano non include mai store fuori da settings/filters_learned', () => {
  const p = pianoMigrazione({ run_reports: { a: 1 } }, {});
  if (p.some((x) => x.store === 'run_reports' && x.scritte)) throw new Error('registro macchina migrato');
});

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);
