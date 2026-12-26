// Test del naming dei file di output per profilo (core/profile-files.mjs):
// archivio unico, profilo come suffisso nel nome; i legacy senza suffisso
// valgono come base per i profili di base.
import test from 'node:test';
import assert from 'node:assert/strict';
import { profileOutputName, parseOutputName, isBaseProfileId, fileBelongsToProfile, OUTPUT_KINDS } from './core/profile-files.mjs';

const STAMP = '2026-12-14-09-30';

test('profileOutputName: senza profilo nome storico, con profilo suffisso', () => {
  assert.equal(profileOutputName('annunci', STAMP), `annunci-${STAMP}.json`);
  assert.equal(profileOutputName('annunci', STAMP, 'mic'), `annunci-${STAMP}-mic.json`);
  assert.equal(profileOutputName('run-summary', STAMP, 'colline'), `run-summary-${STAMP}-colline.json`);
  assert.equal(profileOutputName('falliti', STAMP, null), `falliti-${STAMP}.json`);
  for (const kind of OUTPUT_KINDS) assert.match(profileOutputName(kind, STAMP, 'big'), new RegExp(`^${kind}-`));
});

test('profileOutputName: rifiuta tipi, stamp e id non validi', () => {
  assert.throws(() => profileOutputName('boh', STAMP), /Tipo file output non valido/);
  assert.throws(() => profileOutputName('annunci', ''), /Stamp mancante/);
  assert.throws(() => profileOutputName('annunci', STAMP, 'Mic'), /Id profilo non valido/);
  assert.throws(() => profileOutputName('annunci', STAMP, 'x'), /Id profilo non valido/);
});

test('parseOutputName: round-trip con e senza profilo', () => {
  for (const kind of OUTPUT_KINDS) {
    for (const id of [null, 'big', 'mic', 'colline']) {
      const name = profileOutputName(kind, STAMP, id);
      assert.deepEqual(parseOutputName(name), { kind, stamp: STAMP, profileId: id });
    }
  }
});

test('parseOutputName: legacy e nomi estranei non sono di un profilo', () => {
  assert.deepEqual(parseOutputName('annunci-legacy.json'), { kind: 'annunci', stamp: 'legacy', profileId: null });
  assert.equal(parseOutputName('note.txt'), null);
  assert.equal(parseOutputName(null), null);
  // stamp non conforme: il resto del nome non viene scambiato per suffisso
  assert.equal(parseOutputName('annunci-2026-12-14-mic.json').profileId, null);
});

test('isBaseProfileId: solo i profili di base', () => {
  for (const id of ['big', 'sma', 'mic', 'colline', 'abitazione']) assert.equal(isBaseProfileId(id), true);
  for (const id of ['custom-1', 'bologna', '', null, undefined]) assert.equal(isBaseProfileId(id), false);
});

test('fileBelongsToProfile: suffissato solo al suo profilo, legacy ai soli profili di base', () => {
  const suffissato = profileOutputName('annunci', STAMP, 'custom-1');
  assert.equal(fileBelongsToProfile(suffissato, 'custom-1'), true);
  assert.equal(fileBelongsToProfile(suffissato, 'big'), false);
  assert.equal(fileBelongsToProfile(suffissato, null), true);

  const legacy = profileOutputName('annunci', STAMP);
  assert.equal(fileBelongsToProfile(legacy, 'big'), true);
  assert.equal(fileBelongsToProfile(legacy, 'colline'), true);
  assert.equal(fileBelongsToProfile(legacy, 'custom-1'), false);
});
