import fs from 'node:fs';
import path from 'node:path';
import { fileBelongsToProfile, parseOutputName } from './profile-files.mjs';

// Newest first; equal mtimes use the filename, independently of directory order.
export function listOutputFiles(dir, pattern = /^annunci-.*\.json$/i) {
  let names;
  try { names = fs.readdirSync(dir); }
  catch (e) { if (['ENOENT', 'ENOTDIR'].includes(e.code)) return []; throw e; }
  const files = [];
  for (const name of names) {
    pattern.lastIndex = 0;
    if (!pattern.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const stat = fs.statSync(file);
      if (stat.isFile()) files.push({ name, path: file, mtimeMs: stat.mtimeMs });
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return files.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}

// File di output del profilo: suffissati col suo id +, per i profili di base,
// i legacy senza suffisso (archivio unico: nessuna cartella per profilo).
export function listProfileOutputFiles(dir, profileId, pattern = /^annunci-.*\.json$/i) {
  const all = listOutputFiles(dir, pattern);
  if (!profileId) return all;
  return all.filter((f) => fileBelongsToProfile(f.name, profileId));
}

export const latestOutputFile = (dir, pattern) => listOutputFiles(dir, pattern)[0]?.path ?? null;
export const latestPortalOutput = (root, portal) => latestOutputFile(path.join(root, portal, 'output'));
export const latestProfilePortalOutput = (root, portal, profileId) =>
  listProfileOutputFiles(path.join(root, portal, 'output'), profileId)[0]?.path ?? null;

export function latestCompletePortalOutput(root, portal, { log = () => {}, profileId = null } = {}) {
  const dir = path.join(root, portal, 'output');
  for (const file of listProfileOutputFiles(dir, profileId)) {
    const parsed = parseOutputName(file.name);
    const stamp = parsed?.stamp;
    if (!stamp) continue;
    const summaryPath = path.join(
      dir,
      parsed.profileId ? `run-summary-${stamp}-${parsed.profileId}.json` : `run-summary-${stamp}.json`,
    );
    if (!fs.existsSync(summaryPath)) return file.path;

    let summary;
    try {
      summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
    } catch (e) {
      throw new Error(`Riepilogo scrape non leggibile (${summaryPath}): ${e.message}`);
    }
    if (summary.blocked || summary.partial || summary.error || !Number.isFinite(Number(summary.ads)) || Number(summary.ads) <= 0) {
      log(`[skip parziale] ${portal}: ${file.name} (${summary.blocked || summary.error || 'raccolta incompleta o vuota'})`);
      continue;
    }
    return file.path;
  }
  return null;
}

// File mtimes also change when filters are reapplied: they are not scrape dates.
export function observationTime(ads, now = Date.now()) {
  const times = ads.map((a) => typeof a?.scrapedAt === 'string' ? Date.parse(a.scrapedAt) : NaN)
    .filter((t) => Number.isFinite(t) && t > 0 && t <= now);
  return times.length ? new Date(times.reduce((latest, t) => Math.max(latest, t), 0)).toISOString() : null;
}
