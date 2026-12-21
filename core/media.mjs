// ---------------------------------------------------------------------------
// Archivio media locale: scarica su disco foto e PDF degli annunci con
// manifest per annuncio (cache permanente per URL) e pulizia protetta.
// API pure (paths, manifest, collect) separate dall'IO (download, ensure,
// purge). Ogni IO è fail-safe: un annuncio/manifest corrotto non ferma il run.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MEDIA_CONFIG } from './media-config.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Nome componente sicuro per il filesystem (portale/id).
const safeName = (s) => String(s ?? '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || '_';

// sha1 breve dell'URL: nome file stabile, niente caratteri strani.
export function mediaFileName(url, ext = 'jpg') {
  const h = crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 12);
  return `${h}.${ext}`;
}

// Percorsi dell'archivio per un annuncio.
export function mediaPaths(rootDir, portale, id) {
  const dir = path.join(rootDir, MEDIA_CONFIG.dir, safeName(portale), safeName(id));
  return { dir, manifest: path.join(dir, 'manifest.json') };
}

// Manifest vuoto (version 1).
const emptyManifest = () => ({ version: 1, files: {} });

// Lettura fail-safe: assente/corrotto/struttura errata → manifest vuoto.
// `profiles` (D64): ultima vision per profilo di selezione — i media stanno in
// un archivio unico, il manifest ricorda chi li ha visti per ultimo.
export function loadManifest(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    if (!m || typeof m !== 'object' || typeof m.files !== 'object' || m.files === null) return emptyManifest();
    const out = { version: 1, files: m.files };
    if (m.profiles && typeof m.profiles === 'object') out.profiles = m.profiles;
    return out;
  } catch { return emptyManifest(); }
}

// Scrittura atomica (tmp + rename); ritorna false su errore, mai throw.
export function saveManifest(dir, manifest) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'manifest.json');
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2));
    fs.renameSync(tmp, file);
    return true;
  } catch { return false; }
}

// Estensione dal content-type, poi dall'URL; default jpg per le immagini.
function extFor(url, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('pdf')) return 'pdf';
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
  try {
    const p = new URL(url).pathname.toLowerCase();
    if (p.endsWith('.pdf')) return 'pdf';
    if (p.endsWith('.png')) return 'png';
    if (p.endsWith('.webp')) return 'webp';
    if (p.endsWith('.jpg') || p.endsWith('.jpeg')) return 'jpg';
  } catch { /* URL non parsabile: default */ }
  return 'jpg';
}

// Helper: entry PDF in base al contentType (fallback estensione file).
export function isPdf(entry) {
  if (!entry) return false;
  const ct = String(entry.contentType || '').toLowerCase();
  if (ct) return ct.includes('pdf');
  return String(entry.file || '').toLowerCase().endsWith('.pdf');
}

