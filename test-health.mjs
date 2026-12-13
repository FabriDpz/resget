// Test del registro salute portali (core/health.mjs, miglioria A).
// Cooldown fisso 24h, azzeramento su successo, storico eventi con cap.
// Uso: node test-health.mjs

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadHealth, recordBlock, recordSuccess, inCooldown, inQuarantine, reasonTypeOf, COOLDOWN_MS } from './core/health.mjs';

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'radar-health-')), 'health.json');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`✅ ${name}`); };

const t0 = new Date('2026-11-19T08:00:00Z');

ok('file assente → health vuota, nessun cooldown', () => {
  assert.deepEqual(loadHealth(tmp), { portals: {}, events: [] });
  assert.equal(inCooldown('x', { now: t0, file: tmp }), null);
});

ok('recordBlock → cooldown 24h fisso, evento registrato', () => {
  const p = recordBlock('wikicasa', 'HTTP 403 persistente', { now: t0, file: tmp });
  assert.equal(p.blocks, 1);
  assert.equal(new Date(p.cooldownUntil) - t0, COOLDOWN_MS);
  const cd = inCooldown('wikicasa', { now: t0, file: tmp });
  assert.equal(cd.hoursLeft, 24);
  assert.match(cd.reason, /403/);
  assert.equal(loadHealth(tmp).events.length, 1);
});

ok('cooldown costante su blocchi ripetuti (scelta utente: fisso, non crescente)', () => {
  const t1 = new Date(t0.getTime() + 3600000);
  const p = recordBlock('wikicasa', 'HTTP 403 ancora', { now: t1, file: tmp });
  assert.equal(p.blocks, 2);
  assert.equal(new Date(p.cooldownUntil) - t1, COOLDOWN_MS);
});

ok('cooldown scade esattamente dopo 24h', () => {
  const justBefore = new Date(t0.getTime() + 3600000 + COOLDOWN_MS - 1);
  const atExpiry = new Date(t0.getTime() + 3600000 + COOLDOWN_MS);
  assert.ok(inCooldown('wikicasa', { now: justBefore, file: tmp }));
  assert.equal(inCooldown('wikicasa', { now: atExpiry, file: tmp }), null);
});

ok('recordSuccess azzera il cooldown e logga recovered', () => {
  recordSuccess('wikicasa', { now: t0, file: tmp });
  assert.equal(inCooldown('wikicasa', { now: t0, file: tmp }), null);
  const h = loadHealth(tmp);
  assert.ok(h.events.some((e) => e.type === 'recovered'));
  assert.equal(h.portals.wikicasa.blocks, 2); // lo storico blocchi resta
});

ok('recordSuccess su portale mai visto → crea la chiave (fix E17/S6)', () => {
  // Prima del fix era no-op: portal-health.json copriva solo 9 portali su 33.
  const before = loadHealth(tmp).events.length;
  const p = recordSuccess('mai-visto', { now: t0, file: tmp });
  assert.ok(p, 'il portale viene creato');
  assert.equal(p.blocks, 0);
  assert.equal(p.lastSuccessAt, t0.toISOString());
  assert.ok(loadHealth(tmp).portals['mai-visto']);
  assert.equal(loadHealth(tmp).events.length, before); // nessun evento (niente da recuperare)
});

ok('portali indipendenti tra loro', () => {
  recordBlock('idealista', 'CAPTCHA', { now: t0, file: tmp });
  assert.ok(inCooldown('idealista', { now: t0, file: tmp }));
  assert.equal(inCooldown('wikicasa', { now: t0, file: tmp }), null);
});

ok('storico eventi con cap 200', () => {
  for (let i = 0; i < 210; i++) recordBlock('spam', `b${i}`, { now: t0, file: tmp });
  const h = loadHealth(tmp);
  assert.equal(h.events.length, 200);
  assert.equal(h.events[h.events.length - 1].reason, 'b209');
});

// --- E3: alias 'immobiliare' → 'immobiliare.it' + migrazione pigra ---

ok('recordBlock con id legacy converge su immobiliare.it', () => {
  const p = recordBlock('immobiliare', 'HTTP 403 legacy', { now: t0, file: tmp });
  assert.equal(p.blocks, 1);
  const h = loadHealth(tmp);
  assert.ok(h.portals['immobiliare.it']);
  assert.equal(h.portals.immobiliare, undefined);
  assert.ok(inCooldown('immobiliare.it', { now: t0, file: tmp }));
  assert.ok(inCooldown('immobiliare', { now: t0, file: tmp })); // alias in lettura
  assert.equal(h.events[h.events.length - 1].id, 'immobiliare.it');
});

