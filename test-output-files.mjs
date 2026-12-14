import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listOutputFiles, latestOutputFile, latestPortalOutput, observationTime } from './core/output-files.mjs';

await test('ultimo output per mtime, parita deterministica e pattern case insensitive', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-output-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'portal', 'output'); fs.mkdirSync(dir, { recursive: true });
  for (const [file, time] of [['annunci-z.json', 100], ['annunci-a.json', 200], ['ANNUNCI-b.JSON', 200], ['scarti-x.json', 300]]) {
    const p = path.join(dir, file); fs.writeFileSync(p, '[]'); fs.utimesSync(p, time, time);
  }
  fs.mkdirSync(path.join(dir, 'annunci-directory.json'));
  assert.deepEqual(listOutputFiles(dir).map((f) => f.name), ['annunci-a.json', 'ANNUNCI-b.JSON', 'annunci-z.json']);
  assert.equal(latestPortalOutput(root, 'portal'), path.join(dir, 'annunci-a.json'));
  assert.equal(latestOutputFile(dir, /^scarti-.*\.json$/g), path.join(dir, 'scarti-x.json'));
  assert.equal(latestOutputFile(path.join(root, 'absent')), null);
  assert.equal(latestOutputFile(path.join(dir, 'annunci-a.json')), null);
  assert.equal(latestOutputFile(dir, /^missing/), null);
});
await test('ultima osservazione usa scrapedAt valido, mai mtime o data build', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  assert.equal(observationTime([{ scrapedAt: '2026-12-10T12:00:00Z' }, { scrapedAt: '2026-12-13T10:00:00Z' },
    { scrapedAt: '2027-01-01' }, { scrapedAt: 'invalid' }, {}, { scrapedAt: null }], now), '2026-12-13T10:00:00.000Z');
  assert.equal(observationTime([], now), null);
  assert.equal(observationTime([{ scrapedAt: 'invalid' }], now), null);
});
