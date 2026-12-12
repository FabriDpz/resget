// ---------------------------------------------------------------------------
// Collaudo del builder ZIP minimale (core/zip.mjs): CRC32 noto, struttura
// dei record e apribilità reale (verifica con Expand-Archive in CI locale
// Windows, qui si validano header/EOCD e il round-trip dei contenuti).
//
//   node test-zip.mjs
// ---------------------------------------------------------------------------

import assert from 'node:assert/strict';
import { crc32, buildZip } from './core/zip.mjs';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok   ${name}`); }
  catch (err) { console.error(`  FAIL ${name}\n       ${err.message}`); process.exitCode = 1; }
};

const u32 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
const u16 = (b, o) => b[o] | (b[o + 1] << 8);

test('crc32 corrisponde ai vettori noti', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('zip con due file: header locali, centrale ed EOCD coerenti', () => {
  const enc = new TextEncoder();
  const a = enc.encode('contenuto del primo file');
  const b = enc.encode('secondo, più lungo '.repeat(50));
  const zip = buildZip([{ name: 'cartella/uno.txt', data: a }, { name: 'due.bin', data: b }]);
  // Local header 1
  assert.equal(u32(zip, 0) >>> 0, 0x04034b50);
  assert.equal(u16(zip, 8), 0, 'metodo STORE');
  assert.equal(u32(zip, 14) >>> 0, crc32(a));
  assert.equal(u32(zip, 18), a.length);
  const n1 = u16(zip, 26);
  assert.equal(new TextDecoder().decode(zip.slice(30, 30 + n1)), 'cartella/uno.txt');
  assert.deepEqual(zip.slice(30 + n1, 30 + n1 + a.length), a);
  // Local header 2 subito dopo
  const off2 = 30 + n1 + a.length;
  assert.equal(u32(zip, off2) >>> 0, 0x04034b50);
  assert.equal(u32(zip, off2 + 14) >>> 0, crc32(b));
  const n2 = u16(zip, off2 + 26);
  assert.deepEqual(zip.slice(off2 + 30 + n2, off2 + 30 + n2 + b.length), b);
  // EOCD in coda
  const eocd = zip.length - 22;
  assert.equal(u32(zip, eocd) >>> 0, 0x06054b50);
  assert.equal(u16(zip, eocd + 10), 2, 'due entry');
  const centralStart = u32(zip, eocd + 16);
  assert.equal(centralStart, off2 + 30 + n2 + b.length);
  assert.equal(u32(zip, centralStart) >>> 0, 0x02014b50);
  // Offset locale registrato nella centrale = 0 per la prima entry
  assert.equal(u32(zip, centralStart + 42), 0);
});

test('zip vuoto è comunque un archivio valido', () => {
  const zip = buildZip([]);
  assert.equal(zip.length, 22);
  assert.equal(u32(zip, 0) >>> 0, 0x06054b50);
  assert.equal(u16(zip, 10), 0);
});

console.log(`\n${passed} verifiche superate.`);