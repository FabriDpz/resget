// Test offline del contratto dati e della catena reale build-cf -> deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseSiteData, validateSiteData } from './core/site-validation.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const fixture = () => {
  const ad = { id: '1', portale: 'p', prezzo: 100000, comune: 'Bologna', url: 'https://example.test/1', multiPortale: false };
  return { generatedAt: '2026-12-14T10:00:00Z', source: 'multi-portale',
    portals: [{ id: 'p', name: 'Portale', active: true, ads: [structuredClone(ad)] }],
    global: { ads: [ad], totaleLordo: 1, duplicatiRimossi: 0, multiPortale: 0 }, deferred: [], colli: null };
};
const encode = (data) => `// Generato dal test\nwindow.RADAR_DATA = ${JSON.stringify(data).replace(/</g, '\\u003c')};\n`;
const run = (file, args = [], cwd = ROOT) => spawnSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8', timeout: 15000 });
const output = (r) => `${r.stdout || ''}${r.stderr || ''}`;
function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-validation-'));
  return { dir, cleanup() {
    const resolved = fs.realpathSync(dir), tmp = fs.realpathSync(os.tmpdir());
    assert.equal(path.dirname(resolved), tmp); assert.ok(path.basename(resolved).startsWith('radar-validation-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  } };
}

await test('payload valido, escape e dati incompleti: soltanto avvisi', () => {
  const d = fixture();
  assert.deepEqual(parseSiteData(encode(d)), d);
  d.global.ads[0].titolo = '<script>test</script>; { testo }';
  delete d.global.ads[0].prezzo; delete d.global.ads[0].comune; delete d.global.ads[0].url;
  const report = validateSiteData(parseSiteData(encode(d)));
  assert.deepEqual(report.errors, []); assert.equal(report.warnings.length, 3);
  assert.equal(report.counts.global, 1);
});

await test('parser: JSON malformato o codice estraneo rifiutato, mai eseguito', () => {
  for (const code of ['window.RADAR_DATA = {', '{}', encode(fixture()) + '\nglobalThis.validationExecuted = true;', 'throw Error("eseguito");']) {
    assert.throws(() => parseSiteData(code), /JSON|assegnazione/);
  }
  assert.equal(globalThis.validationExecuted, undefined);
});

await test('strutture e identita mancanti o duplicate sono bloccanti', () => {
  for (const mutate of [
    (d) => { d.portals = {}; }, (d) => { d.global.ads = null; }, (d) => { d.global.ads[0] = null; },
    (d) => { delete d.global.ads[0].id; }, (d) => { delete d.global.ads[0].portale; },
    (d) => { d.global.ads.push(structuredClone(d.global.ads[0])); },
    (d) => { d.portals[0].ads.push(structuredClone(d.portals[0].ads[0])); },
    (d) => { d.portals.push(structuredClone(d.portals[0])); },
    (d) => { d.global.ads[0].id = 'inesistente'; }, (d) => { d.portals[0].ads[0].portale = 'altro'; },
    (d) => { d.global.ads[0].fonti = {}; }, (d) => { d.colli = { ads: {} }; },
    (d) => { d.leadAffitti = {}; }, (d) => { d.deferred = null; }, (d) => { d.generatedAt = 'non-data'; },
  ]) {
    const d = fixture(); mutate(d);
    assert.ok(validateSiteData(d).errors.length, String(mutate));
  }
  for (const d of [null, [], 'test']) assert.ok(validateSiteData(d).errors.length);
});

await test('contatori incoerenti o invalidi bloccano; dataset vuoto resta un avviso', () => {
  for (const [field, value] of [['totaleLordo', 9], ['duplicatiRimossi', -1], ['multiPortale', 1], ['multiPortale', '0']]) {
    const d = fixture(); d.global[field] = value;
    assert.ok(validateSiteData(d).errors.some((m) => m.startsWith(`global.${field}:`)));
  }
  const d = fixture(); d.portals[0].ads = []; d.global.ads = []; d.global.totaleLordo = 0;
  const report = validateSiteData(d); assert.deepEqual(report.errors, []); assert.match(report.warnings.join('\n'), /dataset vuoto/);
});

await test('stesso id su due portali diversi e opzionali assenti sono validi', () => {
  const d = fixture(), other = { ...d.global.ads[0], portale: 'q' };
  d.portals.push({ id: 'q', name: 'Altro', active: true, ads: [other] });
  d.global.ads.push(other); d.global.totaleLordo = 2;
  assert.deepEqual(validateSiteData(d).errors, []);
});

await test('CLI: exit 0 con avvisi, exit 1 per struttura/JSON/file non validi', () => {
  const { dir, cleanup } = sandbox();
  try {
    const file = path.join(dir, 'data.js'), cli = path.join(ROOT, 'validate-site.mjs');
    const d = fixture(); delete d.global.ads[0].prezzo;
    fs.writeFileSync(file, encode(d));
    let r = run(cli, [file], dir); assert.equal(r.status, 0, output(r)); assert.match(output(r), /AVVISO/);
    d.global.ads[0].id = ''; fs.writeFileSync(file, encode(d));
    r = run(cli, [file], dir); assert.equal(r.status, 1, output(r)); assert.match(output(r), /global.ads\[0\].id/);
    fs.writeFileSync(file, 'window.RADAR_DATA = {');
    r = run(cli, [file], dir); assert.equal(r.status, 1); assert.match(output(r), /JSON non valido/);
    assert.equal(run(cli, [path.join(dir, 'missing.js')]).status, 1);
  } finally { cleanup(); }
});

function deploySandbox(data) {
  const box = sandbox(), dir = box.dir;
  for (const sub of ['scripts', 'core', 'site', 'dist-cf', 'node_modules/wrangler/bin']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  for (const file of ['scripts/deploy.mjs', 'scripts/build-cf.mjs', 'core/site-validation.mjs', 'core/catalog-assets.mjs', 'core/catalog-codec.mjs']) fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
  fs.writeFileSync(path.join(dir, 'wrangler.toml'), 'name = "radar-flip"\ndatabase_name = "radar-crm"\n');
  fs.writeFileSync(path.join(dir, 'wrangler.dev.toml'), 'name = "radar-flip-dev"\ndatabase_name = "radar-crm-dev"\n');
  fs.writeFileSync(path.join(dir, 'candidate.js'), encode(data));
  fs.writeFileSync(path.join(dir, 'site/data.js'), encode(data));
  fs.writeFileSync(path.join(dir, 'dist-cf/previous.txt'), 'bundle precedente');
  fs.writeFileSync(path.join(dir, 'data.mjs'), 'modulo precedente');
  fs.writeFileSync(path.join(dir, 'build-site.mjs'), `import fs from 'node:fs'; fs.copyFileSync('candidate.js', 'site/data.js');`);
  fs.writeFileSync(path.join(dir, 'node_modules/wrangler/bin/wrangler.js'), `
    const fs = require('node:fs'), path = require('node:path'), args = process.argv.slice(2);
    if (args[1] === 'functions' && args[2] === 'build') {
      fs.writeFileSync('compiled.txt', 'ok');
      const out = args[args.indexOf('--outdir') + 1];
      fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'index.js'), 'export default {};');
    } else if (args[1] === 'deploy') fs.writeFileSync('published.txt', 'ok');
    else throw Error('Comando non atteso: ' + args);
  `);
  return box;
}

for (const dev of [false, true]) {
  await test(`deploy ${dev ? 'dev' : 'prod'}: dati invalidi fermano build e pubblicazione, bundle precedente preservato`, () => {
    const d = fixture(); d.global.ads[0].id = '';
    const { dir, cleanup } = deploySandbox(d);
    try {
      const r = run(path.join(dir, 'scripts/deploy.mjs'), dev ? ['--dev'] : [], dir);
      assert.notEqual(r.status, 0, output(r)); assert.match(output(r), /global.ads\[0\].id/);
      assert.equal(fs.existsSync(path.join(dir, 'compiled.txt')), false);
      assert.equal(fs.existsSync(path.join(dir, 'published.txt')), false);
      assert.equal(fs.readFileSync(path.join(dir, 'dist-cf/previous.txt'), 'utf8'), 'bundle precedente');
      assert.equal(fs.readFileSync(path.join(dir, 'data.mjs'), 'utf8'), 'modulo precedente');
      assert.match(fs.readFileSync(path.join(dir, 'wrangler.toml'), 'utf8'), /database_name = "radar-crm"/);
    } finally { cleanup(); }
  });
}

await test('--skip-build non aggira la validazione del bundle', () => {
  const d = fixture(); d.global.totaleLordo = 999;
  const { dir, cleanup } = deploySandbox(d);
  try {
    const r = run(path.join(dir, 'scripts/build-cf.mjs'), ['--skip-build'], dir);
    assert.notEqual(r.status, 0, output(r)); assert.match(output(r), /global.totaleLordo/);
    assert.equal(fs.existsSync(path.join(dir, 'compiled.txt')), false);
    assert.equal(fs.existsSync(path.join(dir, 'dist-cf/previous.txt')), true);
  } finally { cleanup(); }
});

await test('deploy: i soli avvisi consentono compilazione e pubblicazione', () => {
  const d = fixture(); delete d.global.ads[0].comune;
  const { dir, cleanup } = deploySandbox(d);
  try {
    const r = run(path.join(dir, 'scripts/deploy.mjs'), [], dir);
    assert.equal(r.status, 0, output(r)); assert.match(output(r), /AVVISO/);
    assert.equal(fs.existsSync(path.join(dir, 'compiled.txt')), true);
    assert.equal(fs.existsSync(path.join(dir, 'published.txt')), true);
    assert.match(fs.readFileSync(path.join(dir, 'data.mjs'), 'utf8'), /export const RADAR_DATA =/);
  } finally { cleanup(); }
});

const profili = () => ({
  version: 1, hash: 'abcdef0123456789', active: ['big'],
  items: { big: { id: 'big', name: 'SPLIT BIG', kind: 'vendita', family: 'big', builtIn: true, params: { prezzoMax: 300000 },
    paramsHash: '1111111111111111', ads: { esiti: [['Selezionato', ''], ['Escluso', 'Zona esclusa']] },
    counts: { totale: 2, selezionati: 1 } },
  colline: { id: 'colline', name: 'Colline', kind: 'colli', family: null, builtIn: true, params: {}, paramsHash: '2222222222222222',
    published: true, ads: null, counts: { totale: 3, selezionati: 1, quasi: 1 } },
  },
});
const fixtureProfili = () => {
  const d = fixture();
  const second = { ...d.global.ads[0], id: '2', url: 'https://example.test/2' };
  d.portals[0].ads.push(structuredClone(second)); d.global.ads.push(second); d.global.totaleLordo = 2;
  d.profiles = profili(); d.profiles.active = ['big', 'colline'];
  return d;
};

await test('profiles: payload valido e profili additivi tollerati assenti', () => {
  assert.deepEqual(validateSiteData(fixtureProfili()).errors, []);
  assert.deepEqual(validateSiteData(fixture()).errors, []);
  const d = fixtureProfili(); d.profiles = null;
  assert.deepEqual(validateSiteData(d).errors, []);
});

await test('profiles: incoerenze su esiti, counts, active e items sono bloccanti', () => {
  for (const [mutate, expected] of [
    [(d) => { d.profiles.version = 2; }, /profiles\.version/],
    [(d) => { d.profiles.hash = ''; }, /profiles\.hash/],
    [(d) => { d.profiles.active = ['big', 'fantasma']; }, /profilo attivo fantasma/],
    [(d) => { d.profiles.active = 'big'; }, /profiles\.active/],
    [(d) => { d.profiles.items.big.ads.esiti.pop(); }, /profiles\.items\.big\.ads\.esiti/],
    [(d) => { d.profiles.items.big.ads.esiti[0] = 'Selezionato'; }, /profiles\.items\.big\.ads\.esiti\[0\]/],
    [(d) => { d.profiles.items.big.ads.esiti[1] = ['Escluso']; }, /profiles\.items\.big\.ads\.esiti\[1\]/],
    [(d) => { d.profiles.items.big.counts.selezionati = 2; }, /profiles\.items\.big\.counts\.selezionati/],
    [(d) => { d.profiles.items.big.id = 'altro'; }, /profiles\.items\.big\.id/],
    [(d) => { d.profiles.items.big.kind = 'x'; }, /profiles\.items\.big\.kind/],
  ]) {
    const d = fixtureProfili(); mutate(d);
    const errors = validateSiteData(d).errors;
    assert.ok(errors.some((m) => expected.test(m)), `${String(mutate)} → ${errors.join(' | ')}`);
  }
});

await test('CLI --profile: exit 0 se pubblicato, exit 1 se assente, usage su id non valido', () => {
  const { dir, cleanup } = sandbox();
  try {
    const file = path.join(dir, 'data.js'), cli = path.join(ROOT, 'validate-site.mjs');
    fs.writeFileSync(file, encode(fixtureProfili()));
    assert.equal(run(cli, [file, '--profile', 'big'], dir).status, 0);
    assert.equal(run(cli, [file, '--profile=colline'], dir).status, 0);
    const missing = run(cli, [file, '--profile', 'mic'], dir);
    assert.equal(missing.status, 1); assert.match(output(missing), /non pubblicato/);
    const bad = run(cli, [file, '--profile', 'BAD ID'], dir);
    assert.equal(bad.status, 1); assert.match(output(bad), /Uso:/);
  } finally { cleanup(); }
});

await test('run-all: anche il fallimento della build/validazione finale produce exit 1', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'run-all.mjs'), 'utf8');
  const start = src.indexOf("  let valid = await runScript('validate-site.mjs', PROFILE_ARGS);");
  const end = src.indexOf('  process.exit(valid ? 0 : 1);', start) + '  process.exit(valid ? 0 : 1);'.length;
  assert.ok(start > 0 && end > start);
  for (const [results, expectedCalls] of [[[true, false], 2], [[true, true, false], 3]]) {
    let exit; const calls = [];
    await vm.runInNewContext(`(async () => { ${src.slice(start, end)} })()`, {
      runScript: async (name) => { calls.push(name); return results.shift(); }, log: () => {}, settings: {},
      hasFlag: () => false, runVisionPhase: async () => {}, runDecisionPhase: async () => {},
      runDedupAiPhase: async () => {}, runAffinaPhase: async () => {}, PROFILE_ARGS: [],
      process: { exit: (n) => { exit = n; } },
    });
    assert.equal(exit, 1); assert.equal(calls.length, expectedCalls);
  }
});
