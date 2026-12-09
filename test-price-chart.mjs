// Test del grafico andamento prezzo (sorgente unico site-src/price-chart.js).
// node test-price-chart.mjs — exit 0 = tutto verde.
import assert from 'node:assert/strict';
import { priceSeries, priceDelta, priceChartSvg } from './core/price-chart.mjs';

let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log(`✓ ${name}`); };

const tl = [
  { data: '2026-11-01', prezzo: 150000, fonte: 'immobiliare.it' },
  { data: '2026-11-20', prezzo: 142000, fonte: 'immobiliare.it' },
  { data: '2026-12-05', prezzo: 135000, fonte: 'immobiliare.it' },
];

t('serie: punti validi ordinati per data', () => {
  const s = priceSeries([tl[2], tl[0], tl[1]]);
  assert.deepEqual(s.map((p) => p.data), ['2026-11-01', '2026-11-20', '2026-12-05']);
});
t('serie: un punto per giorno (prima fonte vince)', () => {
  const s = priceSeries([
    { data: '2026-11-01', prezzo: 150000, fonte: 'immobiliare.it' },
    { data: '2026-11-01', prezzo: 149000, fonte: 'subito' },
    { data: '2026-11-20', prezzo: 142000, fonte: 'immobiliare.it' },
  ]);
  assert.equal(s.length, 2);
  assert.equal(s[0].prezzo, 150000);
});
t('serie: prezzi null/invalidi e date rotte scartati', () => {
  const s = priceSeries([
    { data: '2026-11-01', prezzo: null },
    { data: '2026-11-02', prezzo: 0 },
    { data: 'ieri', prezzo: 120000 },
    { data: '2026-11-03', prezzo: NaN },
    tl[0],
  ]);
  assert.equal(s.length, 1);
});
t('delta: ribasso in euro e percentuale', () => {
  const d = priceDelta(priceSeries(tl));
  assert.equal(d.euro, -15000);
  assert.equal(Math.round(d.pct * 10), -100); // -10,0%
});
t('delta: meno di 2 punti → null', () => {
  assert.equal(priceDelta(priceSeries([tl[0]])), null);
  assert.equal(priceDelta([]), null);
});
t('svg: linea, punti e caption presenti', () => {
  const html = priceChartSvg(tl);
  assert.match(html, /<svg class="price-chart"/);
  assert.match(html, /<polyline class="pc-line"/);
  assert.equal((html.match(/<circle class="pc-dot"/g) || []).length, 3);
  assert.match(html, /pc-delta neg/); // ribasso → classe verde per il flip
  assert.match(html, /15\.000/); // −15.000 € nella caption
});
t('svg: < 2 punti → stringa vuota (niente grafico)', () => {
  assert.equal(priceChartSvg([tl[0]]), '');
  assert.equal(priceChartSvg([]), '');
  assert.equal(priceChartSvg(null), '');
});
t('svg: prezzo costante non produce NaN', () => {
  const flat = [
    { data: '2026-11-01', prezzo: 100000, fonte: 'x' },
    { data: '2026-11-10', prezzo: 100000, fonte: 'x' },
  ];
  const html = priceChartSvg(flat);
  assert.ok(html.length > 0);
  assert.equal(/NaN/.test(html), false);
});
t('svg: valori escapiti (fonte con HTML)', () => {
  const html = priceChartSvg([
    { data: '2026-11-01', prezzo: 100000, fonte: '<script>' },
    { data: '2026-11-10', prezzo: 90000, fonte: '<script>' },
  ]);
  assert.equal(html.includes('<script>'), false);
  assert.match(html, /&lt;script&gt;/);
});

console.log(`\n${ok} test OK`);
