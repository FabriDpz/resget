// ---------------------------------------------------------------------------
// Collaudo D64 — modello profili di selezione.
//   · core/profiles-defaults.mjs (puro, per Worker) ricopia i valori di
//     core/filters.mjs (PROFILES) e core/colli-config.mjs: qui si verifica
//     che NON divergano;
//   · core/profiles.mjs: validazione, normalizzazione, hash, mapping al
//     valutatore;
//   · core/profiles-db.mjs: CRUD + audit + seed su node:sqlite con le
//     migrazioni reali (0015 e 0016) e dbLike;
//   · le Functions del Worker (functions/api/profiles.js e i moduli importati)
//     non devono contenere import Node (fs/path/node:): il bundle Pages le
//     compila per il runtime Workers.
//
//   node test-profiles.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import {
  DEFAULT_PROFILES, DEFAULT_PROFILES_BY_ID, PROFILE_KINDS, VENDITA_FAMILIES,
  isProfileId, profileIdFromName, validateProfileParams, normalizeProfile,
  profileHash, stableParams, defaultProfiles, toApplyProfile, collectFilters,
  sanitizeProfileName, LIMITS,
} from './core/profiles.mjs';
import {
  seedDefaultProfiles, listProfiles, getProfileRow, createProfile, saveProfile,
  deleteProfile, restoreDefaultProfiles, listProfileAudit, loadActiveProfilesSafe,
} from './core/profiles-db.mjs';
import { PROFILES } from './core/filters.mjs';
import {
  SLUG_COLLI, PREZZO_MAX, PREZZO_TARGET, MQ_MIN, MIN_POI_COLLI, QUOTA_MIN, CLIMA_DELTA_MIN,
} from './core/colli-config.mjs';
import { MIN_POI_RANK } from './core/poi-config.mjs';
import { getPortalSearchFilters } from './core/portal-search-config.mjs';

let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
};

