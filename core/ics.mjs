// ---------------------------------------------------------------------------
// Export .ics delle visite/appuntamenti della pipeline (D40).
// Modulo ESM puro: niente DOM, niente fs — riusabile da script Node e test.
//
// NOTA duplicazione consapevole: il sito statico carica i moduli core come
// <script> UMD copiati da build-site.mjs (scarti-core.js, motivi-scarto-core.js);
// questo modulo è ESM per i test Node, quindi la STESSA logica vive anche come
// funzione locale buildIcsClient in site-src/app.js (build-site.mjs e
// index.html non si toccano). Se cambi la logica qui, allinea il gemello.
//
// RFC 5545: VEVENT di un giorno intero (DTSTART;VALUE=DATE:YYYYMMDD),
// testo escapato (backslash, punto e virgola, virgola, newline), UID stabile,
// DTSTAMP UTC base, line folding a 75 ottetti.
// ---------------------------------------------------------------------------

// Escaping del testo RFC 5545 §3.3.11: prima il backslash (altrimenti si
// raddoppiano gli escape appena inseriti), poi ; e , poi le newline.
export function icsEscape(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

// Line folding RFC 5545 §3.1: righe oltre 75 ottetti si spezzano con CRLF +
// spazio. Si misura in OTTETTI UTF-8 (le emoji del titolo pesano 4 byte) e non
// si taglia mai a metà di un code point.
export function foldIcsLine(line) {
  const bytes = (s) => new TextEncoder().encode(s).length;
  if (bytes(line) <= 75) return line;
  const out = [];
  let cur = '';
  let curBytes = 0;
  let limit = 75; // prima riga 75 ottetti, le continuazioni 74 (+1 dello spazio)
  for (const ch of line) { // iterazione per code point: niente surrogate spezzati
    const b = bytes(ch);
    if (curBytes + b > limit) {
      out.push(cur);
      cur = '';
      curBytes = 0;
      limit = 74;
    }
    cur += ch;
    curBytes += b;
  }
  if (cur) out.push(cur);
  return out.join('\r\n ');
}

// events = [{uid, date:'YYYY-MM-DD', title, description, url, location?}]
// → stringa VCALENDAR completa (CRLF). Lista vuota → VCALENDAR valido senza
// VEVENT. Eventi senza uid o senza data valida vengono saltati (fail-closed:
// un VEVENT senza DTSTART non è valido).
export function buildIcs(events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//radar-flip//radar//IT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || !ev.uid) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ev.date || ''));
    if (!m) continue;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${icsEscape(ev.uid)}@radar-flip`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;VALUE=DATE:${m[1]}${m[2]}${m[3]}`);
    lines.push(`SUMMARY:${icsEscape(ev.title || '')}`);
    if (ev.description) lines.push(`DESCRIPTION:${icsEscape(ev.description)}`);
    if (ev.url) lines.push(`URL:${icsEscape(ev.url)}`);
    if (ev.location) lines.push(`LOCATION:${icsEscape(ev.location)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