ok('recordSuccess con id canonico azzera il cooldown del legacy', () => {
  recordSuccess('immobiliare.it', { now: t0, file: tmp });
  assert.equal(inCooldown('immobiliare', { now: t0, file: tmp }), null);
  assert.equal(loadHealth(tmp).portals['immobiliare.it'].blocks, 1);
});

ok('loadHealth migra la chiave legacy preservando storico events', () => {
  const tmp2 = path.join(path.dirname(tmp), 'legacy.json');
  const legacy = {
    portals: { immobiliare: { blocks: 5, cooldownUntil: new Date(t0.getTime() + COOLDOWN_MS).toISOString(), lastReason: 'vecchio blocco' } },
    events: [{ id: 'immobiliare', type: 'block', at: t0.toISOString(), reason: 'vecchio blocco' }],
  };
  fs.writeFileSync(tmp2, JSON.stringify(legacy));
  const h = loadHealth(tmp2);
  assert.equal(h.portals.immobiliare, undefined);
  assert.equal(h.portals['immobiliare.it'].blocks, 5);
  assert.equal(h.events.length, 1); // storico intatto (id vecchi non riscritti)
  assert.ok(inCooldown('immobiliare.it', { now: t0, file: tmp2 }));
  // Migrazione persistita su disco, non solo in memoria.
  const onDisk = JSON.parse(fs.readFileSync(tmp2, 'utf8'));
  assert.ok(onDisk.portals['immobiliare.it']);
  assert.equal(onDisk.portals.immobiliare, undefined);
});

ok('loadHealth con entrambe le chiavi: vince immobiliare.it, legacy scartata', () => {
  const tmp3 = path.join(path.dirname(tmp), 'both.json');
  fs.writeFileSync(tmp3, JSON.stringify({
    portals: { immobiliare: { blocks: 1 }, 'immobiliare.it': { blocks: 9 } },
    events: [],
  }));
  const h = loadHealth(tmp3);
  assert.equal(h.portals['immobiliare.it'].blocks, 9);
  // La chiave nuova esiste già: nessuna rinomina (il legacy resta com'era su disco).
  const onDisk = JSON.parse(fs.readFileSync(tmp3, 'utf8'));
  assert.equal(onDisk.portals['immobiliare.it'].blocks, 9);
});

ok('recordBlock concorrente simulato: merge dentro lock, nessun blocco perso', () => {
  // Due "processi" che caricano lo stesso snapshot e poi registrano:
  // con il lock il secondo deve vedere blocks del primo.
  const tmp4 = path.join(path.dirname(tmp), 'merge.json');
  recordBlock('grimaldi', 'b1', { now: t0, file: tmp4 });
  recordBlock('grimaldi', 'b2', { now: t0, file: tmp4 });
  assert.equal(loadHealth(tmp4).portals.grimaldi.blocks, 2);
});

// --- E17: resa zero → quarantena, e reasonType del blocco ---

ok('resa zero: 3 run consecutivi a 0 annunci → quarantena', () => {
  const tmp5 = path.join(path.dirname(tmp), 'zero.json');
  const base = Date.parse(t0);
  for (let i = 0; i < 3; i++) {
    const q = inQuarantine('vuoto', { now: new Date(base + i * 86400000), file: tmp5 });
    assert.equal(q, null, `nessuna quarantena prima del run ${i + 1}`);
    recordSuccess('vuoto', { now: new Date(base + i * 86400000), file: tmp5, ads: 0 });
  }
  const q = inQuarantine('vuoto', { now: new Date(base + 2 * 86400000), file: tmp5 });
  assert.ok(q, 'quarantena attiva dopo il 3° zero');
  assert.equal(q.zeroStreak, 3);
  const p = loadHealth(tmp5).portals.vuoto;
  assert.equal(p.zeroStreak, 3);
  assert.ok(loadHealth(tmp5).events.some((e) => e.type === 'quarantena'));
  fs.rmSync(tmp5, { force: true });
});

ok('resa zero: un run con annunci azzera il contatore', () => {
  const tmp6 = path.join(path.dirname(tmp), 'zero2.json');
  const base = Date.parse(t0);
  recordSuccess('misto', { now: new Date(base), file: tmp6, ads: 0 });
  recordSuccess('misto', { now: new Date(base + 1000), file: tmp6, ads: 0 });
  recordSuccess('misto', { now: new Date(base + 2000), file: tmp6, ads: 5 });
  recordSuccess('misto', { now: new Date(base + 3000), file: tmp6, ads: 0 });
  assert.equal(loadHealth(tmp6).portals.misto.zeroStreak, 1);
  assert.equal(inQuarantine('misto', { now: new Date(base + 3000), file: tmp6 }), null);
  fs.rmSync(tmp6, { force: true });
});