const MIGRAZIONI = ['0007_registry.sql', '0015_selection_profiles.sql', '0016_profile_audit.sql', '0017_abitazione_profile.sql'];
function freshDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of MIGRAZIONI) sqlite.exec(readFileSync(new URL(`./migrations/${f}`, import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}

console.log('Coincidenza default ↔ fonti autorevoli');
await test('profili default: cinque id stabili con kind attesi', () => {
  const ids = DEFAULT_PROFILES.map((p) => p.id).join(',');
  if (ids !== 'big,sma,mic,colline,abitazione') throw new Error(`id inattesi: ${ids}`);
  if (DEFAULT_PROFILES_BY_ID.big.kind !== 'vendita' || DEFAULT_PROFILES_BY_ID.colline.kind !== 'colli') {
    throw new Error('kind di base inatteso');
  }
  if (!PROFILE_KINDS.every((k) => DEFAULT_PROFILES.some((p) => p.kind === k))) throw new Error('kind non coperto');
});
await test('big/sma/mic replicano PROFILES di core/filters.mjs campo per campo', () => {
  for (const fam of VENDITA_FAMILIES) {
    const src = PROFILES[fam];
    const def = DEFAULT_PROFILES_BY_ID[fam].params;
    for (const k of ['maxPrezzo', 'minCamere', 'maxCamere', 'minLocali', 'minSuperficie', 'bilocaliRule']) {
      if (def[k] !== src[k]) throw new Error(`${fam}.${k}: default ${def[k]} ≠ filters ${src[k]}`);
    }
    if (def.minPoi !== MIN_POI_RANK) throw new Error(`${fam}.minPoi ${def.minPoi} ≠ MIN_POI_RANK ${MIN_POI_RANK}`);
    if (def.maxKm !== 3) throw new Error(`${fam}.maxKm inatteso`);
    if (def.family !== fam) throw new Error(`${fam}.family inattesa`);
  }
});
await test('vendita: collect dei default coerente col tetto D27 (170000/20)', () => {
  const def = getPortalSearchFilters('subito');
  for (const fam of VENDITA_FAMILIES) {
    const c = DEFAULT_PROFILES_BY_ID[fam].params.collect;
    if (c.maxPrice !== 170000 || c.minAreaSqm !== 20) throw new Error(`${fam} collect inatteso`);
    if (c.maxPrice !== def.maxPrice || c.minAreaSqm !== def.minAreaSqm) {
      throw new Error(`${fam} collect diverge da DEFAULT_FILTERS`);
    }
    const v = validateProfileParams('vendita', DEFAULT_PROFILES_BY_ID[fam].params);
    if (!v.ok) throw new Error(`${fam} default non valido: ${v.errors.join('; ')}`);
  }
});
await test('colline replica core/colli-config.mjs (soglie + 28 comuni)', () => {
  const p = DEFAULT_PROFILES_BY_ID.colline.params;
  const atteso = { prezzoMax: PREZZO_MAX, prezzoTarget: PREZZO_TARGET, mqMin: MQ_MIN, minPoi: MIN_POI_COLLI, quotaMin: QUOTA_MIN, climaDeltaMin: CLIMA_DELTA_MIN };
  for (const [k, v] of Object.entries(atteso)) if (p[k] !== v) throw new Error(`colline.${k}: ${p[k]} ≠ ${v}`);
  if (p.comuni.join(',') !== SLUG_COLLI.join(',')) throw new Error('comuni default divergono da SLUG_COLLI');
  if (!validateProfileParams('colli', p).ok) throw new Error('default colli non valido');
});

console.log('Validazione e normalizzazione');
await test('kind ignoto e params mancanti rifiutati', () => {
  if (validateProfileParams('altro', {}).ok) throw new Error('kind ignoto accettato');
  if (validateProfileParams('vendita', null).ok) throw new Error('params null accettati');
  if (validateProfileParams('colli', []).ok) throw new Error('array accettato come params');
});
await test('vendita: maxCamere < minCamere rifiutato, collect più stretto rifiutato', () => {
  const base = JSON.parse(JSON.stringify(DEFAULT_PROFILES_BY_ID.big.params));
  if (validateProfileParams('vendita', { ...base, minCamere: 3, maxCamere: 2, collect: { maxPrice: 200000, minAreaSqm: 10 } }).ok) {
    throw new Error('min>max camere accettato');
  }
  const stretto = validateProfileParams('vendita', { ...base, collect: { maxPrice: 100000, minAreaSqm: 10 } });
  if (stretto.ok) throw new Error('collect.maxPrice < maxPrezzo accettato');
  if (!/ridotta|stretta|collection|raccolta|collect/i.test(stretto.errors.join(' '))) throw new Error('motivo non chiaro');
  const area = validateProfileParams('vendita', { ...base, collect: { maxPrice: 200000, minAreaSqm: 90 } });
  if (area.ok) throw new Error('collect.minAreaSqm > minSuperficie accettato');
});
await test('vendita: campi sconosciuti scartati, numeri come stringa normalizzati', () => {
  const base = JSON.parse(JSON.stringify(DEFAULT_PROFILES_BY_ID.sma.params));
  const v = validateProfileParams('vendita', { ...base, maxPrezzo: '155000', spazzatura: { x: 1 } });
  if (!v.ok) throw new Error('input valido rifiutato: ' + v.errors.join('; '));
  if (v.params.maxPrezzo !== 155000) throw new Error('stringa numerica non normalizzata');
  if ('spazzatura' in v.params) throw new Error('campo sconosciuto mantenuto');
});
await test('colli: comuni dedup/trim, vuoto rifiutato', () => {
  const base = JSON.parse(JSON.stringify(DEFAULT_PROFILES_BY_ID.colline.params));
  const v = validateProfileParams('colli', { ...base, comuni: [' pianoro ', 'pianoro', 'zocca'] });
  if (!v.ok) throw new Error('comuni validi rifiutati: ' + v.errors.join('; '));
  if (v.params.comuni.join(',') !== 'pianoro,zocca') throw new Error('comuni non dedup: ' + v.params.comuni);
  if (validateProfileParams('colli', { ...base, comuni: [] }).ok) throw new Error('comuni vuoti accettati');
});
await test('hash stabile e indipendente dall\'ordine delle chiavi', () => {
  const a = JSON.parse(JSON.stringify(DEFAULT_PROFILES_BY_ID.big.params));
  const b = Object.fromEntries(Object.entries(a).reverse());
  if (profileHash('vendita', a) !== profileHash('vendita', b)) throw new Error('hash dipende dall\'ordine');
  if (profileHash('vendita', a) === profileHash('vendita', { ...a, maxPrezzo: 170001 })) throw new Error('hash non cambia al cambio parametro');
  if (profileHash('vendita', a) === profileHash('colli', a)) throw new Error('hash ignora il kind');
  if (stableParams('vendita', a).indexOf('"collect":{"maxPrice":170000') === -1) throw new Error('JSON stabile non ordina collect');
});
await test('normalizeProfile da riga D1: builtIn, hash, valid', () => {
  const row = { id: 'x1', name: 'X', kind: 'vendita', params_json: JSON.stringify(DEFAULT_PROFILES_BY_ID.mic.params), built_in: 0, status: 'active', created_at: 5, updated_at: 6, deleted_at: null };
  const p = normalizeProfile(row);
  if (p.builtIn !== false || !p.valid || p.createdAt !== 5 || p.updatedAt !== 6) throw new Error('normalizzazione errata');
  if (p.paramsHash !== profileHash('vendita', DEFAULT_PROFILES_BY_ID.mic.params)) throw new Error('hash non coerente');
  if (normalizeProfile(null) !== null) throw new Error('null non gestito');
});
await test('id e slug: regole e generazione dal nome', () => {
  for (const id of ['big', 'p-casa-zona', 'a1']) if (!isProfileId(id)) throw new Error('id rifiutato: ' + id);
  for (const id of ['Big', 'p_1', 'p', '', 'con spazio', 'p-' + 'x'.repeat(40), '9p']) {
    if (isProfileId(id)) throw new Error('id accettato: ' + id);
  }
  if (profileIdFromName('Bilocali È Centro!') !== 'p-bilocali-e-centro') throw new Error('slug inatteso: ' + profileIdFromName('Bilocali È Centro!'));
  if (profileIdFromName('') !== null) throw new Error('slug vuoto non null');
});
await test('sanitizeProfileName: trim, crop, controlli rimossi', () => {
  const s = sanitizeProfileName('  nome\u0007con\ttest  ');
  if (s !== 'nome con test') throw new Error('sanitize inattesa: ' + JSON.stringify(s));
  if (sanitizeProfileName('x'.repeat(200)).length !== 60) throw new Error('crop mancante');
});
await test('toApplyProfile / collectFilters', () => {
  const ap = toApplyProfile(normalizeProfile({ id: 'big', name: 'B', kind: 'vendita', params_json: JSON.stringify(DEFAULT_PROFILES_BY_ID.mic.params), built_in: 1, status: 'active' }));
  if (ap.label !== 'MIC' || ap.maxPrezzo !== 130000 || ap.maxKm !== 3) throw new Error('mapping vendita errato: ' + JSON.stringify(ap));
  const col = toApplyProfile(normalizeProfile({ id: 'colline', name: 'C', kind: 'colli', params_json: JSON.stringify(DEFAULT_PROFILES_BY_ID.colline.params), built_in: 1, status: 'active' }));
  if (col.prezzoMax !== 40000 || col.comuni.length !== 28) throw new Error('mapping colli errato');
  const f = collectFilters({ params: { collect: { maxPrice: '180000', minAreaSqm: null } } }, { maxPrice: 170000, minAreaSqm: 20 });
  if (f.maxPrice !== 180000 || f.minAreaSqm !== 20 || !Object.isFrozen(f)) throw new Error('collectFilters errato: ' + JSON.stringify(f));
});
await test('LIMITS sanità: soglie coerenti (min < max)', () => {
  for (const [k, v] of Object.entries(LIMITS)) if (!(v.min >= 0 && v.max > v.min)) throw new Error(`limite ${k} incoerente`);
});

console.log('D1: migrazioni, CRUD, audit');
await test('0015+0017 seminano i 5 profili di base attivi e built_in', async () => {
  const { db } = freshDb();
  const rows = await listProfiles(db, { includeDeleted: true });
  if (rows.length !== 5) throw new Error(`attesi 5 profili, trovati ${rows.length}`);
  if (!rows.every((p) => p.builtIn && p.status === 'active' && p.valid)) throw new Error('righe seed non coerenti');
  const big = await getProfileRow(db, 'big');
  if (big.paramsHash !== profileHash('vendita', DEFAULT_PROFILES_BY_ID.big.params)) throw new Error('hash seed ≠ default');
  const abit = await getProfileRow(db, 'abitazione');
  if (abit.paramsHash !== profileHash('vendita', DEFAULT_PROFILES_BY_ID.abitazione.params)) {
    throw new Error('hash seed ABITAZIONE ≠ default');
  }
  if (!abit.valid || abit.params.family !== 'abitazione') throw new Error('seed ABITAZIONE non coerente');
});
await test('seedDefaultProfiles è idempotente', async () => {
  const { db } = freshDb();
  const res = await seedDefaultProfiles(db, 1);
  if (res.inserted !== 0) throw new Error('seed ha reinserito righe esistenti: ' + res.inserted);
  if ((await listProfiles(db, { includeDeleted: true })).length !== 5) throw new Error('conteggio cambiato');
});
await test('createProfile: id dal nome, params validati, audit con actor', async () => {
  const { db } = freshDb();
  const p = await createProfile(db, { name: 'Bilocali Centro', kind: 'vendita', params: { ...DEFAULT_PROFILES_BY_ID.sma.params, maxPrezzo: 160000 } }, 'proprietario', 1000);
  if (p.id !== 'p-bilocali-centro') throw new Error('id inatteso: ' + p.id);
  if (p.builtIn || p.params.maxPrezzo !== 160000) throw new Error('profilo creato errato');
  const a = await listProfileAudit(db);
  if (a.length !== 1 || a[0].action !== 'create' || a[0].actor !== 'proprietario' || a[0].at !== 1000) throw new Error('audit errato: ' + JSON.stringify(a));
  let dup = false;
  try { await createProfile(db, { id: 'p-bilocali-centro', name: 'Altro', kind: 'vendita', params: DEFAULT_PROFILES_BY_ID.sma.params }, 'proprietario', 1001); } catch { dup = true; }
  if (!dup) throw new Error('id esplicito duplicato non rifiutato');
});
await test('createProfile con nome uguale genera suffisso -2 (non fallisce)', async () => {
  const { db } = freshDb();
  await createProfile(db, { name: 'Doppio', kind: 'vendita', params: DEFAULT_PROFILES_BY_ID.big.params }, 'a', 1);
  const b = await createProfile(db, { name: 'Doppio', kind: 'vendita', params: DEFAULT_PROFILES_BY_ID.big.params }, 'a', 2);
  if (b.id !== 'p-doppio-2') throw new Error('suffisso inatteso: ' + b.id);
});
await test('createProfile rifiuta params non validi e non scrive nulla', async () => {
  const { db } = freshDb();
  let err = null;
  try { await createProfile(db, { name: 'Rotto', kind: 'vendita', params: { ...DEFAULT_PROFILES_BY_ID.big.params, maxPrezzo: 1 } }, 'a', 1); } catch (e) { err = e; }
  if (!err) throw new Error('params fuori range accettati');
  if ((await listProfiles(db, { includeDeleted: true })).length !== 5) throw new Error('riga creata nonostante errore');
  if ((await listProfileAudit(db)).length !== 0) throw new Error('audit scritto nonostante errore');
});
await test('saveProfile: cambia solo quando diverso, audit solo se changed', async () => {
  const { db } = freshDb();
  const same = await saveProfile(db, 'big', { name: 'Split BIG', params: DEFAULT_PROFILES_BY_ID.big.params }, 'proprietario', 1000);
  if (same.changed) throw new Error('changed true senza modifiche');
  if ((await listProfileAudit(db)).length !== 0) throw new Error('audit scritto per no-op');
  const mod = await saveProfile(db, 'big', { params: { ...DEFAULT_PROFILES_BY_ID.big.params, maxPrezzo: 175000, collect: { maxPrice: 185000, minAreaSqm: 20 } } }, 'collaboratore', 2000);
  if (!mod.changed || mod.profile.params.maxPrezzo !== 175000) throw new Error('modifica non applicata');
  const a = await listProfileAudit(db);
  if (a.length !== 1 || a[0].action !== 'save' || a[0].actor !== 'collaboratore') throw new Error('audit save errato');
  if (a[0].before.params.maxPrezzo !== 170000 || a[0].after.params.maxPrezzo !== 175000) throw new Error('before/after audit errati');
  if (a[0].after.paramsHash === a[0].before.paramsHash) throw new Error('hash non cambiato');
});
await test('saveProfile su profilo eliminato o inesistente: errore', async () => {
  const { db } = freshDb();
  await deleteProfile(db, 'mic', 'proprietario', 10);
  let e1 = false; try { await saveProfile(db, 'mic', { name: 'x' }, 'a', 11); } catch { e1 = true; }
  let e2 = false; try { await saveProfile(db, 'nope', { name: 'x' }, 'a', 11); } catch { e2 = true; }
  if (!e1 || !e2) throw new Error('salvataggio su eliminato/inesistente non rifiutato');
});
await test('deleteProfile: soft delete, fuori elenco attivi, visibile con includeDeleted', async () => {
  const { db } = freshDb();
  const del = await deleteProfile(db, 'sma', 'proprietario', 500);
  if (del.status !== 'deleted' || del.deletedAt !== 500) throw new Error('soft delete errata');
  const active = await listProfiles(db);
  if (active.some((p) => p.id === 'sma')) throw new Error('eliminato ancora tra gli attivi');
  const allRows = await listProfiles(db, { includeDeleted: true });
  if (!allRows.some((p) => p.id === 'sma' && p.status === 'deleted')) throw new Error('eliminato assente da includeDeleted');
  let again = false; try { await deleteProfile(db, 'sma', 'a', 501); } catch { again = true; }
  if (!again) throw new Error('doppia eliminazione non rifiutata');
  const a = await listProfileAudit(db);
  if (a[0].action !== 'delete' || a[0].after.status !== 'deleted') throw new Error('audit delete errato');
});
await test('restoreDefaultProfiles: ricrea il base eliminato e riporta i parametri ai default (custom intatti)', async () => {
  const { db } = freshDb();
  await deleteProfile(db, 'sma', 'proprietario', 100);
  await saveProfile(db, 'big', { params: { ...DEFAULT_PROFILES_BY_ID.big.params, maxPrezzo: 180000, collect: { maxPrice: 190000, minAreaSqm: 20 } } }, 'proprietario', 101);
  await createProfile(db, { name: 'Mio', kind: 'colli', params: DEFAULT_PROFILES_BY_ID.colline.params }, 'proprietario', 102);
  const res = await restoreDefaultProfiles(db, 'proprietario', 103);
  if (res.restored.sort().join(',') !== 'big,sma') throw new Error('restored inatteso: ' + res.restored);
  const attivi = await listProfiles(db);
  if (attivi.length !== 6) throw new Error('attesi 5 base + 1 custom, trovati ' + attivi.length);
  const big = await getProfileRow(db, 'big');
  if (big.params.maxPrezzo !== 170000) throw new Error('big non riportato al default');
  const sma = await getProfileRow(db, 'sma');
  if (sma.status !== 'active' || sma.builtIn !== true) throw new Error('sma non ripristinato correttamente');
  if (!attivi.some((p) => p.id === 'p-mio')) throw new Error('profilo custom perso');
});
await test('restoreDefaultProfiles: seconda chiamata senza cambi = restored vuoto', async () => {
  const { db } = freshDb();
  await restoreDefaultProfiles(db, 'a', 10);
  const res = await restoreDefaultProfiles(db, 'a', 20);
  if (res.restored.length !== 0) throw new Error('restored non vuoto a profili già default: ' + res.restored);
});
await test('loadActiveProfilesSafe: fallback ai default se la tabella non esiste', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const res = await loadActiveProfilesSafe(dbLike(sqlite));
  if (res.source !== 'defaults' || res.profiles.length !== 5) throw new Error('fallback errato: ' + JSON.stringify({ source: res.source, n: res.profiles.length }));
  const { db } = freshDb();
  const res2 = await loadActiveProfilesSafe(db);
  if (res2.source !== 'd1' || res2.profiles.length !== 5) throw new Error('lettura D1 errata');
});
await test('listProfileAudit: ordina dal più recente e tronca before/after', async () => {
  const { db } = freshDb();
  await saveProfile(db, 'big', { params: { ...DEFAULT_PROFILES_BY_ID.big.params, maxPrezzo: 171000, collect: { maxPrice: 180000, minAreaSqm: 20 } } }, 'a', 1000);
  await saveProfile(db, 'big', { params: { ...DEFAULT_PROFILES_BY_ID.big.params, maxPrezzo: 172000, collect: { maxPrice: 180000, minAreaSqm: 20 } } }, 'a', 2000);
  const a = await listProfileAudit(db, { limit: 5 });
  if (a.length !== 2 || a[0].at !== 2000) throw new Error('ordine audit errato');
  if (a[0].after.params.maxPrezzo !== 172000) throw new Error('after errato');
});

console.log('Worker: moduli importati da functions/api/profiles.js senza import Node');
await test('profiles.js e moduli transitivi non usano fs/path/node:', async () => {
  const files = [
    'functions/api/profiles.js', 'core/profiles.mjs', 'core/profiles-defaults.mjs',
    'core/profiles-db.mjs', 'core/site-auth.mjs', 'core/crm.mjs',
  ];
  for (const f of files) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
    const imports = [...src.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    for (const imp of imports) {
      if (imp.startsWith('node:') || /^(fs|path|os|child_process|crypto|url)$/.test(imp)) {
        throw new Error(`${f} importa moduli Node (${imp})`);
      }
    }
  }
});
await test('profiles-defaults.mjs e profiles-db.mjs: nessun import di colli-config/filters/d1-api', async () => {
  for (const f of ['core/profiles-defaults.mjs', 'core/profiles.mjs', 'core/profiles-db.mjs']) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
    const imports = [...src.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]).join(' ');
    for (const bad of ['colli-config', 'filters.mjs', 'd1-api', 'area-designata']) {
      if (imports.includes(bad)) throw new Error(`${f} importa ${bad}`);
    }
  }
});

console.log(`\n${passed} test superati${process.exitCode ? ' (con fallimenti)' : ''}`);
