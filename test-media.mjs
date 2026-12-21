// Test offline dell'archivio media locale (core/media.mjs).
// fetch mockato, dir temporanea, nessuna richiesta di rete.
// Uso: node test-media.mjs

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  mediaPaths, mediaFileName, loadManifest, saveManifest,
  downloadMedia, ensureMedia, collectReferencedUrls, purgeMedia, isPdf,
} from './core/media.mjs';
import { MEDIA_CONFIG } from './core/media-config.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-media-'));
const realFetch = global.fetch;
let n = 0;
const okAsync = async (name, fn) => { await fn(); n++; console.log(`✅ ${name}`); };

// Mock fetch: Response reale (body stream) su buffer finti.
const jpgBytes = crypto.randomBytes(2048);
const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.4 '), crypto.randomBytes(1024)]);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
let fetchCalls = [];
function mockFetch(handler) {
  fetchCalls = [];
  global.fetch = async (url, opts) => {
    fetchCalls.push(String(url));
    return handler(String(url), opts);
  };
}
const respond = (buf, ct) => new Response(buf, { status: 200, headers: { 'content-type': ct } });

// Annuncio di prova.
const U1 = 'https://cdn.example.com/foto/aaa.jpg';
const U2 = 'https://cdn.example.com/foto/bbb.jpg';
const U3 = 'https://cdn.example.com/foto/ccc.jpg';
const UPDF = 'https://cdn.example.com/brochure.pdf';
const ad = () => ({
  portale: 'testportale', id: 'ann-1',
  foto: U1, fotoLista: [U1, U2],
  planimetrie: [{ url: UPDF, caption: 'brochure' }, { url: '', caption: 'vuota' }],
});
const opts = { rootDir: root, pausaMs: [0, 0], log: () => {} };

