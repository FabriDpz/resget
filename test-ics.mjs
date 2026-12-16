// ---------------------------------------------------------------------------
// Collaudo dell'export calendario (core/ics.mjs, D40): escaping RFC 5545,
// data VALUE=DATE, UID stabile, più eventi, lista vuota, line folding.
//
//   node test-ics.mjs
// ---------------------------------------------------------------------------

import { buildIcs, icsEscape, foldIcsLine, icsTimedRange, parseIcsTime } from './core/ics.mjs';

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'asserzione fallita'); };

const EV = {
  uid: 'subito:123',
  date: '2026-12-15',
  title: 'Visita trilocale',
  description: 'Agenzia Rossi; portare planimetria, chiedere spese',
  url: 'https://www.subito.it/annunci/123.htm?a=1&b=2',
};

console.log('Escaping RFC 5545');
test('virgole, punti e virgola, backslash e newline escapati', () => {
  assert(icsEscape('a,b;c\\d') === 'a\\,b\\;c\\\\d', 'escape base');
  assert(icsEscape('riga1\nriga2') === 'riga1\\nriga2', 'LF');
  assert(icsEscape('riga1\r\nriga2') === 'riga1\\nriga2', 'CRLF');
  assert(icsEscape('riga1\rriga2') === 'riga1\\nriga2', 'CR');
  assert(icsEscape(null) === '' && icsEscape(undefined) === '', 'null/undefined → stringa vuota');
});

test('escaping dentro SUMMARY e DESCRIPTION del VEVENT', () => {
  const ics = buildIcs([EV]);
  assert(ics.includes('DESCRIPTION:Agenzia Rossi\\; portare planimetria\\, chiedere spese'), 'DESCRIPTION escapata');
  const t = buildIcs([{ ...EV, title: 'Visita; casa, piano 2\\alto' }]);
  assert(t.includes('SUMMARY:Visita\\; casa\\, piano 2\\\\alto'), 'SUMMARY escapata');
});

console.log('Struttura VCALENDAR');
test('intestazione: VERSION, PRODID radar-flip, CRLF', () => {
  const ics = buildIcs([EV]);
  assert(ics.startsWith('BEGIN:VCALENDAR\r\n'), 'inizio VCALENDAR');
  assert(ics.includes('\r\nVERSION:2.0\r\n'), 'VERSION:2.0');
  assert(/PRODID:[^\r\n]*radar-flip/.test(ics), 'PRODID radar-flip');
  assert(ics.endsWith('END:VCALENDAR\r\n'), 'fine VCALENDAR + CRLF');
  assert(!/[^\r]\n/.test(ics), 'tutti gli a-capo sono CRLF');
});

test('evento di un giorno intero: DTSTART;VALUE=DATE:YYYYMMDD', () => {
  const ics = buildIcs([EV]);
  assert(ics.includes('DTSTART;VALUE=DATE:20261215'), 'DTSTART VALUE=DATE');
  assert(!/DTSTART:\d{8}T/.test(ics), 'niente orario');
});

test('UID stabile uid@radar-flip e DTSTAMP formato base UTC', () => {
  const ics = buildIcs([EV]);
  assert(ics.includes('UID:subito:123@radar-flip'), 'UID');
  assert(/DTSTAMP:\d{8}T\d{6}Z/.test(ics), 'DTSTAMP base');
  const a = buildIcs([EV]);
  assert(a.match(/UID:[^\r\n]+/)[0] === ics.match(/UID:[^\r\n]+/)[0], 'UID identico tra generazioni');
});

test('URL presente e LOCATION opzionale', () => {
  const ics = buildIcs([EV]);
  assert(ics.includes('URL:https://www.subito.it/annunci/123.htm?a=1&b=2'), 'URL');
  assert(!ics.includes('LOCATION:'), 'LOCATION assente se non fornita');
  const con = buildIcs([{ ...EV, location: 'Via Zamboni 1, Bologna' }]);
  assert(con.includes('LOCATION:Via Zamboni 1\\, Bologna'), 'LOCATION escapata');
});

test('più eventi → un VEVENT per evento', () => {
  const ics = buildIcs([EV, { ...EV, uid: 'idealista:9', date: '2026-12-20', title: 'Seconda visita' }]);
  assert((ics.match(/BEGIN:VEVENT/g) || []).length === 2, '2 BEGIN:VEVENT');
  assert((ics.match(/END:VEVENT/g) || []).length === 2, '2 END:VEVENT');
  assert(ics.includes('DTSTART;VALUE=DATE:20261220'), 'seconda data');
  assert(ics.includes('UID:idealista:9@radar-flip'), 'secondo UID');
});