// Download con timeout, limite bytes, solo image/* e application/pdf.
// Scrittura atomica tmp+rename. Mai throw: ritorna sempre { ok, ... }.
export async function downloadMedia(url, destFile, { maxBytes, timeoutMs } = {}) {
  const timeout = timeoutMs ?? MEDIA_CONFIG.timeoutDownloadMs;
  const fail = (error) => ({ ok: false, bytes: 0, contentType: '', sha256: '', error });
  let tmp = '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!res.ok) return fail(`http-${res.status}`);
    const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const isImg = contentType.startsWith('image/');
    const isPdfCt = contentType === 'application/pdf';
    if (!isImg && !isPdfCt) return fail(`content-type:${contentType || 'sconosciuto'}`);
    // Limite in base al tipo reale (PDF più grandi delle foto).
    const limit = maxBytes ?? (isPdfCt ? MEDIA_CONFIG.maxBytesPdf : MEDIA_CONFIG.maxBytesFoto);

    // Stream con limite bytes: interrompe appena si supera la soglia.
    const chunks = [];
    let bytes = 0;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limit) { try { await reader.cancel(); } catch { /* ignore */ } return fail('max-bytes'); }
        chunks.push(Buffer.from(value));
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > limit) return fail('max-bytes');
      bytes = buf.byteLength;
      chunks.push(buf);
    }
    const body = Buffer.concat(chunks);
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');

    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    tmp = `${destFile}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, destFile);
    tmp = '';
    return { ok: true, bytes, contentType, sha256, error: '' };
  } catch (e) {
    return fail(e?.name === 'AbortError' ? 'timeout' : String(e?.message || e));
  } finally {
    clearTimeout(timer);
    if (tmp) { try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ } }
  }
}

// URL http(s) validi di un annuncio (fotoLista + foto + planimetrie), dedup.
export function adMediaUrls(ad) {
  const urls = [];
  const push = (u) => { if (typeof u === 'string' && /^https?:\/\//i.test(u)) urls.push(u); };
  try {
    if (Array.isArray(ad?.fotoLista)) ad.fotoLista.forEach(push);
    push(ad?.foto);
    if (Array.isArray(ad?.planimetrie)) ad.planimetrie.forEach((p) => push(p?.url));
  } catch { /* annuncio corrotto: quello che si è raccolto basta */ }
  return [...new Set(urls)];
}

// Set di tutti gli URL media referenziati da un array di annunci.
export function collectReferencedUrls(ads) {
  const set = new Set();
  for (const ad of Array.isArray(ads) ? ads : []) {
    for (const u of adMediaUrls(ad)) set.add(u);
  }
  return set;
}

// Assicura su disco i media di un annuncio. Cache permanente per URL:
// le foto già nel manifest E su disco non si riscaricano MAI.
export async function ensureMedia(ad, { rootDir = process.cwd(), log = () => {}, maxParallel, pausaMs, profileId = null } = {}) {
  const out = { foto: [], pdf: [], nuovi: 0, falliti: 0 };
  const urls = adMediaUrls(ad);
  if (!urls.length) return out;
  const { dir, manifest: manifestFile } = mediaPaths(rootDir, ad?.portale, ad?.id);
  let manifest;
  try { manifest = loadManifest(dir); } catch { manifest = emptyManifest(); }
  const now = new Date().toISOString();
  const referenced = new Set(urls);
  const parallel = Math.max(1, maxParallel ?? MEDIA_CONFIG.maxParallel);
  const [pausaMin, pausaMax] = pausaMs ?? MEDIA_CONFIG.pausaMs;

  // URL spariti dall'annuncio: missingRuns++ (la pulizia decide a soglia).
  // Archivio unico (D64): il conteggio vale per il profilo che sta guardando
  // l'annuncio — il run di un altro profilo fa ripartire il conteggio da 1.
  for (const [u, entry] of Object.entries(manifest.files)) {
    if (!referenced.has(u) && entry) {
      entry.missingRuns = entry.missingProfile === profileId ? (entry.missingRuns || 0) + 1 : 1;
      entry.missingProfile = profileId;
    }
  }

  // Mancanti = non nel manifest oppure entry senza file su disco.
  const missing = urls.filter((u) => {
    const e = manifest.files[u];
    return !e || !e.file || !fs.existsSync(path.join(dir, e.file));
  });

  // Worker pool gentile: max parallel in volo, pausa random tra i download.
  let idx = 0;
  const worker = async () => {
    while (idx < missing.length) {
      const u = missing[idx++];
      // Limite bytes scelto da downloadMedia sul content-type reale.
      const r = await downloadMedia(u, path.join(dir, mediaFileName(u, extFor(u, ''))), {
        timeoutMs: MEDIA_CONFIG.timeoutDownloadMs,
      });
      if (r.ok) {
        // Nome file coerente col content-type reale (es. URL senza estensione).
        const ext = extFor(u, r.contentType);
        let file = mediaFileName(u, ext);
        const current = path.join(dir, mediaFileName(u, extFor(u, '')));
        if (file !== mediaFileName(u, extFor(u, ''))) {
          try { fs.renameSync(current, path.join(dir, file)); }
          catch { file = mediaFileName(u, extFor(u, '')); }
        }
        manifest.files[u] = {
          file, bytes: r.bytes, contentType: r.contentType, sha256: r.sha256,
          scaricatoIl: now, ultimoReferenziatoIl: now, missingRuns: 0,
        };
        out.nuovi++;
      } else {
        out.falliti++;
        log(`media: download fallito ${u} (${r.error})`);
      }
      if (idx < missing.length) await sleep(pausaMin + Math.random() * Math.max(0, pausaMax - pausaMin));
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, missing.length) }, worker));

  // Referenziati presenti: aggiorna timestamp e azzera missingRuns.
  for (const u of urls) {
    const e = manifest.files[u];
    if (e) { e.ultimoReferenziatoIl = now; e.missingRuns = 0; e.missingProfile = null; }
  }
  // Ultima vision per profilo: serve alla pulizia mirata (--purge <id>).
  if (profileId) {
    if (!manifest.profiles || typeof manifest.profiles !== 'object') manifest.profiles = {};
    manifest.profiles[profileId] = now;
  }
  saveManifest(dir, manifest);

  for (const u of urls) {
    const e = manifest.files[u];
    if (!e?.file) continue;
    const item = { url: u, file: path.join(dir, e.file), contentType: e.contentType || '' };
    (isPdf(e) ? out.pdf : out.foto).push(item);
  }
  return out;
}

// Rimozione ricorsiva delle directory vuote fino a stopDir (esclusa).
function pruneEmptyDirs(dir, stopDir) {
  let cur = dir;
  while (cur && path.resolve(cur) !== path.resolve(stopDir)) {
    try {
      if (fs.readdirSync(cur).length > 0) break;
      fs.rmdirSync(cur);
    } catch { break; }
    cur = path.dirname(cur);
  }
}

// Pulizia protetta dell'archivio:
// - entry con missingRuns >= soglia E url non referenziato → file + entry via;
// - file su disco in nessun manifest con mtime > N giorni → orfani via;
// - directory vuote rimosse. dryRun non cancella nulla.
export async function purgeMedia({ rootDir = process.cwd(), referencedUrls = new Set(), log = () => {}, dryRun = false, profileId = null } = {}) {
  // `profileId` (D64): pulizia di un solo profilo. Archivio unico: si cancella
  // solo ciò che quel profilo ha smesso di referenziare, mai i media che un
  // altro profilo continua a usare.
  const out = { rimossi: 0, bytesLiberati: 0, orfani: 0 };
  const mediaRoot = path.join(rootDir, MEDIA_CONFIG.dir);
  const referenced = referencedUrls instanceof Set ? referencedUrls : new Set(referencedUrls || []);
  const sogliaOrfaniMs = MEDIA_CONFIG.purgeOrfaniGiorni * 86400000;
  const now = Date.now();

  let portali = [];
  try { portali = fs.readdirSync(mediaRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); }
  catch { return out; } // archivio assente: niente da pulire

  for (const portale of portali) {
    const portaleDir = path.join(mediaRoot, portale);
    let ids = [];
    try { ids = fs.readdirSync(portaleDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); }
    catch { continue; }

    for (const id of ids) {
      const dir = path.join(portaleDir, id);
      const manifest = loadManifest(dir);
      const keep = new Set(['manifest.json']);
      let changed = false;

      for (const [u, entry] of Object.entries(manifest.files)) {
        if (!entry?.file) { delete manifest.files[u]; changed = true; continue; }
        keep.add(entry.file);
        // Archivio unico (D64): la soglia vale solo per lo streak di QUESTO
        // profilo — i media visti da un altro profilo non si toccano.
        const proprio = !profileId || entry.missingProfile === profileId;
        const stale = proprio && (entry.missingRuns || 0) >= MEDIA_CONFIG.purgeMissingRuns && !referenced.has(u);
        if (!stale) continue;
        const file = path.join(dir, entry.file);
        let bytes = entry.bytes || 0;
        try { bytes = fs.statSync(file).size; } catch { /* file già assente */ }
        if (!dryRun) {
          try { fs.rmSync(file, { force: true }); } catch { /* best effort */ }
          delete manifest.files[u];
          changed = true;
        }
        out.rimossi++;
        out.bytesLiberati += bytes;
        log(`media: rimosso ${u} (missingRuns=${entry.missingRuns})${dryRun ? ' [dry-run]' : ''}`);
      }
      if (changed && !dryRun) saveManifest(dir, manifest);

      // Orfani: file su disco non in alcun manifest, vecchi oltre soglia.
      let files = [];
      try { files = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name); }
      catch { continue; }
      for (const name of files) {
        if (keep.has(name) || name.includes('.tmp-')) continue;
        const file = path.join(dir, name);
        let st;
        try { st = fs.statSync(file); } catch { continue; }
        if (now - st.mtimeMs <= sogliaOrfaniMs) continue;
        if (!dryRun) { try { fs.rmSync(file, { force: true }); } catch { /* best effort */ } }
        out.orfani++;
        out.bytesLiberati += st.size;
        log(`media: orfano rimosso ${file}${dryRun ? ' [dry-run]' : ''}`);
      }

      if (!dryRun) pruneEmptyDirs(dir, mediaRoot);
    }
    if (!dryRun) pruneEmptyDirs(portaleDir, mediaRoot);
  }
  return out;
}
// ---------------------------------------------------------------------------
// Eliminazione TOTALE dei media di un profilo (D65, purge dopo «Elimina
// profilo»). Archivio unico: un file si rimuove solo se il profilo è
// registrato in `manifest.profiles` E nessun ALTRO profilo lo ha come
// `missingProfile`; un manifest che cita SOLO questo profilo viene rimosso
// per intero (annuncio sparito da ogni altro fronte).
// Restituisce i statistics di cancellazione; `dryRun` non cancella nulla.
// ---------------------------------------------------------------------------
export function purgeMediaForProfile({ rootDir = process.cwd(), profileId, log = () => {}, dryRun = false } = {}) {
  const out = { annunci: 0, rimossi: 0, bytesLiberati: 0, manifestRimossi: 0 };
  if (!profileId) throw new Error('purgeMediaForProfile: profileId obbligatorio');
  const mediaRoot = path.join(rootDir, MEDIA_CONFIG.dir);
  let portali = [];
  try { portali = fs.readdirSync(mediaRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); }
  catch { return out; }

  for (const portale of portali) {
    const portaleDir = path.join(mediaRoot, portale);
    let ids = [];
    try { ids = fs.readdirSync(portaleDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); }
    catch { continue; }

    for (const id of ids) {
      const dir = path.join(portaleDir, id);
      const manifest = loadManifest(dir);
      const profili = manifest.profiles && typeof manifest.profiles === 'object' ? manifest.profiles : {};
      if (!Object.prototype.hasOwnProperty.call(profili, profileId)) continue;
      out.annunci++;
      const altri = new Set(Object.keys(profili).filter((p) => p !== profileId));
      for (const [u, entry] of Object.entries(manifest.files)) {
        if (!entry?.file) continue;
        // Un altro profilo ha smarrito questo URL (streak attivo): il file serve ancora.
        if (altri.size && entry.missingProfile && entry.missingProfile !== profileId) continue;
        const file = path.join(dir, entry.file);
        let bytes = entry.bytes || 0;
        try { bytes = fs.statSync(file).size; } catch { /* già assente */ }
        if (!dryRun) { try { fs.rmSync(file, { force: true }); } catch { /* best effort */ } }
        delete manifest.files[u];
        out.rimossi++;
        out.bytesLiberati += bytes;
      }
      delete manifest.profiles[profileId];
      const rimasti = Object.keys(manifest.profiles || {}).length;
      if (!rimasti) {
        if (!dryRun) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
        out.manifestRimossi++;
        continue;
      }
      if (!dryRun) saveManifest(dir, manifest);
      log(`media: ${portale}/${id}: ${Object.keys(manifest.files).length} file restano ad altri profili`);
    }
    if (!dryRun) pruneEmptyDirs(portaleDir, mediaRoot);
  }
  return out;
}
