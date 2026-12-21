/* Grafico a linea dell'andamento prezzo (SVG inline, nessuna dipendenza).
   Sorgente unico browser + Node: script plain che espone RADAR_PRICE_CHART;
   core/price-chart.mjs lo importa per i test. Input: timeline del ledger
   ({ data, prezzo, fonte }, vedi entryTimeline in core/ledger.mjs).
   Un punto per GIORNO: la timeline può avere più fonti nello stesso giorno,
   vince la prima (timeline già ordinata per data e priorità portale).
   Nessun dato inventato: prezzi null/invalidi scartati, < 2 punti = ''. */
(function () {
  'use strict';
  const DAY_MS = 86400000;
  const dayNum = (iso) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
  const defEsc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const defEur = (n) => Math.round(n).toLocaleString('it-IT') + ' €';
  const defNum = (n, d = 1) => Number(n).toLocaleString('it-IT', { maximumFractionDigits: d, minimumFractionDigits: d });

  // Punti validi, ordinati per data, uno per giorno (prima fonte del giorno).
  function priceSeries(timeline) {
    const pts = (timeline || [])
      .filter((p) => p && typeof p.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.data)
        && typeof p.prezzo === 'number' && isFinite(p.prezzo) && p.prezzo > 0)
      .slice()
      .sort((a, b) => a.data.localeCompare(b.data));
    const byDay = new Map();
    for (const p of pts) if (!byDay.has(p.data)) byDay.set(p.data, p);
    return [...byDay.values()];
  }

  // Variazione tra primo e ultimo punto osservato (null se non calcolabile).
  function priceDelta(series) {
    if (!series || series.length < 2) return null;
    const first = series[0].prezzo;
    const last = series[series.length - 1].prezzo;
    const euro = last - first;
    return { euro, pct: first > 0 ? (euro / first) * 100 : 0 };
  }

  // SVG responsive (viewBox) + caption con variazione. Colori via classi CSS
  // (pc-*) così il grafico segue il tema del sito. '' se i punti non bastano.
  function priceChartSvg(timeline, opts = {}) {
    const pts = priceSeries(timeline);
    if (pts.length < 2) return '';
    const esc = opts.esc || defEsc;
    const eur = opts.eur || defEur;
    const num = opts.num || defNum;
    const portalName = opts.portalName || ((id) => id);
    const fmtAxis = (n) => n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n));
    const fmtDay = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    const W = 480, H = 190, padL = 48, padR = 14, padT = 12, padB = 28;

    const prices = pts.map((p) => p.prezzo);
    let min = Math.min(...prices), max = Math.max(...prices);
    if (min === max) { const pad = Math.max(min * 0.05, 1000); min -= pad; max += pad; }
    else { const pad = (max - min) * 0.08; min -= pad; max += pad; }

    const t0 = dayNum(pts[0].data);
    const span = dayNum(pts[pts.length - 1].data) - t0;
    const x = (p) => span > 0 ? padL + ((dayNum(p.data) - t0) / span) * (W - padL - padR) : (padL + W - padR) / 2;
    const y = (p) => padT + (1 - (p.prezzo - min) / (max - min)) * (H - padT - padB);

    const grid = [max, (max + min) / 2, min].map((v) => {
      const gy = padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
      return `<line class="pc-grid" x1="${padL}" y1="${gy.toFixed(1)}" x2="${W - padR}" y2="${gy.toFixed(1)}"/>`
        + `<text class="pc-axis" x="${padL - 6}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end">${fmtAxis(v)}</text>`;
    }).join('');

    const line = pts.map((p) => `${x(p).toFixed(1)},${y(p).toFixed(1)}`).join(' ');
    const dots = pts.map((p) =>
      `<circle class="pc-dot" cx="${x(p).toFixed(1)}" cy="${y(p).toFixed(1)}" r="3.5">`
      + `<title>${esc(fmtDay(p.data))} · ${esc(eur(p.prezzo))} · ${esc(portalName(p.fonte))}</title></circle>`).join('');

    const xLabels = `<text class="pc-axis" x="${padL}" y="${H - 8}" text-anchor="start">${fmtDay(pts[0].data)}</text>`
      + `<text class="pc-axis" x="${W - padR}" y="${H - 8}" text-anchor="end">${fmtDay(pts[pts.length - 1].data)}</text>`;

    const d = priceDelta(pts);
    // Ribasso = verde (occasione), rialzo = rosso: semantica flip, non finanza.
    const cls = d.euro < 0 ? 'neg' : d.euro > 0 ? 'pos' : '';
    const deltaTxt = `<span class="pc-delta ${cls}">${d.euro >= 0 ? '+' : '−'}${esc(eur(Math.abs(d.euro)))} (${d.euro >= 0 ? '+' : '−'}${esc(num(Math.abs(d.pct), 1))}%)</span>`;
    const first = pts[0], last = pts[pts.length - 1];
    const label = `Andamento prezzo: da ${eur(first.prezzo)} (${first.data}) a ${eur(last.prezzo)} (${last.data})`;
    return `<div class="price-chart-wrap"><svg class="price-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`
      + `${grid}<polyline class="pc-line" points="${line}"/>${dots}${xLabels}</svg>`
      + `<div class="pc-caption">${esc(fmtDay(first.data))} ${esc(eur(first.prezzo))} → ${esc(fmtDay(last.data))} ${esc(eur(last.prezzo))} ${deltaTxt}</div></div>`;
  }

  globalThis.RADAR_PRICE_CHART = { priceSeries, priceDelta, priceChartSvg };
})();
