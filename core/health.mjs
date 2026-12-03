// Registro salute portali (miglioria A): ogni STOP anti-bot viene registrato;
// run-all salta i portali in cooldown (fisso 24h, scelta utente 2026-11-19).
// Storico eventi append-only (cap 200) per diagnosi dei pattern di blocco.
// Policy D4: il cooldown NON è un aggiramento — è rispetto del rate-limit.
// E2: load-modify-write dentro lock cross-processo (core/json-store.mjs).
// E3: id 'immobiliare' → 'immobiliare.it' (alias + migrazione pigra).

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, updateJson } from './json-store.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HEALTH_FILE = path.join(ROOT, 'core', 'portal-health.json');
export const COOLDOWN_MS = 24 * 60 * 60 * 1000; // fisso 24h

// Il vecchio chiamante immobiliare.it/scrape.mjs usa HEALTH_ID='immobiliare':
// deve convergere sulla stessa chiave del runner ('immobiliare.it').
const ID_ALIASES = { immobiliare: 'immobiliare.it' };
const canonId = (id) => ID_ALIASES[id] || id;

// Migrazione in memoria (da chiamare SOLO dentro il lock o su copia locale):
// chiave legacy presente e chiave nuova assente → rinomina, storico intatto.
function migrateLegacyIds(h) {
  if (h.portals.immobiliare && !h.portals['immobiliare.it']) {
    h.portals['immobiliare.it'] = h.portals.immobiliare;
    delete h.portals.immobiliare;
  }
  return h;
}

function normalize(h) {
  return { portals: h.portals || {}, events: h.events || [] };
}

export function loadHealth(file = HEALTH_FILE) {
  const h = normalize(readJson(file, {}));
  if (h.portals.immobiliare && !h.portals['immobiliare.it']) {
    // Migrazione pigra una tantum: persistita sotto lock con re-check fresco.
    return updateJson(file, (fresh) => migrateLegacyIds(normalize(fresh)),
      { default: { portals: {}, events: [] } });
  }
  return h;
}

// Registra un blocco: cooldownUntil = now + 24h, evento in storico.
// Tutto dentro il lock: merge sullo stato fresco, non snapshot precaricato.
export function recordBlock(id, reason, { now = new Date(), file = HEALTH_FILE } = {}) {
  const cid = canonId(id);
  let result;
  updateJson(file, (raw) => {
    const h = migrateLegacyIds(normalize(raw));
    const p = h.portals[cid] || { blocks: 0 };
    p.blocks = (p.blocks || 0) + 1;
    p.lastBlockAt = now.toISOString();
    p.lastReason = String(reason || '').slice(0, 300);
    p.cooldownUntil = new Date(now.getTime() + COOLDOWN_MS).toISOString();
    h.portals[cid] = p;
    h.events.push({ id: cid, type: 'block', at: p.lastBlockAt, reason: p.lastReason });
    if (h.events.length > 200) h.events = h.events.slice(-200);
    result = p;
    return h;
  }, { default: { portals: {}, events: [] } });
  return result;
}

// Run completato senza blocchi: azzera il cooldown (il portale è tornato accessibile).
export function recordSuccess(id, { now = new Date(), file = HEALTH_FILE } = {}) {
  const cid = canonId(id);
  let result = null;
  updateJson(file, (raw) => {
    const h = migrateLegacyIds(normalize(raw));
    const p = h.portals[cid];
    if (!p) return h;
    if (p.cooldownUntil) {
      h.events.push({ id: cid, type: 'recovered', at: now.toISOString() });
      if (h.events.length > 200) h.events = h.events.slice(-200);
    }
    p.cooldownUntil = null;
    p.lastSuccessAt = now.toISOString();
    result = p;
    return h;
  }, { default: { portals: {}, events: [] } });
  return result;
}

// Ritorna { until, reason, hoursLeft } se il portale è in cooldown, altrimenti null.
// Lettura senza lock (la migrazione eventuale in loadHealth usa il lock).
export function inCooldown(id, { now = new Date(), file = HEALTH_FILE } = {}) {
  const p = loadHealth(file).portals[canonId(id)];
  if (!p || !p.cooldownUntil) return null;
  const until = new Date(p.cooldownUntil);
  if (until <= now) return null;
  return {
    until: p.cooldownUntil,
    reason: p.lastReason || '',
    hoursLeft: Math.ceil((until - now) / 3600000),
  };
}