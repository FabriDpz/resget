import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectProject } from './scripts/doctor.mjs';
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-doctor-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (f, s) => fs.writeFileSync(path.join(root, f), s);
  write('package.json', '{"type":"module","dependencies":{}}');
  write('.env', 'RADAR_ENV=prod\nRADAR_REGISTRY_ENV=dev');
  write('.dev.vars', 'CHAT_PASSWORD="test-login-secret"\nADMIN_PASSWORD="test-admin-secret"\nAI_API_KEY="test-api-secret"');
  for (const [file, name, id] of [['wrangler.toml', 'radar-crm', '11111111'], ['wrangler.dev.toml', 'radar-crm-dev', '22222222']]) {
    write(file, `[[d1_databases]]\nbinding="CRM_DB"\ndatabase_name="${name}"\ndatabase_id="${id}-1111-1111-1111-111111111111"`);
  }
  fs.mkdirSync(path.join(root, 'migrations')); write('migrations/0001_crm.sql', 'SELECT 1;');
  const inspect = (extra = {}) => inspectProject({ root, env: {}, nodeVersion: '22.12.0', ...extra });
  return { root, write, inspect };
}
await test('doctor: configurazione valida, solo letture e nessun segreto nel report', (t) => {
  const { root, inspect } = setup(t), before = fs.readdirSync(root);
  const report = inspect(); assert.equal(report.filter((f) => f.level === 'ERROR').length, 0);
  assert.doesNotMatch(JSON.stringify(report), /test-(login|admin|api)-secret/);
  assert.deepEqual(fs.readdirSync(root), before);
});
await test('doctor: runtime insufficiente, env errato e password uguali sono errori', (t) => {
  const { inspect, write } = setup(t);
  write('.dev.vars', 'CHAT_PASSWORD=secret\nADMIN_PASSWORD=secret');
  const report = inspect({ nodeVersion: '22.11.0', env: { RADAR_ENV: 'invalid-secret' } });
  for (const component of ['Node', 'RADAR_ENV', 'Admin locale']) assert.ok(report.some((f) => f.component === component && f.level === 'ERROR'));
  assert.doesNotMatch(JSON.stringify(report), /invalid-secret|"secret"/);
});
await test('doctor: file assenti, dipendenza mancante e migrazioni duplicate segnalati', (t) => {
  const { root, inspect, write } = setup(t);
  fs.unlinkSync(path.join(root, '.dev.vars'));
  write('package.json', '{"dependencies":{"nonexistent-radar-fixture":"1"}}');
  write('migrations/0001_duplicate.sql', 'SELECT 1;');
  const report = inspect();
  for (const component of ['Login locale', 'Dipendenza nonexistent-radar-fixture', 'Migrazioni']) assert.ok(report.some((f) => f.component === component && f.level === 'ERROR'));
});
await test('doctor: binding commentato o database identico non sono configurazioni valide', (t) => {
  const { root, inspect, write } = setup(t);
  const prod = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
  write('wrangler.dev.toml', prod.replace('radar-crm', 'radar-crm-dev'));
  assert.ok(inspect().some((f) => f.component === 'D1' && f.level === 'ERROR'));
  write('wrangler.dev.toml', '# '+prod.replaceAll('\n', '\n# '));
  assert.ok(inspect().some((f) => f.component === 'wrangler.dev.toml' && f.level === 'ERROR'));
});