test('lista vuota → VCALENDAR valido senza VEVENT', () => {
  const ics = buildIcs([]);
  assert(ics.startsWith('BEGIN:VCALENDAR'), 'inizio');
  assert(ics.endsWith('END:VCALENDAR\r\n'), 'fine');
  assert(!ics.includes('VEVENT'), 'nessun VEVENT');
  assert(ics.includes('VERSION:2.0'), 'VERSION');
});

test('eventi senza uid o con data invalida vengono saltati (fail-closed)', () => {
  const ics = buildIcs([{ ...EV, uid: '' }, { ...EV, date: '15/12/2026' }, { ...EV, date: '' }, null]);
  assert(!ics.includes('VEVENT'), 'nessun VEVENT invalido');
});

console.log('D63 — evento con orario');
test('parseIcsTime: HH:MM 24h valido, altrimenti null', () => {
  assert(JSON.stringify(parseIcsTime('09:05')) === '{"h":9,"m":5}', 'orario base');
  assert(JSON.stringify(parseIcsTime('23:59')) === '{"h":23,"m":59}', 'orario tardo');
  assert(parseIcsTime('24:00') === null && parseIcsTime('9:5') === null && parseIcsTime('') === null && parseIcsTime(undefined) === null, 'orari invalidi');
});

test('icsTimedRange: durata default 60 minuti e overflow di giorno', () => {
  const r = icsTimedRange('2026-12-15', '23:30');
  assert(r && r.start === '20261215T233000' && r.end === '20261216T003000', 'overflow mezzanotte: ' + JSON.stringify(r));
  const lunga = icsTimedRange('2026-12-31', '23:00', 120);
  assert(lunga && lunga.end === '20270101T010000', 'overflow anno: ' + JSON.stringify(lunga));
  const brutta = icsTimedRange('2026-12-15', '99:99');
  assert(brutta === null, 'ora invalida → null');
});

test('evento con time valido: DTSTART/DTEND con TZID Europe/Rome', () => {
  const ics = buildIcs([{ ...EV, time: '10:30' }]);
  assert(ics.includes('DTSTART;TZID=Europe/Rome:20261215T103000'), 'DTSTART con orario');
  assert(ics.includes('DTEND;TZID=Europe/Rome:20261215T113000'), 'DTEND +60 minuti');
  assert(!ics.includes('DTSTART;VALUE=DATE'), 'niente DTSTART all-day');
});

test('evento con time invalido o assente: resta di un giorno intero', () => {
  for (const time of ['', undefined, '25:00', '10']) {
    const ics = buildIcs([{ ...EV, time }]);
    assert(ics.includes('DTSTART;VALUE=DATE:20261215'), 'fallback all-day per time=' + time);
    assert(!ics.includes('DTEND'), 'nessun DTEND su all-day');
  }
});

console.log('Line folding');
test('righe oltre 75 ottetti spezzate con CRLF + spazio', () => {
  const lungo = 'x'.repeat(300);
  const folded = foldIcsLine('DESCRIPTION:' + lungo);
  for (const riga of folded.split('\r\n')) assert(new TextEncoder().encode(riga).length <= 75, 'riga ≤75 ottetti: ' + riga.length);
  assert(folded.includes('\r\n '), 'continuazione con spazio');
  assert(folded.replace(/\r\n /g, '') === 'DESCRIPTION:' + lungo, 'unfold ricostruisce la riga');
});

test('folding su titolo lungo con emoji (ottetti UTF-8, code point interi)', () => {
  const ics = buildIcs([{ ...EV, title: '🏠 Visita '.repeat(20) }]);
  for (const riga of ics.split('\r\n')) assert(new TextEncoder().encode(riga).length <= 75, 'riga ≤75 ottetti');
  const unfolded = ics.replace(/\r\n /g, '');
  assert(unfolded.includes('SUMMARY:' + icsEscape('🏠 Visita '.repeat(20))), 'unfold ricostruisce il SUMMARY');
});

console.log(`\n${passed} test passati${process.exitCode ? ' (con FAIL)' : ''}`);
