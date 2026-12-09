// Wrapper Node del grafico andamento prezzo: il sorgente unico è
// site-src/price-chart.js (script plain, gira nel browser senza bundler).
// build-site.mjs lo copia in site/ e lo carica prima di app.js.
import '../site-src/price-chart.js';
export const { priceSeries, priceDelta, priceChartSvg } = globalThis.RADAR_PRICE_CHART;
