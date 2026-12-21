// ---------------------------------------------------------------------------
// Collaudo D65 — payload dei profili per il sito (`data.profiles`).
//   node test-profiles-payload.mjs
// Verifica il modulo puro core/profiles-payload.mjs (forma compatta variante B)
// e l'aggancio del manifest in core/catalog-assets.mjs (profilesHash).
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildProfilesPayload, compactMotivazione, profileHashOf,
  PROFILES_PAYLOAD_VERSION, ESITO_SELEZIONATO, ESITO_NON_VALUTATO,
} from './core/profiles-payload.mjs';
import { profileHash } from './core/profiles.mjs';
import { writeCatalogAssets } from './core/catalog-assets.mjs';

let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`  OK   ${name}`);
  } catch (err) {
    console.log(`  FAIL ${name}: ${err.message}`);
    process.exitCode = 1;
  }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'asserzione fallita'); };
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || 'valori diversi'}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const profiles = [
  { id: 'big', name: 'SPLIT BIG', kind: 'vendita', builtIn: true, params: { family: 'big', prezzoMax: 300000 }, paramsHash: 'aaaa000000000001' },
  { id: 'colline', name: 'Colline', kind: 'colli', builtIn: true, params: { prezzoMax: 40000 }, paramsHash: 'bbbb000000000002' },
  { id: 'rotto', name: 'Rotto', kind: 'vendita', valid: false, params: {}, paramsHash: 'cccc000000000003' },
];
const ads = [
  { portale: 'p', id: '1' }, { portale: 'p', id: '2' }, { portale: 'q', id: '1' },
];

await test('variante B: esiti paralleli ad ads, sentinella compattata, non valutato', () => {
  const esiti = new Map([
    ['p:1', { big: ['Selezionato', 'Tutti i criteri soddisfatti'] }],
    ['p:2', { big: ['Escluso', 'Zona esclusa'] }],
  ]);
  const out = buildProfilesPayload({
    profiles, ads, esiti, colliProfileId: 'colline',
    colliCounts: { totale: 15, selezionati: 0, quasi: 3 },
  });
  eq(out.version, PROFILES_PAYLOAD_VERSION);
  eq(out.active, ['big', 'colline'], 'attivi (valid:false escluso)');
  eq(Object.keys(out.items), ['big', 'colline']);
  eq(out.items.big.ads.esiti, [
    ['Selezionato', ''], ['Escluso', 'Zona esclusa'], [ESITO_NON_VALUTATO, ''],
  ]);
  eq(out.items.big.counts, { totale: 3, selezionati: 1 });
  eq(out.items.colline.ads, null);
  eq(out.items.colline.published, true);
  eq(out.items.colline.counts, { totale: 15, selezionati: 0, quasi: 3 });
  eq(out.items.colline.family, null);
  eq(out.items.big.family, 'big');
});

await test('hash: deterministico e sensibile ai paramsHash', () => {
  const a = buildProfilesPayload({ profiles, ads });
  const b = buildProfilesPayload({ profiles, ads });
  eq(a.hash, b.hash, 'hash stabile');
  eq(a.hash.length, 16, 'hash FNV 16 hex');
  const c = buildProfilesPayload({ profiles: [{ ...profiles[0], paramsHash: 'dddd00000000000f' }], ads });
  assert(a.hash !== c.hash, 'hash cambia col paramsHash');
});

await test('profilo colli non scelto: published false e conteggi a zero', () => {
  const out = buildProfilesPayload({ profiles, ads, colliProfileId: null, colliCounts: { totale: 9, selezionati: 2, quasi: 0 } });
  eq(out.items.colline.published, false);
  eq(out.items.colline.counts, { totale: 0, selezionati: 0, quasi: 0 });
});

await test('fallback ad.profileEsiti e hash da params se paramsHash assente', () => {
  const custom = ads.map((ad) => ({ ...ad, profileEsiti: { big: ['Selezionato', 'Tutti i criteri soddisfatti'] } }));
  const out = buildProfilesPayload({ profiles: [{ id: 'big', kind: 'vendita', params: { family: 'big' } }], ads: custom });
  eq(out.items.big.ads.esiti[0], ['Selezionato', '']);
  eq(out.items.big.paramsHash, profileHash('vendita', { family: 'big' }));
  eq(profileHashOf({ kind: 'colli', params: {} }), profileHash('colli', {}));
});

await test('compactMotivazione: solo la sentinella dei selezionati diventa stringa vuota', () => {
  eq(compactMotivazione('Selezionato', 'Tutti i criteri soddisfatti'), '');
  eq(compactMotivazione('Selezionato', 'Nota'), 'Nota');
  eq(compactMotivazione('Escluso', 'Tutti i criteri soddisfatti'), 'Tutti i criteri soddisfatti');
  eq(compactMotivazione('Escluso', undefined), '');
});

await test('catalog-assets: profilesHash nel manifest, tollerante se profiles assente', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-profiles-payload-'));
  try {
    const base = { generatedAt: '2026-12-17T10:00:00Z', portals: [], global: { ads: [] } };
    writeCatalogAssets(dir, base);
    const without = JSON.parse(fs.readFileSync(path.join(dir, 'catalog-manifest.json'), 'utf8'));
    eq(without.profilesHash, null, 'senza profiles → null');
    const payload = buildProfilesPayload({ profiles, ads: [] });
    writeCatalogAssets(dir, { ...base, profiles: payload });
    const withProfiles = JSON.parse(fs.readFileSync(path.join(dir, 'catalog-manifest.json'), 'utf8'));
    eq(withProfiles.profilesHash, payload.hash, 'profilesHash allineato');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`\n${passed} OK, ${process.exitCode ? 1 : 0} FAIL`);
