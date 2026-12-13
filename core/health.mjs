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

// Resa zero (E17): un portale che restituisce 0 annunci senza essere bloccato
// era indistinguibile da un successo (12 portali nel run 11/12). Dopo N run
// consecutivi a zero il portale va in `quarantena` (non è un blocco anti-bot:
// è "non produce", quindi non vale il cooldown D4). Soglia e durata sono
// parametrizzate dalle settings (`resaZeroRunSoglia`, `quarantenaOre`).
export const RESA_ZERO_SOGLIA = 3;
export const QUARANTENA_MS = 24 * 60 * 60 * 1000;

// Tipologia del blocco: distingue un limite anti-bot (403/CAPTCHA/challenge,
// che si risolve aspettando) da una rottura strutturale (redirect, 404, DOM
// cambiato, DNS), che non guarisce da sola e va corretta nell'adapter. Il caso
// che ha motivato la distinzione: trovacasa «Listing rediretta a /» registrato
// come blocco anti-bot per settimane. Il cooldown resta identico per entrambi
// (scelta utente: fisso 24h, mai crescente); cambia solo la diagnosi.
export function reasonTypeOf(reason) {
  const r = String(reason || '').toLowerCase();
  if (/redire|redirect|301|302|404|non trov|dns|enotfound|getaddrinfo|certificat|selettor|selector|dom |listing vuota/.test(r)) return 'structural';
  return 'antibot';
}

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
    p.lastReasonType = reasonTypeOf(p.lastReason);
    p.cooldownUntil = new Date(now.getTime() + COOLDOWN_MS).toISOString();
    // Un blocco è un esito "vivo": la resa zero non si conta su un portale
    // che non ha potuto raccogliere (azzera il contatore).
    p.zeroStreak = 0;
    p.quarantineUntil = null;
    h.portals[cid] = p;
    h.events.push({ id: cid, type: 'block', at: p.lastBlockAt, reason: p.lastReason, reasonType: p.lastReasonType });
    if (h.events.length > 200) h.events = h.events.slice(-200);
    result = p;
    return h;
  }, { default: { portals: {}, events: [] } });
  return result;
}

// Run completato senza blocchi: azzera il cooldown (il portale è tornato accessibile).
// `ads` = annunci raccolti nel run (default null = dato non disponibile → non
// tocca il contatore resa-zero, così i chiamanti che non passano il conteggio
// non azzerano né incrementano nulla). Un portale mai visto prima viene CREATO
// (fix E17/S6: recordSuccess era no-op se la chiave mancava, quindi
// portal-health.json copriva solo 9 portali su 33 — i mai-bloccati).
export function recordSuccess(id, { now = new Date(), file = HEALTH_FILE, ads = null, zeroSoglia = RESA_ZERO_SOGLIA, quarantineMs = QUARANTENA_MS, quarantenaAttiva = true } = {}) {
  const cid = canonId(id);
  let result = null;
  updateJson(file, (raw) => {
    const h = migrateLegacyIds(normalize(raw));
    const p = h.portals[cid] || { blocks: 0 };
    if (p.cooldownUntil) {
      h.events.push({ id: cid, type: 'recovered', at: now.toISOString() });
      if (h.events.length > 200) h.events = h.events.slice(-200);
    }
    p.cooldownUntil = null;
    p.lastSuccessAt = now.toISOString();
    // Resa zero (E17): solo se il conteggio è esplicito (ads numerico ≥0).
    if (Number.isFinite(ads) && ads >= 0) {
      if (ads === 0) p.zeroStreak = (p.zeroStreak || 0) + 1;
      else p.zeroStreak = 0;
      // Quarantena scaduta → il prossimo run la ricalcola da capo.
      if (p.quarantineUntil && new Date(p.quarantineUntil) <= now) {
        p.quarantineUntil = null;
        p.zeroStreak = 0;
      }
      const soglia = Number.isFinite(zeroSoglia) && zeroSoglia > 0 ? zeroSoglia : RESA_ZERO_SOGLIA;
      if (quarantenaAttiva && p.zeroStreak >= soglia && !p.quarantineUntil) {
        p.quarantineUntil = new Date(now.getTime() + quarantineMs).toISOString();
        p.quarantineReason = `resa zero: ${p.zeroStreak} run consecutivi senza annunci`;
        h.events.push({ id: cid, type: 'quarantena', at: p.lastSuccessAt, reason: p.quarantineReason, zeroStreak: p.zeroStreak });
        if (h.events.length > 200) h.events = h.events.slice(-200);
      }
    }
    h.portals[cid] = p;
    result = p;
    return h;
  }, { default: { portals: {}, events: [] } });
  return result;
}

// Ritorna { until, reason, hoursLeft } se il portale è in QUARANTENA da resa
// zero, altrimenti null. Distinto da inCooldown: la quarantena non è un blocco
// anti-bot (D4 non c'entra) ma "questo portale non produce"; l'operatore può
// comunque forzarla con --force. Lettura senza lock come inCooldown.
export function inQuarantine(id, { now = new Date(), file = HEALTH_FILE } = {}) {
  const p = loadHealth(file).portals[canonId(id)];
  if (!p || !p.quarantineUntil) return null;
  const until = new Date(p.quarantineUntil);
  if (until <= now) return null;
  return {
    until: p.quarantineUntil,
    reason: p.quarantineReason || 'resa zero',
    zeroStreak: p.zeroStreak || 0,
    hoursLeft: Math.ceil((until - now) / 3600000),
  };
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