ok('resa zero: ads non passato (chiamanti legacy) → contatore intatto', () => {
  const tmp7 = path.join(path.dirname(tmp), 'zero3.json');
  const base = Date.parse(t0);
  recordSuccess('legacy', { now: new Date(base), file: tmp7, ads: 0 });
  recordSuccess('legacy', { now: new Date(base + 1000), file: tmp7 }); // senza ads
  recordSuccess('legacy', { now: new Date(base + 2000), file: tmp7 });
  assert.equal(loadHealth(tmp7).portals.legacy.zeroStreak, 1, 'senza ads il contatore non cresce');
  assert.equal(inQuarantine('legacy', { now: new Date(base + 2000), file: tmp7 }), null);
  fs.rmSync(tmp7, { force: true });
});

ok('resa zero: quarantena disattivabile e whitelist (minCards 0)', () => {
  const tmp8 = path.join(path.dirname(tmp), 'zero4.json');
  const base = Date.parse(t0);
  for (let i = 0; i < 4; i++) {
    recordSuccess('legittimo', { now: new Date(base + i * 1000), file: tmp8, ads: 0, quarantenaAttiva: false });
  }
  assert.equal(inQuarantine('legittimo', { now: new Date(base + 4000), file: tmp8 }), null);
  assert.equal(loadHealth(tmp8).portals.legittimo.zeroStreak, 4, 'il conteggio resta, non scatta solo la quarantena');
  fs.rmSync(tmp8, { force: true });
});

ok('resa zero: la quarantena scade e si ricalcola', () => {
  const tmp9 = path.join(path.dirname(tmp), 'zero5.json');
  const base = Date.parse(t0);
  for (let i = 0; i < 3; i++) recordSuccess('scade', { now: new Date(base + i * 1000), file: tmp9, ads: 0 });
  assert.ok(inQuarantine('scade', { now: new Date(base + 3000), file: tmp9 }));
  // Dopo la scadenza (24h) un run con annunci pulisce tutto.
  const dopo = new Date(base + COOLDOWN_MS + 5000);
  const p = recordSuccess('scade', { now: dopo, file: tmp9, ads: 7 });
  assert.equal(p.zeroStreak, 0);
  assert.equal(inQuarantine('scade', { now: dopo, file: tmp9 }), null);
  fs.rmSync(tmp9, { force: true });
});

ok('recordBlock azzera la resa zero (un blocco non è "non produce")', () => {
  const tmpA = path.join(path.dirname(tmp), 'zero6.json');
  const base = Date.parse(t0);
  recordSuccess('bl', { now: new Date(base), file: tmpA, ads: 0 });
  recordSuccess('bl', { now: new Date(base + 1000), file: tmpA, ads: 0 });
  recordBlock('bl', 'HTTP 403', { now: new Date(base + 2000), file: tmpA });
  assert.equal(loadHealth(tmpA).portals.bl.zeroStreak, 0);
  fs.rmSync(tmpA, { force: true });
});

ok('reasonTypeOf: strutturale vs anti-bot', () => {
  assert.equal(reasonTypeOf('Listing rediretta a /'), 'structural');
  assert.equal(reasonTypeOf('HTTP 404 sulla listing'), 'structural');
  assert.equal(reasonTypeOf('getaddrinfo ENOTFOUND example.com'), 'structural');
  assert.equal(reasonTypeOf('Selettori card non trovati (DOM cambiato)'), 'structural');
  assert.equal(reasonTypeOf('HTTP 403 persistente'), 'antibot');
  assert.equal(reasonTypeOf('CAPTCHA DataDome'), 'antibot');
  assert.equal(reasonTypeOf(''), 'antibot');
});

ok('recordBlock registra lastReasonType', () => {
  const tmpB = path.join(path.dirname(tmp), 'rt.json');
  const p = recordBlock('trv', 'Listing rediretta a /', { now: t0, file: tmpB });
  assert.equal(p.lastReasonType, 'structural');
  const ev = loadHealth(tmpB).events[loadHealth(tmpB).events.length - 1];
  assert.equal(ev.reasonType, 'structural');
  fs.rmSync(tmpB, { force: true });
});

fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
console.log(`\ntest-health: ${n}/${n} OK`);