import fs from 'node:fs';
import path from 'node:path';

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

export const latestOutputFile = (dir, pattern) => listOutputFiles(dir, pattern)[0]?.path ?? null;
export const latestPortalOutput = (root, portal) => latestOutputFile(path.join(root, portal, 'output'));
export function latestCompletePortalOutput(root, portal, { log = () => {} } = {}) {
  const dir = path.join(root, portal, 'output');
  for (const file of listOutputFiles(dir)) {
    const stamp = /^annunci-(.+)\.json$/i.exec(file.name)?.[1];
    if (!stamp) continue;
    const summaryPath = path.join(dir, `run-summary-${stamp}.json`);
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
