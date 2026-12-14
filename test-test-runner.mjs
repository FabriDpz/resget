// Regressioni CLI del runner: script reale copiato in cartelle temporanee.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const output = (r) => `${r.stdout || ''}${r.stderr || ''}`;
function sandbox(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-test-runner-'));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(path.join(ROOT, 'scripts/test-all.mjs'), path.join(dir, 'scripts/test-all.mjs'));
  for (const [file, code] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), code);
  return {
    dir,
    run: (...args) => spawnSync(process.execPath, [path.join(dir, 'scripts/test-all.mjs'), ...args], { cwd: dir, encoding: 'utf8', timeout: 15000, killSignal: 'SIGKILL' }),
    cleanup() {
      const resolved = fs.realpathSync(dir), tmp = fs.realpathSync(os.tmpdir());
      assert.equal(path.dirname(resolved), tmp); assert.ok(path.basename(resolved).startsWith('radar-test-runner-'));
      fs.rmSync(resolved, { recursive: true, force: true });
    },
  };
}
const trace = (label) => `import fs from 'node:fs'; fs.appendFileSync('executed.log', ${JSON.stringify(label + '\n')});`;

await test('--only senza corrispondenze fallisce e non avvia alcuna suite', () => {
  const s = sandbox({ 'test-alpha.mjs': trace('alpha') });
  try {
    for (const args of [['--only', 'inesistente'], ['--only', 'alpha,inesistente']]) {
      const r = s.run(...args);
      assert.equal(r.status, 1, output(r)); assert.match(output(r), /Nessuna suite unitaria corrisponde a: inesistente/);
      assert.doesNotMatch(output(r), /0\/0 suite verdi/); assert.equal(fs.existsSync(path.join(s.dir, 'executed.log')), false);
    }
  } finally { s.cleanup(); }
});

await test('argomenti incompleti, ambigui e timeout non validi falliscono prima dei test', () => {
  const s = sandbox({ 'test-alpha.mjs': trace('alpha') });
  try {
    for (const args of [
      ['--only'], ['--only', ''], ['--only', 'alpha,'], ['--only', '--timeout-ms', '1000'],
      ['--only', 'alpha', '--only', 'alpha'], ['--timeout-ms'], ['--timeout-ms', '0'],
      ['--timeout-ms', '-1'], ['--timeout-ms', 'abc'], ['--timeout-ms', '1.2'],
      ['--timeout-ms', '2147483648'], ['--timeout-ms', '10', '--timeout-ms', '20'], ['--sconosciuta'],
    ]) {
      const r = s.run(...args);
      assert.equal(r.status, 1, `${args.join(' ')}: ${output(r)}`); assert.match(output(r), /Uso:/);
    }
    assert.equal(fs.existsSync(path.join(s.dir, 'executed.log')), false);
  } finally { s.cleanup(); }
});

await test('assenza di suite unitarie fallisce anche se ci sono soltanto suite escluse', () => {
  for (const files of [{}, { 'test-sito-live.mjs': trace('sito'), 'test-x-e2e.mjs': trace('e2e') }]) {
    const s = sandbox(files);
    try {
      const r = s.run(); assert.equal(r.status, 1, output(r)); assert.match(output(r), /Nessuna suite unitaria trovata/);
      assert.equal(fs.existsSync(path.join(s.dir, 'executed.log')), false);
    } finally { s.cleanup(); }
  }
});

await test('selezione per sottostringa, spazi e ordinamento; esclusioni rispettate', () => {
  const s = sandbox({
    'test-beta.mjs': trace('beta'), 'test-alpha.mjs': trace('alpha'), 'test-gamma.mjs': trace('gamma'),
    'test-sito-live.mjs': trace('sito'), 'test-x-e2e.mjs': trace('e2e'), 'test-font-mobile.mjs': trace('font'),
  });
  try {
    const r = s.run('--only', ' beta, alpha ');
    assert.equal(r.status, 0, output(r)); assert.match(output(r), /2\/2 suite verdi/); assert.match(output(r), /120000 ms/);
    assert.equal(fs.readFileSync(path.join(s.dir, 'executed.log'), 'utf8'), 'alpha\nbeta\n');
    assert.equal(s.run('--only', 'sito').status, 1);
  } finally { s.cleanup(); }
});

await test('una suite fallita non interrompe le successive ed exit/riepilogo restano in errore', () => {
  const s = sandbox({ 'test-a-fail.mjs': trace('fail') + 'process.exitCode = 7;', 'test-b-pass.mjs': trace('pass') });
  try {
    const r = s.run(); assert.equal(r.status, 1, output(r)); assert.match(output(r), /1\/2 suite verdi/);
    assert.match(output(r), /FAIL test-a-fail.mjs.*exit 7/); assert.match(output(r), /OK test-b-pass.mjs/);
    assert.equal(fs.readFileSync(path.join(s.dir, 'executed.log'), 'utf8'), 'fail\npass\n');
  } finally { s.cleanup(); }
});

await test('timeout termina davvero la suite appesa, poi esegue quella successiva', () => {
  const s = sandbox({
    'test-a-hung.mjs': "import fs from 'node:fs'; fs.writeFileSync('hung.pid', String(process.pid)); process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);",
    'test-b-pass.mjs': trace('pass'),
  });
  try {
    const r = s.run('--timeout-ms', '1000'); assert.equal(r.status, 1, output(r));
    assert.match(output(r), /FAIL test-a-hung.mjs.*TIMEOUT oltre 1000 ms/);
    assert.match(output(r), /OK test-b-pass.mjs/); assert.match(output(r), /1\/2 suite verdi/);
    assert.equal(fs.readFileSync(path.join(s.dir, 'executed.log'), 'utf8'), 'pass\n');
    const pid = Number(fs.readFileSync(path.join(s.dir, 'hung.pid'), 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  } finally { s.cleanup(); }
});

await test('--help esce con successo senza cercare o avviare suite', () => {
  const s = sandbox();
  try { const r = s.run('--help'); assert.equal(r.status, 0, output(r)); assert.match(output(r), /--timeout-ms/); }
  finally { s.cleanup(); }
});
