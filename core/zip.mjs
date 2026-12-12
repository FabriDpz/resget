// ---------------------------------------------------------------------------
// ZIP minimale (metodo STORE, nessuna compressione) per il download del
// bundle statico dalla sezione Admin (D39). Scritto a mano perché gira sia
// in Node (endpoint locale) sia nel Worker Cloudflare (niente node:zlib):
// lo STORE è un formato ZIP valido, i file del bundle sono pochi MB e la
// compressione non è un requisito. Solo UTF-8 nei nomi (flag bit 11).
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// entries: [{ name: 'percorso/nel/zip', data: Uint8Array }]. Ritorna lo zip.
export function buildZip(entries) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;

  const push = (u8) => { chunks.push(u8); offset += u8.length; };

  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);  // local file header
    local.setUint16(4, 20, true);          // versione minima
    local.setUint16(6, 0x0800, true);      // flag: nomi UTF-8
    local.setUint16(8, 0, true);           // metodo STORE
    local.setUint16(10, 0, true);          // ora (non rilevante)
    local.setUint16(12, 0x21, true);       // data 1980-01-01 (dos minimale)
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);          // extra len
    const localOffset = offset;
    push(new Uint8Array(local.buffer));
    push(name);
    push(data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);    // central directory header
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, 0, true);
    cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true);
    // 30..35: extra/comment/disk/attr interni = 0
    cen.setUint32(38, 0, true);            // attr esterni
    cen.setUint32(42, localOffset, true);
    central.push({ head: new Uint8Array(cen.buffer), name });
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const c of central) { push(c.head); push(c.name); centralSize += c.head.length + c.name.length; }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);      // end of central directory
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  push(new Uint8Array(end.buffer));

  const out = new Uint8Array(offset);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}