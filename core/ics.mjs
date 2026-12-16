// ---------------------------------------------------------------------------
// Export .ics delle visite/appuntamenti della pipeline (D40).
// Modulo ESM puro: niente DOM, niente fs — riusabile da script Node e test.
//
// NOTA duplicazione consapevole: il sito statico carica i moduli core come
// <script> UMD copiati da build-site.mjs (scarti-core.js, motivi-scarto-core.js);
// questo modulo è ESM per i test Node, quindi la STESSA logica vive anche come
// funzione locale buildIcsClient in site-src/app.js (build-site.mjs e
// index.html non si toccano). Se cambi la logica qui, allinea il gemello
// (compresa icsTimedRange → icsTimedRangeClient in app.js).
//
// RFC 5545: VEVENT di un giorno intero (DTSTART;VALUE=DATE:YYYYMMDD) oppure con
// orario (D63: DTSTART;TZID=Europe/Rome:YYYYMMDDTHHMM00 + DTEND, durata 60'),
// testo escapato (backslash, punto e virgola, virgola, newline), UID stabile,
// DTSTAMP UTC base, line folding a 75 ottetti.
// ---------------------------------------------------------------------------

// D63: orario 'HH:MM' (24h) → { h, m } oppure null.
export function parseIcsTime(value) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
  return m ? { h: Number(m[1]), m: Number(m[2]) } : null;
}

// D63: fine dell'evento con orario, in ora locale (Europe/Rome) — usa Date in
// UTC come contenitore del wall-clock, così l'overflow di giorno/mese/anno è
// gestito dal calendario senza toccare il fuso del runtime.
// Ritorna { start:'YYYYMMDDTHHMM00', end:'YYYYMMDDTHHMM00' } oppure null.
export function icsTimedRange(date, time, durationMinutes = 60) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  const t = parseIcsTime(time);
  if (!d || !t) return null;
  const dur = Number.isFinite(Number(durationMinutes)) && Number(durationMinutes) > 0 ? Math.round(Number(durationMinutes)) : 60;
  const pad = (n) => String(n).padStart(2, '0');
  const base = new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), t.h, t.m, 0));
  if (Number.isNaN(base.getTime())) return null;
  const fine = new Date(base.getTime() + dur * 60000);
  const fmt = (x) => `${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}T${pad(x.getUTCHours())}${pad(x.getUTCMinutes())}00`;
  return { start: fmt(base), end: fmt(fine) };
}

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

// events = [{uid, date:'YYYY-MM-DD', time?:'HH:MM', durationMinutes?:number, title, description, url, location?}]
// → stringa VCALENDAR completa (CRLF). Lista vuota → VCALENDAR valido senza
// VEVENT. Eventi senza uid o senza data valida vengono saltati (fail-closed:
// un VEVENT senza DTSTART non è valido). Con `time` valido l'evento ha orario
// e durata (default 60', D63); senza (o con ora invalida) resta di un giorno.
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
    const timed = icsTimedRange(ev.date, ev.time, ev.durationMinutes);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${icsEscape(ev.uid)}@radar-flip`);
    lines.push(`DTSTAMP:${stamp}`);
    if (timed) {
      lines.push(`DTSTART;TZID=Europe/Rome:${timed.start}`);
      lines.push(`DTEND;TZID=Europe/Rome:${timed.end}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${m[1]}${m[2]}${m[3]}`);
    }
    lines.push(`SUMMARY:${icsEscape(ev.title || '')}`);
    if (ev.description) lines.push(`DESCRIPTION:${icsEscape(ev.description)}`);
    if (ev.url) lines.push(`URL:${icsEscape(ev.url)}`);
    if (ev.location) lines.push(`LOCATION:${icsEscape(ev.location)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