try {
  // --- mediaPaths / manifest ---

  await okAsync('mediaPaths: dir e manifest sotto media/<portale>/<id>', async () => {
    const p = mediaPaths(root, 'testportale', 'ann-1');
    assert.equal(p.dir, path.join(root, 'media', 'testportale', 'ann-1'));
    assert.equal(p.manifest, path.join(p.dir, 'manifest.json'));
    assert.match(mediaFileName(U1), /^[a-f0-9]{12}\.jpg$/);
  });

  await okAsync('loadManifest: assente o corrotto → manifest vuoto', async () => {
    const dir = path.join(root, 'media', 'x', 'y');
    assert.deepEqual(loadManifest(dir), { version: 1, files: {} });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest.json'), '{ rotto…');
    assert.deepEqual(loadManifest(dir), { version: 1, files: {} });
  });

  // --- (a) download ok jpg ---

  await okAsync('(a) download jpg ok → file su disco, sha256 verificabile', async () => {
    mockFetch(() => respond(jpgBytes, 'image/jpeg'));
    const dest = path.join(root, 'dl', mediaFileName(U1));
    const r = await downloadMedia(U1, dest);
    assert.equal(r.ok, true);
    assert.equal(r.bytes, jpgBytes.length);
    assert.equal(r.contentType, 'image/jpeg');
    assert.equal(r.sha256, sha256(jpgBytes));
    assert.deepEqual(fs.readFileSync(dest), jpgBytes);
    // niente tmp residui
    assert.equal(fs.readdirSync(path.dirname(dest)).length, 1);
  });

  // --- (b) content-type inatteso ---

  await okAsync('(b) content-type text/html → rifiutato, nessun file', async () => {
    mockFetch(() => respond(Buffer.from('<html></html>'), 'text/html'));
    const dest = path.join(root, 'dl', 'html.jpg');
    const r = await downloadMedia(U1, dest);
    assert.equal(r.ok, false);
    assert.match(r.error, /content-type/);
    assert.equal(fs.existsSync(dest), false);
  });

  // --- (c) oltre maxBytes ---

  await okAsync('(c) oltre maxBytes → rifiutato, nessun file', async () => {
    mockFetch(() => respond(crypto.randomBytes(4096), 'image/jpeg'));
    const dest = path.join(root, 'dl', 'grande.jpg');
    const r = await downloadMedia(U1, dest, { maxBytes: 1024 });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'max-bytes');
    assert.equal(fs.existsSync(dest), false);
  });

  await okAsync('download: errore di rete → ok:false, mai throw', async () => {
    mockFetch(() => { throw new Error('rete giù'); });
    const r = await downloadMedia(U1, path.join(root, 'dl', 'rotto.jpg'));
    assert.equal(r.ok, false);
    assert.match(r.error, /rete giù/);
  });

  // --- (d) cache permanente: 0 nuovi download ---

  await okAsync('(d prima parte) ensureMedia scarica foto + PDF, salta url vuoti', async () => {
    mockFetch((u) => respond(u.endsWith('.pdf') ? pdfBytes : jpgBytes, u.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'));
    const out = await ensureMedia(ad(), opts);
    assert.equal(out.nuovi, 3); // U1, U2, UPDF (U1 deduplicata foto/fotoLista)
    assert.equal(out.falliti, 0);
    assert.equal(out.foto.length, 2);
    assert.equal(out.pdf.length, 1);
    assert.equal(fetchCalls.length, 3);
    const { dir } = mediaPaths(root, 'testportale', 'ann-1');
    const m = loadManifest(dir);
    assert.equal(Object.keys(m.files).length, 3);
    assert.equal(m.files[U1].sha256, sha256(jpgBytes));
    assert.equal(m.files[U1].missingRuns, 0);
    assert.ok(m.files[U1].scaricatoIl);
    assert.ok(isPdf(m.files[UPDF]));
    assert.ok(!isPdf(m.files[U1]));
    for (const item of [...out.foto, ...out.pdf]) assert.ok(fs.existsSync(item.file));
  });

  await okAsync('(d) foto già su disco → 0 nuovi download, fetch non chiamato', async () => {
    mockFetch(() => { throw new Error('fetch non doveva essere chiamato'); });
    const out = await ensureMedia(ad(), opts);
    assert.equal(out.nuovi, 0);
    assert.equal(out.falliti, 0);
    assert.equal(fetchCalls.length, 0);
    assert.equal(out.foto.length, 2);
    assert.equal(out.pdf.length, 1);
  });

  // --- (e) URL nuovo scaricato, URL sparito → missingRuns++ ---

  await okAsync('(e) URL nuovo → scaricato; URL sparito → missingRuns incrementato', async () => {
    mockFetch(() => respond(jpgBytes, 'image/jpeg'));
    const a = ad();
    a.fotoLista = [U1, U3]; // U2 sparisce, U3 nuova
    a.foto = U1;
    const out = await ensureMedia(a, opts);
    assert.equal(out.nuovi, 1);
    assert.deepEqual(fetchCalls, [U3]);
    const { dir } = mediaPaths(root, 'testportale', 'ann-1');
    const m = loadManifest(dir);
    assert.equal(m.files[U2].missingRuns, 1);
    assert.equal(m.files[U3].missingRuns, 0);
    assert.ok(m.files[U1].ultimoReferenziatoIl);
    // secondo run senza U2: missingRuns sale ancora
    await ensureMedia(a, opts);
    assert.equal(loadManifest(dir).files[U2].missingRuns, 2);
  });

  await okAsync('collectReferencedUrls: unione foto/fotoLista/planimetrie, solo http(s)', async () => {
    const set = collectReferencedUrls([ad(), null, { foto: 'ftp://no', planimetrie: [{ url: '' }] }]);
    assert.deepEqual([...set].sort(), [U1, U2, UPDF].sort());
  });

  await okAsync('annuncio corrotto non ferma ensureMedia', async () => {
    const out = await ensureMedia({ portale: 'p', id: 'rotto', fotoLista: 'non-array', planimetrie: [null, 42] }, opts);
    assert.equal(out.nuovi, 0);
    assert.equal(out.falliti, 0);
  });

  // --- (f) purge: soglia missingRuns + referenziati protetti ---

  // Archivio di prova indipendente con 3 entry.
  const pDir = mediaPaths(root, 'purgeportale', 'ann-9').dir;
  const mkEntry = (dir, url, missingRuns, bytes = 10) => {
    const file = mediaFileName(url);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), Buffer.alloc(bytes));
    return [url, { file, bytes, contentType: 'image/jpeg', sha256: '', scaricatoIl: '', ultimoReferenziatoIl: '', missingRuns }];
  };
  const UA = 'https://cdn.example.com/purge/a.jpg';
  const UB = 'https://cdn.example.com/purge/b.jpg';
  const UC = 'https://cdn.example.com/purge/c.jpg';

  await okAsync('(f) missingRuns=3 non referenziato → via; =2 → resta; referenziato → resta', async () => {
    const m = { version: 1, files: Object.fromEntries([
      mkEntry(pDir, UA, 3),  // non referenziato, a soglia → cancella
      mkEntry(pDir, UB, 2),  // sotto soglia → conserva
      mkEntry(pDir, UC, 9),  // referenziato → conserva anche con missingRuns alto
    ]) };
    saveManifest(pDir, m);
    const out = await purgeMedia({ rootDir: root, referencedUrls: new Set([UC]), log: () => {} });
    assert.equal(out.rimossi, 1);
    assert.equal(out.bytesLiberati, 10);
    assert.equal(fs.existsSync(path.join(pDir, mediaFileName(UA))), false);
    assert.ok(fs.existsSync(path.join(pDir, mediaFileName(UB))));
    assert.ok(fs.existsSync(path.join(pDir, mediaFileName(UC))));
    const after = loadManifest(pDir);
    assert.equal(after.files[UA], undefined);
    assert.ok(after.files[UB]);
    assert.ok(after.files[UC]);
  });

  // --- (g) orfani: vecchio via, recente resta ---

  await okAsync('(g) orfano vecchio → cancellato; orfano recente → conservato', async () => {
    const vecchio = path.join(pDir, 'orfano-vecchio.jpg');
    const recente = path.join(pDir, 'orfano-recente.jpg');
    fs.writeFileSync(vecchio, Buffer.alloc(7));
    fs.writeFileSync(recente, Buffer.alloc(5));
    const old = new Date(Date.now() - (MEDIA_CONFIG.purgeOrfaniGiorni + 1) * 86400000);
    fs.utimesSync(vecchio, old, old);
    const out = await purgeMedia({ rootDir: root, referencedUrls: new Set(), log: () => {} });
    assert.equal(out.orfani, 1);
    assert.equal(fs.existsSync(vecchio), false);
    assert.ok(fs.existsSync(recente));
  });

  // --- (h) dryRun non cancella nulla ---

  await okAsync('(h) dryRun: conteggi sì, cancellazioni no', async () => {
    const dDir = mediaPaths(root, 'dryportale', 'ann-d').dir;
    const UD = 'https://cdn.example.com/dry/d.jpg';
    const m = { version: 1, files: Object.fromEntries([mkEntry(dDir, UD, 5)]) };
    saveManifest(dDir, m);
    const orfano = path.join(dDir, 'orfano-dry.jpg');
    fs.writeFileSync(orfano, Buffer.alloc(3));
    const old = new Date(Date.now() - 60 * 86400000);
    fs.utimesSync(orfano, old, old);
    const out = await purgeMedia({ rootDir: root, referencedUrls: new Set(), dryRun: true, log: () => {} });
    assert.equal(out.rimossi, 1);
    assert.equal(out.orfani, 1);
    assert.ok(fs.existsSync(path.join(dDir, mediaFileName(UD))));
    assert.ok(fs.existsSync(orfano));
    assert.ok(loadManifest(dDir).files[UD]); // manifest intatto
  });

  await okAsync('purge: directory vuote rimosse, archivio assente → risultato vuoto', async () => {
    const empty = path.join(root, 'media', 'vuotoportale', 'ann-vuoto');
    fs.mkdirSync(empty, { recursive: true });
    await purgeMedia({ rootDir: root, referencedUrls: new Set(), log: () => {} });
    assert.equal(fs.existsSync(path.join(root, 'media', 'vuotoportale')), false);
    const out = await purgeMedia({ rootDir: path.join(root, 'inesistente'), log: () => {} });
    assert.deepEqual(out, { rimossi: 0, bytesLiberati: 0, orfani: 0 });
  });

  // --- (i) archivio condiviso tra profili: streak per profilo e purge mirata ---

  await okAsync('media per profilo: missingRuns separato per profilo, purge mirata', async () => {
    mockFetch(() => respond(jpgBytes, 'image/jpeg'));
    const adm = { portale: 'pmedia', id: 'ann-p', foto: U1, fotoLista: [U1, U2] };
    const dir = mediaPaths(root, 'pmedia', 'ann-p').dir;

    const e1 = await ensureMedia(adm, { ...opts, profileId: 'mic' });
    assert.equal(e1.falliti, 0);
    assert.ok(loadManifest(dir).profiles.mic, 'etichetta profilo scritta nel manifest');

    // 'big' vede solo U1: U2 risulta mancante per il suo profilo al primo passaggio
    const e2 = await ensureMedia({ ...adm, fotoLista: [U1] }, { ...opts, profileId: 'big' });
    assert.equal(e2.falliti, 0);
    let man = loadManifest(dir);
    assert.equal(man.files[U2].missingProfile, 'big');
    assert.equal(man.files[U2].missingRuns, 1);
    assert.ok(man.profiles.big);

    // 'mic' che rivede U2 resetta lo streak
    await ensureMedia(adm, { ...opts, profileId: 'mic' });
    man = loadManifest(dir);
    assert.equal(man.files[U2].missingRuns, 0);

    // Tre passaggi di 'big' senza U2 portano lo streak alla soglia di purge
    for (let i = 0; i < 3; i++) await ensureMedia({ ...adm, fotoLista: [U1] }, { ...opts, profileId: 'big' });
    assert.equal(loadManifest(dir).files[U2].missingRuns, 3);

    // La purge mirata di 'big' cancella solo U2, non U1
    const out = await purgeMedia({
      rootDir: root, referencedUrls: new Set([U1]), profileId: 'big', log: () => {},
    });
    assert.equal(out.rimossi, 1);
    assert.equal(fs.existsSync(path.join(dir, mediaFileName(U2))), false);
    assert.ok(fs.existsSync(path.join(dir, mediaFileName(U1))));
  });
} finally {
  global.fetch = realFetch;
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\ntest-media: ${n}/${n} OK`);