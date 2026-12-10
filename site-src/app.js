/* Radar Immobiliare — UI statica multi-portale (vanilla JS, nessun server). */
(function () {
  'use strict';
  const D = window.RADAR_DATA;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ALLOWED = ['bologna', 'pianoro', 'san lazzaro di savena'];
  const eur = (n) => (n == null || n === '' || isNaN(n)) ? '' : Number(n).toLocaleString('it-IT') + ' €';
  const num = (n, d = 0) => (n == null || n === '' || isNaN(n)) ? '' : Number(n).toLocaleString('it-IT', { maximumFractionDigits: d, minimumFractionDigits: d });
  const shortId = (id) => { const s = String(id); return s.length > 16 ? s.slice(0, 14) + '…' : s; };
  const pmq = (a) => {
    if (typeof a.prezzoMq === 'number') return a.prezzoMq;
    const m = String(a.prezzoMq || '').replace(/\./g, '').match(/(\d+)/);
    return m ? Number(m[1]) : null;
  };
  const badge = (txt, cls) => `<span class="badge ${esc(cls || txt)}">${esc(txt)}</span>`;
  // Regola utente 09/12: link morto = badge ⚠, MAI esclusione. Gli annunci
  // vengono disattivati/riattivati: si telefona comunque al privato/agenzia.
  const linkMorto = (a) => a.verificaOrigine?.esito === 'morto';
  const mortoBadge = (a) => linkMorto(a)
    ? `<span class="badge giallo" title="Link non più attivo (verificato il ${esc(String(a.verificaOrigine.verificatoIl || '').slice(0, 10))}): l'annuncio può essere riattivato — contattare il privato/l'agenzia d'origine">⚠ link</span> `
    : '';
  const subzona = (z) => String(z || '').split('/').pop().trim();
  const inTarget = (a) => ALLOWED.includes(String(a.comune || '').trim().toLowerCase());
  // Regola utente 22/11: niente ottimo/ristrutturato/nuovo nelle liste (nessun
  // margine per un flip). Stato vuoto resta visibile: in valutazione (D2).
  const statoFlipInutile = (a) => {
    const s = String(a.stato || '').trim().toLowerCase();
    if (!s) return false;
    if (/demolire|ristrutturare|pessimo|cattivo|da sistemare|renovat|restaur|fixer/.test(s)) return false;
    return /^nuovo|in costruzione|\bnew\b|ottimo|ristrutturat[oa]|pari al nuovo|perfetto|excelente|chiavi in mano|recentemente ristruttur|appena ristruttur|completamente ristruttur|totalmente ristruttur|già ristruttur/i.test(s);
  };
  // Affitti (canone, non prezzo di vendita): fuori dalle liste operative,
  // visibili solo nella sezione Lead privati. Stesso segnale del build
  // (motivazione da detectAffitto in core/filters.mjs).
  const isAffitto = (a) => /affitto, non vendita/i.test(`${a.motivazione || ''} ${a.motivazioneSma || ''}`);
  const median = (arr) => {
    const v = arr.filter((x) => x != null && !isNaN(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  };
  const portalName = (id) => (D.portals.find((p) => p.id === id)?.name) || id;

  if (!D) {
    $('#table-wrap').innerHTML = '<p>Dati mancanti: esegui <code>node build-site.mjs</code>.</p>';
    return;
  }

  const state = { portal: 'global', view: 'dashboard', sortKey: null, sortDir: 1, expanded: null, chatFilter: null, chatRank: null, extra: '' };

  const isGlobal = () => state.portal === 'global';
  const rawAds = () => isGlobal() ? (D.global?.ads || []) : (D.portals.find((p) => p.id === state.portal)?.ads || []);
  const targetAds = () => rawAds().filter((a) => inTarget(a) && !isAffitto(a));
  // Liste operative del flip: oltre al comune, escludono gli stati senza margine.
  const flipAds = () => targetAds().filter((a) => !statoFlipInutile(a));
  // Selezionati della vista corrente: BIG per esito, SMA per esitoSma.
  const selBigAds = () => flipAds().filter((a) => a.esito === 'Selezionato');
  const selSmaAds = () => flipAds().filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato');
  // MIC (10/12/2026): monolocali, priorità BIG > SMA > MIC.
  const selMicAds = () => flipAds().filter((a) => a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato' && a.esitoMic === 'Selezionato');
  const vz = (a) => a.flip?.vzone || null;
  // Criteri "non pervenuti" (10/12): tassonomia per classificare i DA VERIFICARE.
  // Ordine = priorità di sblocco (dal più numeroso/recuperabile al meno).
  const MANCANZE = [
    { id: 'zona', label: 'Zona da risolvere', re: /zona incerta|non mappata|base zona non disponibile|zona di confine/i },
    { id: 'camere', label: 'Camere da documentare', re: /camere non documentate|segmento da verificare|segmento provvisorio|camere discordanti/i },
    { id: 'comparabili', label: 'Comparabili mancanti', re: /comparabili insufficienti/i },
    { id: 'prezzo', label: 'Prezzo da verificare', re: /prezzo (richiesto )?mancante|prezzo sotto mercato|valutazione economica sospesa/i },
    { id: 'mq', label: 'Superficie mancante', re: /mq mancanti|superficieMq mancante/i },
    { id: 'pertinenza', label: 'Pertinenza ambigua', re: /pertinenza/i },
  ];
  // Ritorna le categorie di mancanza di un annuncio (dai motivi vzone). [] = nessuna.
  const mancanzeDi = (a) => {
    const ms = vz(a)?.motivi || [];
    return MANCANZE.filter((c) => ms.some((m) => c.re.test(m))).map((c) => c.id);
  };
  const mancanzaLabel = (id) => MANCANZE.find((c) => c.id === id)?.label || id;

  // ------------------------------------------------------------- colonne
  function col(key, label, render, sortVal, numeric) { return { key, label, render, sortVal, numeric }; }
  function baseCols() {
    return [
      col('id', 'Annuncio', (a) => {
        const l = a.ledger;
        const flags = mortoBadge(a) + (l?.nuovo ? badge('NUOVO', 'verde') + ' ' : '') + (l?.ribassatoOggi ? badge('RIBASSATO', 'giallo') + ' ' : '');
        const obs = l?.giorniOsservati > 0 ? ` title="Visto dal radar dal ${esc(l.firstSeen)} (${l.giorniOsservati} gg)"` : '';
        return `${flags}<a class="id-link" href="${esc(a.urlOrigine || a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()"${obs || ` title="${esc(a.id)}"`}>${esc(shortId(a.id))}</a>`;
      }, (a) => a.id),
      col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
      col('zona', 'Zona', (a) => esc(subzona(a.zona) || a.zona), (a) => subzona(a.zona)),
      col('prezzo', 'Prezzo', (a) => eur(a.prezzo), (a) => a.prezzo, true),
      col('pmq', '€/m²', (a) => num(pmq(a)), (a) => pmq(a), true),
      col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
      col('camere', 'Camere', (a) => camereCell(a), (a) => a.camere ?? a.camereAI, true),
      col('stato', 'Stato', (a) => esc(a.stato) + (a.fonteStato ? ` <span class="badge info" title="${esc(a.fonteStato)}">AI</span>` : ''), (a) => a.stato),
      col('piano', 'Piano', (a) => esc(a.pianoSolo ?? a.piano), (a) => a.pianoSolo ?? a.piano),
    ];
  }
  // Camere: dato portale in chiaro; se manca, il valore verificato dall'AI
  // (registro ai-residui.json, conf ≥ soglia) con badge e fonte nel tooltip.
  function camereCell(a) {
    if (a.camere != null) return num(a.camere);
    if (a.camereAI != null) return `${num(a.camereAI)} <span class="badge info" title="Verificate dall'AI sul testo (conf ${a.camereAIConfidenza ?? '?'}) — registro ai-residui.json">AI</span>`;
    return '';
  }
  function fonteCol() {
    return col('fonti', 'Portali', (a) => {
      const fs = a.fonti || [{ portale: a.portale }];
      const names = fs.map((f) => portalName(f.portale));
      const cls = fs.length > 1 ? 'info' : '';
      return `<span class="badge ${cls}" title="${esc(names.join(', '))}">${fs.length > 1 ? '★ ' : ''}${esc(names[0] || '')}${fs.length > 1 ? ' +' + (fs.length - 1) : ''}</span>`;
    }, (a) => (a.fonti?.length || 1), true);
  }

  // ------------------------------------------------------------- viste
  const VIEWS = {
    dashboard: { title: 'Dashboard' },
        // Vista Mappa: selezionati BIG/SMA su mappa full screen (stessa regola
        // della dashboard). rows() serve all'hash routing (open=<id>).
        mappa: {
          title: 'Mappa — selezionati BIG/SMA',
          rows: () => [...selBigAds(), ...selSmaAds()],
        },
    big: {
      title: 'BIG — ≤160k, ≥2 camere',
      rows: () => flipAds(),
      sortKey: 'pmq', sortDir: 1,
      extra: { label: 'Esito BIG', get: (a) => a.esito, options: ['Selezionato', 'Escluso'] },
      cols: () => [
        col('esito', 'Esito BIG', (a) => badge(a.esito, a.esito), (a) => a.esito),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('rankPoi', 'Rank POI', (a) => a.esito === 'Selezionato' ? num(a.poi?.rank) : '', (a) => a.esito === 'Selezionato' ? a.poi?.rank : null, true),
        col('motivazione', 'Motivazione', (a) => esc(a.motivazione), (a) => a.motivazione),
      ],
    },
    mic: {
      title: 'MIC — ≤130k, monolocale (0 camere separate)',
      rows: () => flipAds().filter((a) => a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato'),
      sortKey: 'pmq', sortDir: 1,
      extra: { label: 'Esito MIC', get: (a) => a.esitoMic, options: ['Selezionato', 'Escluso'] },
      cols: () => [
        col('esitoMic', 'Esito MIC', (a) => badge(a.esitoMic, a.esitoMic), (a) => a.esitoMic),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('rankPoi', 'Rank POI', (a) => a.esitoMic === 'Selezionato' ? num(a.poi?.rank) : '', (a) => a.esitoMic === 'Selezionato' ? a.poi?.rank : null, true),
        col('motivazioneMic', 'Motivazione', (a) => esc(a.motivazioneMic), (a) => a.motivazioneMic),
      ],
    },
    vzone: {
      title: 'FLIP V3-ZONE — tetti d\'offerta per zona (MIC/SMA/BIG)',
      rows: () => {
        if (isGlobal() && D.vzone) {
          return [...D.vzone.top.MIC, ...D.vzone.top.SMA, ...D.vzone.top.BIG];
        }
        return targetAds().filter((a) => vz(a)?.stato === 'valutato' && (vz(a).fascia === 'A' || vz(a).fascia === 'B'));
      },
      sortKey: 'vzroi', sortDir: -1,
      extra: { label: 'Segmento', get: (a) => vz(a)?.segmento, options: ['MIC', 'SMA', 'BIG'] },
      cols: () => [
        col('vzseg', 'Segmento', (a) => {
          const v = vz(a); if (!v) return '';
          return badge(v.segmento + (v.provvisorio ? ' ?' : ''), v.fascia === 'A' ? 'verde' : 'giallo')
            + ` <span class="badge info" title="Camere: ${v.camere ?? '?'} — fonte: ${esc(v.fonteCamere || '')}">fascia ${v.fascia}</span>`;
        }, (a) => vz(a)?.segmento),
        col('vzzona', 'Microzona', (a) => {
          const v = vz(a); if (!v) return '';
          return esc(v.zonaNome || '') + (v.zonaIncerta ? ' ' + badge('?', 'giallo') : '')
            + ` <span class="badge ${v.affidabilita === 'media' ? 'info' : 'giallo'}" title="Affidabilità base di zona: ${v.affidabilita} — fonte ARV: ${esc(v.fonteArv || '')}">${esc(v.affidabilita || '')}</span>`;
        }, (a) => vz(a)?.zonaNome),
        ...(isGlobal() ? [fonteCol()] : []),
        col('id', 'Annuncio', (a) => {
          const l = a.ledger;
          const flags = (l?.nuovo ? badge('NUOVO', 'verde') + ' ' : '') + (l?.ribassatoOggi ? badge('RIBASSATO', 'giallo') + ' ' : '');
          return `${flags}<a class="id-link" href="${esc(a.urlOrigine || a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>`;
        }, (a) => a.id),
        col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
        col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
        col('cantina', 'Cantina', (a) => esc(a.cantina || '—'), (a) => a.cantina || ''),
        col('prezzo', 'Richiesto', (a) => eur(a.prezzo), (a) => a.prezzo, true),
        col('vzexit', 'Rivendita', (a) => eur(vz(a)?.exitStimato), (a) => vz(a)?.exitStimato, true),
        col('vztc', 'Tetto completi', (a) => eur(vz(a)?.tettoCompleti), (a) => vz(a)?.tettoCompleti, true),
        col('vztp', 'Tetto parziali', (a) => eur(vz(a)?.tettoParziali), (a) => vz(a)?.tettoParziali, true),
        col('vzscen', 'Scenario', (a) => {
          const v = vz(a); if (!v) return '';
          return badge(v.scenario, v.scenarioMotivato ? 'info' : 'giallo') + (v.scenarioMotivato ? '' : ' <span title="Stato incerto: completi per prudenza">(assunto)</span>');
        }, (a) => vz(a)?.scenario),
        col('vzsconto', 'Sconto nec.', (a) => {
          const v = vz(a); if (!v || v.scontoNecessario == null) return '';
          return v.scontoNecessario <= 0 ? badge('0%', 'verde') : num(v.scontoNecessario, 1) + '%';
        }, (a) => vz(a)?.scontoNecessario, true),
        col('vzutile', 'Utile', (a) => eur(vz(a)?.utile), (a) => vz(a)?.utile, true),
        col('vzroi', 'ROI lordo', (a) => vz(a)?.roi == null ? '' : num(vz(a).roi, 1) + '%', (a) => vz(a)?.roi, true),
        col('vzstress', 'Stress ROI', (a) => vz(a)?.stress?.roi == null ? '' : `<span title="${esc(vz(a).stress.nota)}">${num(vz(a).stress.roi, 1)}%</span>`, (a) => vz(a)?.stress?.roi, true),
        col('vzcomp', 'Comparabili', (a) => {
          const v = vz(a); if (!v) return '';
          const n = v.comparabili?.length || 0;
          const tip = (v.comparabili || []).map((c) => `${c.portale}:${c.id} — ${eur(c.prezzo)}, ${c.mq ?? '?'} m², ${c.stato} (${c.tipoPrezzo})`).join('\n');
          return `<span class="badge ${n >= 3 ? 'verde' : 'giallo'}" title="${esc(tip || 'nessuno')}">${n}/3</span>`;
        }, (a) => vz(a)?.comparabili?.length || 0, true),
      ],
    },
    vzoneDV: {
      title: 'V3-ZONE DA VERIFICARE — classificati per criterio non pervenuto',
      rows: () => {
        if (isGlobal() && D.vzone) return D.vzone.daVerificare;
        return targetAds().filter((a) => vz(a)?.stato === 'da_verificare');
      },
      sortKey: 'mancanze', sortDir: 1,
      // Filtro per CRITERIO mancante (un annuncio con più mancanze compare in
      // ciascuna categoria scelta: la classificazione è per criterio, non per
      // bucket esclusivo).
      extra: { label: 'Criterio non pervenuto', get: (a) => mancanzaLabel(mancanzeDi(a)[0] || ''), options: MANCANZE.map((c) => c.label), multi: (a, sel) => mancanzeDi(a).some((id) => mancanzaLabel(id) === sel) },
      cols: () => [
        col('mancanze', 'Criteri non pervenuti', (a) => {
          const ids = mancanzeDi(a);
          if (!ids.length) return badge('altro', 'giallo');
          return ids.map((id) => `<span class="badge giallo" style="margin-right:3px">${esc(mancanzaLabel(id))}</span>`).join('');
        }, (a) => mancanzeDi(a).length ? mancanzaLabel(mancanzeDi(a)[0]) : 'zz'),
        col('vzseg', 'Segmento', (a) => badge((vz(a)?.segmento || '?') + (vz(a)?.provvisorio ? ' (provvisorio)' : ''), 'info'), (a) => vz(a)?.segmento),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('vztetti', 'Tetti (pre-screening)', (a) => {
          const v = vz(a); if (!v || v.tettoCompleti == null) return '—';
          return `<span title="Solo pre-screening: nessun punteggio definitivo finché i dati mancano">C ${eur(v.tettoCompleti)} · P ${eur(v.tettoParziali)}</span>`;
        }, (a) => vz(a)?.tettoCompleti, true),
        col('vzmotivi', 'Dettaglio', (a) => esc((vz(a)?.motivi || []).join('; ')), (a) => (vz(a)?.motivi || []).join('; ')),
      ],
    },
    sma: {
      title: 'SMA — ≤150k, 1 camera',
      rows: () => flipAds().filter((a) => a.esito !== 'Selezionato'),
      sortKey: 'pmq', sortDir: 1,
      extra: { label: 'Esito SMA', get: (a) => a.esitoSma, options: ['Selezionato', 'Escluso'] },
      cols: () => [
        col('esitoSma', 'Esito SMA', (a) => badge(a.esitoSma, a.esitoSma), (a) => a.esitoSma),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('rankPoi', 'Rank POI', (a) => a.esitoSma === 'Selezionato' ? num(a.poi?.rank) : '', (a) => a.esitoSma === 'Selezionato' ? a.poi?.rank : null, true),
        col('motivazioneSma', 'Motivazione', (a) => esc(a.motivazioneSma), (a) => a.motivazioneSma),
      ],
    },
    reno: {
      title: 'FLIP RENO — compra, ristruttura, rivendi',
      rows: () => targetAds().filter((a) => a.flip?.reno?.candidato),
      sortKey: 'roi', sortDir: -1,
      extra: { label: 'Semaforo', get: (a) => a.flip.reno.semaforo, options: ['verde', 'giallo', 'rosso'] },
      cols: () => [
        col('semaforo', 'Esito', (a) => badge(a.flip.reno.semaforo.toUpperCase(), a.flip.reno.semaforo), (a) => a.flip.reno.semaforo),
        col('roi', 'ROI netto', (a) => num(a.flip.reno.roi, 1) + '%', (a) => a.flip.reno.roi, true),
        col('margineNetto', 'Margine netto', (a) => eur(a.flip.reno.margineNetto), (a) => a.flip.reno.margineNetto, true),
        col('maxOffer', 'Offerta max', (a) => eur(a.flip.reno.maxOffer), (a) => a.flip.reno.maxOffer, true),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('sconto', 'Sconto zona', (a) => a.flip.reno.scontoVsZona == null ? '' : num(a.flip.reno.scontoVsZona, 1) + '%', (a) => a.flip.reno.scontoVsZona, true),
        col('arvTot', 'ARV', (a) => eur(a.flip.reno.arvTot), (a) => a.flip.reno.arvTot, true),
        col('costoLavori', 'Lavori', (a) => eur(a.flip.reno.costoLavori), (a) => a.flip.reno.costoLavori, true),
      ],
    },
    stale: {
      title: 'FLIP STALE — annunci fermi, venditori motivati',
      rows: () => targetAds().filter((a) => a.flip?.stale),
      sortKey: 'score', sortDir: -1,
      extra: { label: 'Negoziabilità', get: (a) => a.flip.stale.fascia, options: ['Alto', 'Medio', 'Basso'] },
      cols: () => [
        col('fascia', 'Negoziabilità', (a) => badge(a.flip.stale.fascia, a.flip.stale.fascia), (a) => a.flip.stale.fascia),
        col('score', 'Score', (a) => num(a.flip.stale.score), (a) => a.flip.stale.score, true),
        col('giorni', 'Giorni online', (a) => num(a.flip.stale.giorniOnline), (a) => a.flip.stale.giorniOnline, true),
        col('ribassi', 'Ribassi', (a) => a.flip.stale.ribassi ? `${a.flip.stale.ribassi} (−${num(a.flip.stale.ribassoTot)} €)` : '—', (a) => a.flip.stale.ribassi, true),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('prezzoTarget', 'Prezzo target', (a) => eur(a.flip.stale.prezzoTarget), (a) => a.flip.stale.prezzoTarget, true),
        col('candReno', 'RENO', (a) => a.flip.reno?.candidato ? badge(num(a.flip.reno.roi, 1) + '%', a.flip.reno.semaforo) : '—', (a) => a.flip.reno?.candidato ? a.flip.reno.roi : null, true),
      ],
    },
    tutti: {
      title: 'Tutti gli annunci target (no ottimo/ristrutturato)',
      rows: () => flipAds(),
      sortKey: 'pmq', sortDir: 1,
      cols: () => [
        col('esito', 'BIG', (a) => badge(a.esito, a.esito), (a) => a.esito),
        col('esitoSma', 'SMA', (a) => a.esito === 'Selezionato' ? '—' : badge(a.esitoSma, a.esitoSma), (a) => a.esitoSma),
        col('esitoMic', 'MIC', (a) => (a.esito === 'Selezionato' || a.esitoSma === 'Selezionato') ? '—' : badge(a.esitoMic, a.esitoMic), (a) => a.esitoMic),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('reno', 'RENO', (a) => a.flip?.reno?.candidato ? badge(num(a.flip.reno.roi, 1) + '%', a.flip.reno.semaforo) : '—', (a) => a.flip?.reno?.candidato ? a.flip.reno.roi : null, true),
        col('stale', 'STALE', (a) => a.flip?.stale ? badge(String(a.flip.stale.score), a.flip.stale.fascia) : '—', (a) => a.flip?.stale?.score, true),
      ],
    },
    multi: {
      title: 'Multi-portale — stesso immobile su più siti',
      rows: () => flipAds().filter((a) => a.multiPortale),
      sortKey: 'nfonti', sortDir: -1,
      cols: () => [
        col('nfonti', 'N. portali', (a) => badge(String(a.fonti?.length || 1), 'info'), (a) => a.fonti?.length || 1, true),
        col('portali', 'Portali', (a) => esc((a.fonti || []).map((f) => portalName(f.portale)).join(', ')), (a) => (a.fonti || []).map((f) => f.portale).join(',')),
        ...baseCols(),
        col('prezzi', 'Prezzi per portale', (a) => esc((a.fonti || []).map((f) => `${portalName(f.portale)}: ${eur(f.prezzo)}`).join(' · ')), (a) => a.prezzo, true),
      ],
    },
    novita: {
      title: 'Novità — nuovi e ribassati dall\'ultimo run',
      rows: () => flipAds().filter((a) => a.ledger?.nuovo || a.ledger?.ribassatoOggi),
      sortKey: 'novita', sortDir: 1,
      extra: { label: 'Novità', get: (a) => a.ledger?.nuovo ? 'Nuovo' : 'Ribassato', options: ['Nuovo', 'Ribassato'] },
      cols: () => [
        col('novita', 'Novità', (a) => a.ledger?.nuovo ? badge('NUOVO', 'verde') : badge('RIBASSATO', 'giallo'), (a) => a.ledger?.nuovo ? 0 : 1, true),
        col('firstSeen', 'Visto dal', (a) => esc(a.ledger?.firstSeen || ''), (a) => a.ledger?.firstSeen),
        col('ggObs', 'Gg osservati', (a) => num(a.ledger?.giorniOsservati), (a) => a.ledger?.giorniOsservati, true),
        col('ribassiObs', 'Ribassi', (a) => a.ledger?.ribassiOsservati ? String(a.ledger.ribassiOsservati) : '—', (a) => a.ledger?.ribassiOsservati, true),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('esito', 'BIG', (a) => badge(a.esito, a.esito), (a) => a.esito),
        col('esitoSma', 'SMA', (a) => a.esito === 'Selezionato' ? '—' : badge(a.esitoSma, a.esitoSma), (a) => a.esitoSma),
      ],
    },
    lead: {
      title: 'LEAD PRIVATI — affitti in scope, contatto manuale',
      rows: () => {
        if (isGlobal()) return (D.leadAffitti || []).filter(inTarget);
        return rawAds().filter((a) => inTarget(a) && a.leadAffitto);
      },
      sortKey: 'canone', sortDir: 1,
      extra: { label: 'Profilo', get: (a) => a.leadAffitto?.profilo, options: ['BIG', 'SMA'] },
      cols: () => [
        col('profilo', 'Profilo', (a) => badge(a.leadAffitto?.profilo || '', 'info'), (a) => a.leadAffitto?.profilo),
        col('privato', 'Privato', (a) => {
          const s = a.leadAffitto?.statoPrivato || '';
          const cls = s === 'verificato' ? 'verde' : s === 'da verificare' ? 'giallo' : 'info';
          const title = s === 'da verificare' ? 'Flag inferito (agenzia assente): aprire la scheda sul portale e verificare chi pubblica prima di contattare'
            : s === 'verificato' ? `Verifica manuale del ${a.leadAffitto?.verificaPrivato?.data || '?'}: ${a.leadAffitto?.verificaPrivato?.nota || ''}`
            : 'Il portale espone il tipo di inserzionista: privato dichiarato';
          return `<span class="badge ${cls}" title="${esc(title)}">${esc(s)}</span>`;
        }, (a) => a.leadAffitto?.statoPrivato),
        ...(isGlobal() ? [fonteCol()] : []),
        col('id', 'Annuncio', (a) => `${mortoBadge(a)}<a class="id-link" href="${esc(a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>`, (a) => a.id),
        col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
        col('zona', 'Zona', (a) => esc(subzona(a.zona) || a.zona), (a) => subzona(a.zona)),
        col('canone', 'Canone/mese', (a) => eur(a.prezzo), (a) => a.prezzo, true),
        col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
        col('locali', 'Locali', (a) => num(a.locali), (a) => a.locali, true),
        col('camere', 'Camere', (a) => num(a.camere), (a) => a.camere, true),
        col('stato', 'Stato', (a) => esc(a.stato), (a) => a.stato),
        col('pub', 'Pubblicato', (a) => esc((a.pubblicatoIl || '').slice(0, 10)), (a) => a.pubblicatoIl),
      ],
    },
    affitto: {
      title: 'AFFITTI → ACQUISTO — datati o sotto mercato, contatto manuale',
      rows: () => {
        if (isGlobal()) return (D.opportunitaAffitti || []).filter(inTarget);
        return rawAds().filter((a) => inTarget(a) && a.opportunitaAffitto);
      },
      sortKey: 'scoreAff', sortDir: -1,
      extra: { label: 'Livello', get: (a) => a.opportunitaAffitto?.livello, options: ['alto', 'medio', 'basso'] },
      cols: () => [
        col('scoreAff', 'Score', (a) => {
          const o = a.opportunitaAffitto;
          const cls = o?.livello === 'alto' ? 'verde' : o?.livello === 'medio' ? 'giallo' : 'info';
          const tip = (o?.segnali || []).map((s) => `${s.tipo} (${s.punti} pt): ${s.evidenza}`).join('\n');
          return `<span class="badge ${cls}" title="${esc(tip)}">${num(o?.score)}</span>`;
        }, (a) => a.opportunitaAffitto?.score, true),
        col('segnaliAff', 'Segnali', (a) => (a.opportunitaAffitto?.segnali || []).filter((s) => s.punti > 0)
          .map((s) => `<span class="badge info" title="${esc(s.evidenza)}">${esc(s.tipo)} ${s.punti}</span>`).join(' '),
        (a) => (a.opportunitaAffitto?.segnali || []).filter((s) => s.punti > 0).length, true),
        col('inserzionista', 'Chi pubblica', (a) => {
          if (a.privato === true) return a.leadAffitto?.statoPrivato === 'verificato' ? badge('privato ✓', 'verde') : badge('privato', 'info');
          return badge(a.agenzia || 'agenzia', 'giallo');
        }, (a) => a.privato === true ? 'privato' : (a.agenzia || 'agenzia')),
        ...(isGlobal() ? [fonteCol()] : []),
        col('id', 'Annuncio', (a) => `${mortoBadge(a)}<a class="id-link" href="${esc(a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>`, (a) => a.id),
        col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
        col('zona', 'Zona', (a) => esc(subzona(a.zona) || a.zona), (a) => subzona(a.zona)),
        col('canone', 'Canone/mese', (a) => eur(a.prezzo), (a) => a.prezzo, true),
        col('canoneMq', 'Canone €/m²', (a) => num(a.opportunitaAffitto?.canoneMq, 2), (a) => a.opportunitaAffitto?.canoneMq, true),
        col('scontoCanone', 'Sconto zona', (a) => a.opportunitaAffitto?.scontoCanone == null ? '—' : num(a.opportunitaAffitto.scontoCanone * 100, 0) + '%', (a) => a.opportunitaAffitto?.scontoCanone, true),
        col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
        col('stato', 'Stato', (a) => esc(a.stato), (a) => a.stato),
        col('pub', 'Pubblicato', (a) => esc((a.pubblicatoIl || '').slice(0, 10)), (a) => a.pubblicatoIl),
      ],
    },
    // ------------------------------------------------- FRONTE COLLI (D15)
    // Sezione COMPLETAMENTE SEPARATA dal radar storico: dati da payload.colli
    // (mai da global/portals), criteri hard/soft di core/colli-filters.mjs,
    // nessuna interazione con inTarget/BIG/SMA/ledger.
    colliSel: {
      title: 'COLLI — selezionati (tutti i criteri hard)',
      rows: () => (D.colli?.ads || []).filter((a) => a.esitoColli === 'Selezionato'),
      sortKey: 'prezzo', sortDir: 1,
      cols: () => colliCols(),
    },
    colliQuasi: {
      title: 'COLLI — quasi idonei (ordinati per criteri soddisfatti)',
      rows: () => (D.colli?.ads || []).filter((a) => a.esitoColli === 'Quasi idoneo'),
      sortKey: 'quasiRank', sortDir: -1,
      cols: () => colliCols(),
    },
    colliTutti: {
      title: 'COLLI — tutti gli annunci del fronte (selezionati + quasi idonei)',
      rows: () => (D.colli?.ads || []),
      sortKey: 'quasiRank', sortDir: -1,
      extra: { label: 'Esito', get: (a) => a.esitoColli, options: ['Selezionato', 'Quasi idoneo'] },
      cols: () => colliCols(),
    },
  };
  // Colonne del fronte Colli: badge per criterio (pattern segnaliAff) + dati
  // essenziali. climaΔ e hardOk sono i due ordinamenti principali.
  function colliCols() {
    const criterioBadge = (c) => {
      const cls = c.ok ? 'verde' : c.na ? 'info' : 'rosso';
      const ico = c.ok ? '✓' : c.na ? '?' : '✗';
      return `<span class="badge ${cls}" title="${esc(c.label)}: ${esc(c.evidenza || 'nessuna evidenza')}">${ico} ${esc(c.label.replace(/ \(.*\)$/, ''))}</span>`;
    };
    return [
      col('esito', 'Esito', (a) => badge(a.esitoColli, a.esitoColli === 'Selezionato' ? 'verde' : 'giallo'), (a) => a.esitoColli),
      col('hardOk', 'Hard', (a) => `<span class="badge ${a.colli?.hardOk === a.colli?.hardTot ? 'verde' : 'giallo'}" title="${esc((a.colli?.manca || []).join('\n'))}">${num(a.colli?.hardOk)}/${num(a.colli?.hardTot)}</span>`, (a) => a.colli?.hardOk, true),
      col('clima', 'Clima Δ luglio', (a) => {
        const c = a.clima;
        if (!c || c.deltaMax == null) return '<span class="badge info" title="Coordinate assenti o API non raggiungibile: criterio non valutabile">n/d</span>';
        return `<span class="badge ${c.ok ? 'verde' : 'rosso'}" title="${esc(c.motivazione)}">${c.deltaMax > 0 ? '+' : ''}${num(c.deltaMax, 1)} °C</span>`;
      }, (a) => a.clima?.deltaMax, true),
      col('quasiRank', 'Criteri', (a) => `${num(a.colli?.criteriSoddisfatti)}/${num(a.colli?.criteriTotali)} <span class="badge info" title="Punteggio bonus soft">★ ${num(a.colli?.score)}</span>`, (a) => a.colli?.quasiRank ?? a.colli?.criteriSoddisfatti, true),
      col('hard', 'Criteri hard', (a) => (a.colli?.criteri || []).filter((c) => c.tipo === 'hard').map(criterioBadge).join(' '), (a) => a.colli?.hardOk, true),
      col('id', 'Annuncio', (a) => `${mortoBadge(a)}<a class="id-link" href="${esc(a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>`, (a) => a.id),
      col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
      col('comune', 'Comune', (a) => esc(a.comune || subzona(a.zona) || a.zona), (a) => a.comune),
      col('prezzo', 'Prezzo', (a) => eur(a.prezzo), (a) => a.prezzo, true),
      col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
      col('camere', 'Camere', (a) => camereCell(a), (a) => a.camere ?? a.camereAI, true),
      col('bagni', 'Bagni', (a) => num(a.bagni ?? a.bagniAI), (a) => a.bagni ?? a.bagniAI, true),
      col('stato', 'Stato', (a) => esc(a.stato), (a) => a.stato),
      col('fonte', 'Fonte', (a) => badge(a.portale || 'colli'), (a) => a.portale),
    ];
  }
  const isColliView = () => String(state.view).startsWith('colli');
  const VIEW_LABELS = { dashboard: 'Dashboard', mappa: 'Mappa', novita: 'Novità', big: 'BIG', sma: 'SMA', mic: 'MIC', vzone: 'FLIP V3-ZONE', vzoneDV: 'Tutti i DA VERIFICARE', reno: 'FLIP RENO', stale: 'FLIP STALE', lead: 'Lead privati', affitto: 'Affitti → acquisto', tutti: 'Tutti', multi: 'Multi-portale', colliSel: 'Selezionati', colliQuasi: 'Quasi idonei', colliTutti: 'Tutti' };

  // ------------------------------------------------------------- sidebar
  function navButton(portalId, viewId, label, count) {
    const active = state.portal === portalId && state.view === viewId;
    return `<button class="nav-item${active ? ' active' : ''}" data-portal="${portalId}" data-view="${viewId}">${label}${count != null && count !== '' ? `<span class="n">${count}</span>` : ''}</button>`;
  }
  function renderNav() {
    const nav = $('#portal-nav');
    let html = '';

    // Sezione GLOBAL (deduplicata).
    const g = D.global || { ads: [] };
    const saved = state.portal; state.portal = 'global';
    const gc = { mappa: VIEWS.mappa.rows().length, big: VIEWS.big.rows().length, sma: VIEWS.sma.rows().length, mic: VIEWS.mic.rows().length, vzone: VIEWS.vzone.rows().length, vzoneDV: VIEWS.vzoneDV.rows().length, reno: VIEWS.reno.rows().length, stale: VIEWS.stale.rows().length, lead: VIEWS.lead.rows().length, affitto: VIEWS.affitto.rows().length, tutti: VIEWS.tutti.rows().length, multi: VIEWS.multi.rows().length };
    state.portal = saved;
    html += '<div class="portal global-portal"><div class="portal-name">🌐 GLOBAL<span class="soon">dedup</span></div>';
    const novitaCount = D.novita ? (D.novita.nuovi + D.novita.ribassati.length) : null;
    for (const id of ['dashboard', 'mappa', 'novita', 'big', 'sma', 'mic', 'vzone', 'reno', 'stale', 'lead', 'affitto', 'multi', 'tutti']) {
      const count = id === 'dashboard' ? '' : id === 'novita' ? (novitaCount ?? '') : gc[id];
      html += navButton('global', id, VIEW_LABELS[id], count);
    }
    html += '</div>';

    // Sezione speciale DA VERIFICARE (10/12): i candidati che matchano i criteri
    // noti ma hanno uno o più dati non pervenuti, navigabili PER CRITERIO.
    // data-extra preseleziona il filtro della vista vzoneDV al click.
    {
      const dv = D.vzone?.daVerificare || [];
      const counts = MANCANZE.map((c) => ({ ...c, n: dv.filter((a) => mancanzeDi(a).includes(c.id)).length }))
        .filter((c) => c.n > 0).sort((a, b) => b.n - a.n);
      html += `<div class="portal dv-portal"><div class="portal-name">🔍 DA VERIFICARE<span class="soon">${dv.length}</span></div>`;
      html += navButton('global', 'vzoneDV', VIEW_LABELS.vzoneDV, dv.length);
      for (const c of counts) {
        const active = state.portal === 'global' && state.view === 'vzoneDV' && state.extra === c.label;
        html += `<button class="nav-item${active ? ' active' : ''}" data-portal="global" data-view="vzoneDV" data-extra="${esc(c.label)}">${esc(c.label)}<span class="n">${c.n}</span></button>`;
      }
      html += '</div>';
    }

    // Portali attivi.
    for (const p of D.portals) {
      if (!p.active) continue;
      const sv = state.portal; state.portal = p.id;
      const c = { mappa: VIEWS.mappa.rows().length, big: VIEWS.big.rows().length, sma: VIEWS.sma.rows().length, mic: VIEWS.mic.rows().length, vzone: VIEWS.vzone.rows().length, vzoneDV: VIEWS.vzoneDV.rows().length, reno: VIEWS.reno.rows().length, stale: VIEWS.stale.rows().length, lead: VIEWS.lead.rows().length, affitto: VIEWS.affitto.rows().length, tutti: VIEWS.tutti.rows().length };
      state.portal = sv;
      html += `<div class="portal"><div class="portal-name">${esc(p.name)}</div>`;
      for (const id of ['dashboard', 'mappa', 'novita', 'big', 'sma', 'mic', 'vzone', 'vzoneDV', 'reno', 'stale', ...(c.lead ? ['lead'] : []), ...(c.affitto ? ['affitto'] : []), 'tutti']) {
        const count = id === 'dashboard' ? '' : id === 'novita' ? VIEWS.novita.rows().length : c[id];
        html += navButton(p.id, id, VIEW_LABELS[id], count);
      }
      html += '</div>';
    }

    // FRONTE COLLI (D15): gruppo di navigazione SEPARATO. Usa portal 'colli'
    // e le viste colliSel/colliQuasi/colliTutti, che leggono solo D.colli.
    // Nessuna vista storica (BIG/SMA/lead/affitto/mappa) è esposta qui, così
    // il fronte non può contaminare né essere contaminato dal radar Bologna.
    {
      const cc = {
        colliSel: VIEWS.colliSel.rows().length,
        colliQuasi: VIEWS.colliQuasi.rows().length,
        colliTutti: VIEWS.colliTutti.rows().length,
      };
      const rif = D.colli?.riferimentoClima;
      const sottotitolo = D.colli?.totale
        ? `${D.colli.totale} annunci · ${D.colli.comuni || 28} comuni`
        : 'nessun run';
      html += `<div class="portal colli-portal"><div class="portal-name">⛰️ COLLI BO/MO<span class="soon">${esc(sottotitolo)}</span></div>`;
      if (rif) {
        html += `<div class="portal-meta" title="Criterio hard: a luglio almeno ${num(rif.deltaMin)} °C in meno del quartiere Savena (media delle massime ${esc(rif.anni)}, ERA5-Land sulle coordinate dell'immobile)">🌡 Savena luglio: ${num(rif.mediaMax, 1)} °C → serve ≤ ${num(rif.mediaMax - rif.deltaMin, 1)} °C</div>`;
      }
      for (const id of ['colliSel', 'colliQuasi', 'colliTutti']) {
        html += navButton('colli', id, VIEW_LABELS[id], cc[id]);
      }
      html += navButton('colli', 'info', 'Criteri e metodo', '');
      html += '</div>';
    }

    // Aste & NPL (informativo).
    html += `<div class="portal"><div class="portal-name">🔨 Aste &amp; NPL</div>${navButton('aste', 'info', 'Informazioni', '')}</div>`;

    // Portali differiti (informativo).
    html += `<div class="portal"><div class="portal-name">⏸ Differiti<span class="soon">${(D.deferred || []).length}</span></div>${navButton('differiti', 'info', 'Elenco e motivazioni', '')}</div>`;

    nav.innerHTML = html;
    nav.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => {
      state.portal = b.dataset.portal;
      state.view = b.dataset.view;
      state.sortKey = null; state.expanded = null;
      state.chatFilter = null; state.chatRank = null;
      // BIG/SMA/MIC dalla navigazione: mostra subito i Selezionati (i "tutti"
      // restano a un clic dal filtro Esito in alto). Le voci DA VERIFICARE
      // passano il criterio mancante in data-extra.
      state.extra = b.dataset.extra || ((state.view === 'big' || state.view === 'sma' || state.view === 'mic') ? 'Selezionato' : '');
      $('#q').value = '';
      closeNav();
      render();
    }));
    const d = new Date(D.generatedAt);
    $('#meta').innerHTML = `Fonte: ${esc(D.source)}<br>Generato: ${d.toLocaleString('it-IT')}`;
  }

  // ------------------------------------------------------------- filtri
  function fillSelect(sel, values, keep) {
    const cur = keep ? sel.value : '';
    const first = sel.options[0].outerHTML;
    sel.innerHTML = first + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
    sel.value = values.includes(cur) ? cur : '';
  }
  function currentRows() {
    const v = VIEWS[state.view];
    if (!v || !v.rows) return [];
    let rows = v.rows();
    const q = $('#q').value.trim().toLowerCase();
    if (q) rows = rows.filter((a) => [a.id, a.titolo, a.zona, a.comune, a.agenzia, a.indirizzo, (a.fonti || []).map((f) => f.portale).join(' ')].join(' ').toLowerCase().includes(q));
    const fz = $('#f-zona').value;
    if (fz) rows = rows.filter((a) => subzona(a.zona) === fz);
    const fs = $('#f-stato').value;
    if (fs) rows = rows.filter((a) => (a.stato || 'n/d') === fs);
    if (v.extra && state.extra) {
      rows = v.extra.multi
        ? rows.filter((a) => v.extra.multi(a, state.extra))
        : rows.filter((a) => v.extra.get(a) === state.extra);
    }
    // Filtro applicato dalla chat (AND con i filtri manuali della vista).
    if (state.chatFilter) rows = rows.filter((a) => chatMatch(a, state.chatFilter));
    // Classifica chat: ordine esplicito per id (gli annunci fuori lista in coda).
    if (state.chatRank) {
      const order = state.chatRank;
      rows = [...rows].sort((a, b) => {
        const ia = order.has(String(a.id)) ? order.get(String(a.id)) : 1e9;
        const ib = order.has(String(b.id)) ? order.get(String(b.id)) : 1e9;
        return ia - ib;
      });
    }
    const key = state.chatRank ? null : (state.sortKey || v.sortKey);
    const dir = state.sortKey ? state.sortDir : (v.sortDir || 1);
    const cols = v.cols();
    const c = cols.find((x) => x.key === key);
    if (c) {
      rows = [...rows].sort((a, b) => {
        const va = c.sortVal(a), vb = c.sortVal(b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'it');
        return cmp * dir;
      });
    }
    return rows;
  }

  // ------------------------------------------------------------- dettaglio
  // Corpo del dettaglio: serve sia alla riga espansa della tabella sia al
  // pannello destro della vista Mappa (nessuna duplicazione di markup).
  function detailBody(a) {
    // Contatto telefonico: solo numeri GIÀ pubblicati (policy D4). Fail-closed:
    // se assente, avviso chiaro con link all'annuncio — mai numeri inventati.
    const telNum = String(a.telefono || '').trim();
    const chi = a.privato === true ? 'Privato' : (a.agenzia ? 'Agenzia ' + a.agenzia : 'Agenzia');
    const telHtml = telNum
      ? `<div class="contact-box"><span class="contact-label">📞 Chiama ${esc(chi)}</span><a class="contact-tel" href="tel:${esc(telNum.replace(/[^\d+]/g, ''))}">${esc(telNum)}</a></div>`
      : `<div class="contact-box contact-missing"><span class="contact-label">📞 ${esc(chi)}: numero non pubblicato</span><a href="${esc(a.url)}" target="_blank" rel="noopener">Apri l'annuncio e usa il contatto del portale ↗</a></div>`;
    const chips = [];
    for (const [k, label] of [['locali', 'locali'], ['bagni', 'bagni'], ['pianiEdificio', 'piani edificio'], ['cucina', 'cucina'], ['ascensore', 'ascensore'], ['arredato', 'arredato'], ['balcone', 'balcone'], ['terrazzo', 'terrazzo'], ['cantina', 'cantina'], ['riscaldamento', 'riscaldamento'], ['ape', 'APE']]) {
      if (a[k]) chips.push(`<span class="badge info">${esc(label)}: ${esc(a[k])}</span>`);
    }
    if (a.convertibile) chips.push(`<span class="badge info">convertibile in trilocale: ${esc(a.convertibile)}</span>`);
    if (a.camereAI != null) chips.push(`<span class="badge info" title="Registro ai-residui.json — campo verificato dall'AI sul testo, confidence ${a.camereAIConfidenza ?? '?'}">camere AI: ${num(a.camereAI)} (conf ${a.camereAIConfidenza ?? '?'})</span>`);
    if (a.convertibileAIEvidenza) chips.push(`<span class="badge info" title="Verifica AI sul testo">convertibilità AI: "${esc(a.convertibileAIEvidenza)}"</span>`);
    if (a.fonteStato) chips.push(`<span class="badge info">stato da ${esc(a.fonteStato)}</span>`);
    if (a.distanzaKm != null) chips.push(`<span class="badge info">dal centro: ${num(a.distanzaKm, 1)} km (${esc(a.centroVicino || '')})</span>`);
    if (a.poi?.rank != null) chips.push(`<span class="badge info">POI: ${num(a.poi.rank)} — ${esc(a.poi.etichetta || '')}</span>`);
    if (a.speseCondominio) chips.push(`<span class="badge info">condominio: ${esc(a.speseCondominio)}</span>`);
    if (a.fonteAggregata) chips.push(`<span class="badge info">fonte: ${esc(a.fonteAggregata)}</span>`);
    // Decision-model (pilot Alibaba): ranking additivo con probabilità.
    if (a.decision?.risposte?.promettente && !a.decision.risposte.promettente.sottoSoglia) {
      const p = a.decision.risposte.promettente;
      const cls = p.value === 'alto' ? 'verde' : p.value === 'medio' ? 'giallo' : 'info';
      const t = a.decision.risposte.trattabile;
      const tip = `Decision-model (p ${p.probability != null ? p.probability.toFixed(2) : '?'})${t && !t.sottoSoglia ? ` — trattabile: ${t.value ? 'sì' : 'no'} (p ${t.probability != null ? t.probability.toFixed(2) : '?'})` : ''}${a.decision.bonus ? ` — bonus +${a.decision.bonus}` : ''}`;
      chips.push(`<span class="badge ${cls}" title="${esc(tip)}">AI: ${esc(p.value)}${a.decision.bonus ? ` +${a.decision.bonus}` : ''}</span>`);
    }
    // Vision estesa (vision-run.mjs, Ollama locale): campi additivi con evidenza.
    if (a.visionSospetto) chips.push(`<span class="badge rosso" title="${esc(a.visionRendering?.evidenza || '')} — conf ${a.visionRendering?.confidence ?? '?'}">⚠️ RENDERING: foto non autentiche</span>`);
    if (a.statoVision) chips.push(`<span class="badge ${a.statoVision.discrepanza ? 'giallo' : 'info'}" title="Vision foto (conf ${a.statoVision.confidence ?? '?'}): ${esc(a.statoVision.evidenza || '')}${a.statoVision.discrepanza ? ' — DISCREPANTE dal portale (' + esc(a.stato) + ')' : ''}">foto: ${esc(a.statoVision.stato)}${a.statoVision.discrepanza ? ' ⚠' : ''}</span>`);
    if (a.camereVision?.camere != null) chips.push(`<span class="badge info" title="Vision ${esc(a.camereVision.fonte || '')} (conf ${a.camereVision.confidence ?? '?'}): ${esc(a.camereVision.evidenza || '')}">camere foto: ${num(a.camereVision.camere)}</span>`);
    if (a.visionQualita) chips.push(`<span class="badge info" title="Vision (conf ${a.visionQualita.confidence ?? '?'}): ${esc(a.visionQualita.evidenza || '')}">foto: ${esc(a.visionQualita.nFoto || '?')}${a.visionQualita.soloEsterni ? ', solo esterni' : ''}${a.visionQualita.fotoBuie ? ', buie' : ''}</span>`);
    if (a.dotazioniVision?.discrepanze?.length) chips.push(`<span class="badge giallo" title="${esc(a.dotazioniVision.discrepanze.map((d) => `${d.campo}: portale=${d.portale}, foto=${d.vision}`).join('; '))}">dotazioni: discrepanza foto/portale</span>`);
    if (a.prezzoVision != null) chips.push(`<span class="badge info" title="Prezzo letto dalla brochure PDF (vision), non dichiarato dal portale">prezzo brochure: ${eur(a.prezzoVision)}</span>`);
    // Regole testo completo (08/12): prezzo corretto dalla descrizione e
    // sotto prezzo sospetto da verificare (abitabile vs commerciale).
    if (a.prezzoDaTesto) chips.push(`<span class="badge giallo" title="Il portale dichiarava ${eur(a.prezzoDaTesto.prima)}, la descrizione dice &quot;${esc(a.prezzoDaTesto.evidenza)}&quot;">prezzo dal testo: ${eur(a.prezzoDaTesto.dopo)} ⚠</span>`);
    if (a.sottoPrezzoSospetto) chips.push(`<span class="badge giallo" title="${esc(a.sottoPrezzoSospetto.motivo)}">sotto prezzo (${num(a.sottoPrezzoSospetto.euroMq)} €/m²): verificare abitabilità</span>`);
    if (a.abitabilitaRischioAI) chips.push(`<span class="badge ${a.abitabilitaRischioAI.livello === 'alto' ? 'rosso' : 'giallo'}" title="Decision-model (p ${a.abitabilitaRischioAI.probability != null ? a.abitabilitaRischioAI.probability.toFixed(2) : '?'}): rischio che non sia residenziale già abitabile">AI: rischio abitabilità ${esc(a.abitabilitaRischioAI.livello)}</span>`);

    let fontiHtml = '';
    if (a.fonti?.length) {
      const rows = a.fonti.map((f) => `<div><span><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(portalName(f.portale))}</a>${f.agenzia ? ' · ' + esc(f.agenzia) : ''}${f.telefono ? ` · <a href="tel:${esc(String(f.telefono).replace(/[^\d+]/g, ''))}">📞 ${esc(f.telefono)}</a>` : ''}</span><span>${eur(f.prezzo)}</span></div>`).join('');
      fontiHtml = `<h4>Presente su ${a.fonti.length} portal${a.fonti.length > 1 ? 'i' : 'e'}</h4><div class="cost-table" style="margin-bottom:12px">${rows}</div>`;
    }

    let poiHtml = '';
    if (a.poi?.categories) {
      const cats = Object.entries(a.poi.categories).map(([k, c]) => `${esc(k)}: ${esc(c.nome || '')} (${num(c.distanzaM)} m)`).join(' · ');
      poiHtml = `<div class="motiv" style="margin-bottom:10px">POI — ${cats}</div>`;
    }

    let flipHtml = '';
    const r = a.flip?.reno;
    if (r?.candidato) {
      const row = (l, v, cls) => `<div><span>${l}</span><span class="${cls || ''}">${v}</span></div>`;
      flipHtml = `<h4>FLIP RENO — ${badge(r.semaforo.toUpperCase(), r.semaforo)} ROI netto ${num(r.roi, 1)}%</h4>
      <div class="cost-table">
        ${row('Prezzo richiesto', eur(a.prezzo))}
        ${row(`Lavori (${esc(r.tipoLavori)}, ${num(r.costoLavoriMq)} €/m²)`, '− ' + eur(r.costoLavori))}
        ${row('Registro + notaio + agenzia + holding', '− ' + eur(r.costiAccessori))}
        ${row('Capitale totale', eur(r.capitale), 'tot')}
        ${row(`ARV (${num(r.arvMq)} €/m² — ${esc(r.arvFonte)})`, eur(r.arvTot))}
        ${row('Margine lordo', eur(r.margineLordo))}
        ${row('Plusvalenza 26%', '− ' + eur(r.plusvalenza))}
        ${row('Margine netto', eur(r.margineNetto), 'tot ' + (r.margineNetto >= 0 ? 'pos' : 'neg'))}
        ${row('Offerta max per ROI ≥ 20%', eur(r.maxOffer), 'tot')}
      </div>`;
    } else if (r) {
      flipHtml = `<h4>FLIP RENO — non candidato</h4><div class="motiv" style="margin-bottom:10px">${esc(r.motivoPool)}</div>`;
    }
    // V3-ZONE (10/12/2026): tetti d'offerta del modello di zona, affiancati
    // alla vecchia stima netta RENO (decisione utente: affiancare).
    let vzoneHtml = '';
    const v = a.flip?.vzone;
    if (v && v.stato !== 'fuori') {
      const row = (l, val, cls) => `<div><span>${l}</span><span class="${cls || ''}">${val}</span></div>`;
      if (v.stato === 'da_verificare') {
        vzoneHtml = `<h4>V3-ZONE — ${badge('DA VERIFICARE', 'giallo')} ${v.segmento ? esc(v.segmento) + (v.provvisorio ? ' (provvisorio)' : '') : 'segmento n/d'}</h4>
        <div class="motiv" style="margin-bottom:10px">${esc((v.motivi || []).join('; '))}</div>`;
      } else {
        const comps = (v.comparabili || []).map((c) =>
          `<div><span><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.portale)}:${esc(shortId(c.id))}</a> · ${num(c.mq)} m² · ${esc(c.stato)}</span><span>${eur(c.prezzo)} (${esc(c.tipoPrezzo)})</span></div>`).join('');
        vzoneHtml = `<h4>V3-ZONE — ${badge(v.segmento, v.fascia === 'A' ? 'verde' : v.fascia === 'B' ? 'giallo' : 'rosso')} ${esc(v.zonaNome || '')} · ROI lordo ${num(v.roi, 1)}% · fascia ${esc(v.fascia)}</h4>
        <div class="cost-table">
          ${row(`Camere: ${num(v.camere)} (${esc(v.fonteCamere)})${v.zonaIncerta ? ' — zona incerta' : ''}`, `base ${num(v.baseMqEff)} €/m² — ${esc(v.fonteArv)}`)}
          ${row('Rivendita stimata (exit)', eur(v.exitStimato))}
          ${row(`Tetto offerta — completi (lavori ${eur(v.lavoriCompleti)})`, eur(v.tettoCompleti), v.scenario === 'completi' ? 'tot' : '')}
          ${row(`Tetto offerta — parziali (lavori ${eur(v.lavoriParziali)})`, eur(v.tettoParziali), v.scenario === 'parziali' ? 'tot' : '')}
          ${row(`Scenario ${esc(v.scenario)}${v.scenarioMotivato ? '' : ' (assunto: stato incerto)'}`, esc(v.assunzioneMqLavori || ''))}
          ${row('Prezzo richiesto', eur(v.prezzo))}
          ${row('Sconto necessario per il tetto', v.scontoNecessario != null ? num(v.scontoNecessario, 1) + '%' : '—', v.scontoNecessario > 6 ? 'neg' : 'pos')}
          ${row('Utile ante imposte al richiesto', eur(v.utile), 'tot ' + (v.utile >= 0 ? 'pos' : 'neg'))}
          ${row('Costo totale (acquisto 8% + fissi + lavori)', eur(v.costoTotale))}
          ${v.stress ? row(`Stress (${esc(v.stress.nota)})`, `utile ${eur(v.stress.utile)} · ROI ${num(v.stress.roi, 1)}%`, v.stress.roi >= 0 ? '' : 'neg') : ''}
          ${v.tettoNegativo ? row('⚠ Tetto negativo', 'l\'operazione non raggiunge l\'obiettivo', 'neg') : ''}
        </div>
        ${comps ? `<div class="motiv" style="margin:6px 0">Comparabili omogenei (${(v.comparabili || []).length}/3):</div><div class="cost-table">${comps}</div>` : '<div class="motiv" style="margin:6px 0">Comparabili insufficienti: stima di zona non confermata</div>'}
        ${(v.motivi || []).length ? `<div class="motiv" style="margin-bottom:10px">${esc(v.motivi.join('; '))}</div>` : ''}`;
      }
    }
    const s = a.flip?.stale;
    let staleHtml = '';
    if (s) {
      const gg = s.giorniOsservati != null && s.giorniOsservati > (s.giorniDichiarati ?? 0)
        ? `Online da ${num(s.giorniOnline)} giorni (osservati dal radar; dichiarati: ${num(s.giorniDichiarati ?? 0)})`
        : `Online da ${num(s.giorniOnline)} giorni`;
      staleHtml = `<h4>FLIP STALE — ${badge(s.fascia, s.fascia)} score ${num(s.score)}/100</h4>
      <div class="motiv" style="margin-bottom:10px">${gg} (${num(s.puntiGiorni)} pt) · ribassi: ${s.ribassi || 0} (${num(s.puntiRibassi)} pt) · keyword: ${esc((s.keyword || []).join(', ') || 'nessuna')} (${num(s.puntiKeyword)} pt)<br>Prezzo target suggerito: <strong>${eur(s.prezzoTarget)}</strong></div>`;
    }

    let ledgerHtml = '';
    const lg = a.ledger;
    if (lg) {
      const tl = (lg.timeline || []).map((p) => `<div><span>${esc(p.data)} · ${esc(portalName(p.fonte))}</span><span>${eur(p.prezzo)}</span></div>`).join('');
      const rip = (lg.ripubblicazioni || []).map((r) => `Ripubblicato il ${esc(r.data)} (${eur(r.prezzoPrima)} → ${eur(r.prezzoDopo)})`).join('<br>');
      ledgerHtml = `<h4>Memoria radar — dal ${esc(lg.firstSeen)} (${num(lg.giorniOsservati)} gg osservati)</h4>
      ${priceChartSvg(lg.timeline)}
      ${tl ? `<div class="cost-table">${tl}</div>` : ''}
      ${rip ? `<div class="motiv" style="margin-bottom:10px">${rip}</div>` : ''}`;
    }

    const imgs = [];
    if (a.foto) imgs.push(`<img src="${esc(a.foto)}" alt="Foto annuncio" loading="lazy">`);
    if (a.planimetriaUrl) imgs.push(`<img src="${esc(a.planimetriaUrl)}" alt="Planimetria" loading="lazy">`);
    const imgsHtml = imgs.length ? imgs.join('') : '<div class="ph">Nessuna immagine disponibile</div>';

    let opportunitaHtml = '';
    const oa = a.opportunitaAffitto;
    if (oa) {
      const cls = oa.livello === 'alto' ? 'verde' : oa.livello === 'medio' ? 'giallo' : 'info';
      const righe = (oa.segnali || []).map((s) => `<div><span>${esc(s.tipo)}</span><span>${s.punti} pt — ${esc(s.evidenza)}</span></div>`).join('');
      opportunitaHtml = `<h4>AFFITTI → ACQUISTO — ${badge(oa.livello.toUpperCase(), cls)} score ${num(oa.score)}/100</h4>
      <div class="cost-table" style="margin-bottom:12px">${righe}</div>
      <div class="motiv" style="margin-bottom:10px">Il canone non è un prezzo di vendita: contattare ${a.privato === true ? 'il privato' : "l'agenzia per raggiungere il proprietario"} dal portale d'origine e chiedere se è disposto a vendere.</div>`;
    }

    let colliHtml = '';
    if (a.esitoColli && a.colli) {
      const clsEs = a.esitoColli === 'Selezionato' ? 'verde' : a.esitoColli === 'Quasi idoneo' ? 'giallo' : 'rosso';
      const riga = (c) => `<div><span>${c.ok ? '✓' : c.na ? '?' : '✗'} ${esc(c.label)}</span><span>${esc(c.evidenza || '—')}</span></div>`;
      const hard = (a.colli.criteri || []).filter((c) => c.tipo === 'hard').map(riga).join('');
      const soft = (a.colli.criteri || []).filter((c) => c.tipo === 'soft').map(riga).join('');
      const cl = a.clima;
      const climaTxt = cl && cl.deltaMax != null
        ? `Δ luglio vs Savena: <b>${cl.deltaMax > 0 ? '+' : ''}${num(cl.deltaMax, 1)} °C</b> (media massime ${num(cl.mediaMax, 1)} °C, quota ${num(cl.elev)} m) — ${esc(cl.motivazione)}`
        : `Clima non valutabile (${esc(cl?.motivazione || 'coordinate assenti')}).`;
      colliHtml = `<h4>⛰️ FRONTE COLLI — ${badge(a.esitoColli.toUpperCase(), clsEs)} ${num(a.colli.criteriSoddisfatti)}/${num(a.colli.criteriTotali)} criteri · ★ ${num(a.colli.score)}</h4>
      <div class="motiv" style="margin-bottom:8px">${esc(a.motivazioneColli || '')}<br>${climaTxt}</div>
      <div class="cost-table" style="margin-bottom:8px;max-width:100%">${hard}</div>
      <div class="cost-table" style="margin-bottom:12px;max-width:100%">${soft}</div>`;
    }

    const motiv = [];
    if (a.leadAffitto) {
      const sp = a.leadAffitto.statoPrivato;
      const privTxt = sp === 'verificato'
        ? `Privato VERIFICATO il ${esc(a.leadAffitto.verificaPrivato?.data || '?')}${a.leadAffitto.verificaPrivato?.nota ? ' (' + esc(a.leadAffitto.verificaPrivato.nota) + ')' : ''}.`
        : sp === 'da verificare'
        ? '⚠️ Privato DA VERIFICARE caso per caso: il flag è inferito (agenzia assente), non dichiarato — aprire la scheda sul portale e confermare chi pubblica prima di contattare.'
        : 'Privato dichiarato dal portale (campo venditore esplicito).';
      motiv.push(`💬 LEAD PRIVATO (${esc(a.leadAffitto.profilo)}): annuncio di affitto ma in scope con gli altri filtri. ${privTxt} Il privato potrebbe essere interessato a vendere — contatto manuale dal portale d'origine (il canone non è un prezzo di vendita).`);
    }
    if (linkMorto(a)) {
      const v = a.verificaOrigine;
      motiv.push(`⚠️ LINK NON PIÙ ATTIVO sul portale (${esc(v.portale || a.portale)}, verificato il ${esc(String(v.verificatoIl || '').slice(0, 10))}). L'annuncio resta in lista: spesso viene disattivato e riattivato — telefonare al privato o all'agenzia d'origine${a.fonteAggregata ? ' (' + esc(a.fonteAggregata) + ')' : ''}${a.agenzia ? ' ' + esc(a.agenzia) : ''} per verificare l'occasione.`);
    }
    if (a.esito === 'Escluso' && a.motivazione) motiv.push(`BIG: ${esc(a.motivazione)}`);
    if (a.esito !== 'Selezionato' && a.esitoSma === 'Escluso' && a.motivazioneSma) motiv.push(`SMA: ${esc(a.motivazioneSma)}`);
    if (a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato' && a.esitoMic === 'Escluso' && a.motivazioneMic) motiv.push(`MIC: ${esc(a.motivazioneMic)}`);
    if (a.notaPlanimetria) motiv.push(`Planimetria: ${esc(a.notaPlanimetria)}`);
    if (a.altreCaratteristiche) motiv.push(`Altre caratteristiche: ${esc(a.altreCaratteristiche)}`);
    if (a.dettaglioSuperficie) motiv.push(`Dettaglio superficie: ${esc(a.dettaglioSuperficie)}`);

    return `<div class="detail"><div class="detail-grid">
      <div class="detail-imgs">${imgsHtml}<div class="motiv">${esc(a.indirizzo || '')} — ${esc(a.comune || '')}<br>${a.agenzia ? 'Agenzia: ' + esc(a.agenzia) : 'Privato'}<br>Pubblicato: ${esc((a.pubblicatoIl || '').slice(0, 10))} · Aggiornato: ${esc((a.aggiornatoIl || '').slice(0, 10))}</div></div>
      <div>
        ${telHtml}
        <div class="chips">${chips.join('')}</div>
        ${fontiHtml}
        ${poiHtml}
        ${motiv.length ? `<div class="motiv" style="margin-bottom:10px">${motiv.join('<br>')}</div>` : ''}
        ${colliHtml}${opportunitaHtml}${vzoneHtml}${flipHtml}${staleHtml}${ledgerHtml}
        <h4>Descrizione</h4><div class="desc">${esc(a.descrizione || 'n/d')}</div>
        ${a.urlOrigine ? `<a href="${esc(a.urlOrigine)}" target="_blank" rel="noopener">Apri l'annuncio ORIGINALE (contatto diretto) ↗</a> · ` : ''}
        <a href="${esc(a.url)}" target="_blank" rel="noopener">Apri l'annuncio su ${esc(portalName(a.portale))} ↗</a>
      </div>
        </div></div>`;
  }
  // Riga espansa della tabella: stesso corpo, avvolto nella cella.
  function detailHtml(a) { return `<td colspan="99">${detailBody(a)}</td>`; }

  // Grafico a linea dell'andamento prezzo: sorgente unico price-chart.js
  // (caricato prima di app.js, testato via core/price-chart.mjs).
  const priceChartSvg = (timeline) => window.RADAR_PRICE_CHART
    ? window.RADAR_PRICE_CHART.priceChartSvg(timeline, { esc, eur, num, portalName })
    : '';

  // ------------------------------------------------------------- dashboard
  function kpi(v, l, view, extra) { return `<div class="kpi${view ? ' clickable' : ''}" ${view ? `data-view="${view}"` : ''}${extra ? ` data-extra="${esc(extra)}"` : ''}><div class="v">${v}</div><div class="l">${l}</div></div>`; }
  function mini(a, right, view) { return `<div class="mini-row" data-view="${view}" data-id="${esc(a.id)}"><span class="t">${esc(a.id)} — ${esc(subzona(a.zona) || a.comune)} · ${eur(a.prezzo)}</span><span class="v">${right}</span></div>`; }

  // ------------------------------------------------------------- vista Mappa
  // Leaflet è caricato lazy dal CDN solo quando la vista Mappa ha selezionati
  // con coordinate. Promise cachata (idempotente); se window.L esiste già non
  // si ricarica nulla.
  let leafletPromise = null;
  let selMap = null;          // istanza L.map corrente (una sola, vista Mappa)
  let mapToken = 0;           // token di render: invalida i load async superati
  let mapSignature = null;    // firma dei gruppi montati: cambia => rimonta
  let mapMarkers = new Map(); // id annuncio -> marker (segnaposto del gruppo)
  let mapHighlighted = null;  // marker evidenziato dalla selezione corrente
  let mapResizeHandler = null;
  let mapWheelHandlers = null;  // { onCtrl, onBlur } per lo zoom Ctrl+rotella

  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      if (!document.querySelector('link[data-leaflet]')) {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
        css.crossOrigin = '';
        css.dataset.leaflet = '1';
        document.head.appendChild(css);
      }
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      s.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
      s.crossOrigin = '';
      s.onload = () => window.L ? resolve(window.L) : reject(new Error('Leaflet non disponibile'));
      // CDN irraggiungibile (offline/file://): reset per ritentare al render dopo.
      s.onerror = () => { leafletPromise = null; reject(new Error('CDN Leaflet non raggiungibile')); };
      document.head.appendChild(s);
    });
    return leafletPromise;
  }
  // Distrugge l'istanza (uscita dalla vista Mappa o dati diversi) e invalida
  // eventuali load async in corso: niente istanze orfane né listener appesi.
  function destroySelMap() {
    mapToken++;
    mapSignature = null;
    mapMarkers = new Map();
    mapHighlighted = null;
    if (mapResizeHandler) { window.removeEventListener('resize', mapResizeHandler); mapResizeHandler = null; }
    if (mapWheelHandlers) {
      window.removeEventListener('keydown', mapWheelHandlers.onCtrl);
      window.removeEventListener('keyup', mapWheelHandlers.onCtrlUp);
      window.removeEventListener('blur', mapWheelHandlers.onBlur);
      mapWheelHandlers = null;
    }
    if (selMap) { try { selMap.remove(); } catch { /* già rimossa */ } selMap = null; window.__radarMap = null; }
  }

  const hasCoord = (a) => typeof a.lat === 'number' && typeof a.lon === 'number' &&
    isFinite(a.lat) && isFinite(a.lon) && Math.abs(a.lat) <= 90 && Math.abs(a.lon) <= 180;
  // Più annunci possono condividere coordinate identiche (arrotondate dal
  // portale): un solo marker per punto, dettaglio del gruppo nella barra destra.
  function mapGroups(selBig, selSma) {
    const groups = new Map();
    for (const [list, cat] of [[selBig, 'BIG'], [selSma, 'SMA']]) {
      for (const a of list) {
        if (!hasCoord(a)) continue;
        const key = `${a.lat},${a.lon}`;
        if (!groups.has(key)) groups.set(key, { lat: a.lat, lon: a.lon, items: [] });
        groups.get(key).items.push({ a, cat });
      }
    }
    return [...groups.values()];
  }
  // -------------------------------------------------- vista Mappa (overlay)
  const MAP_SIDE_EMPTY = '<div class="map-side-empty motiv">Clicca un immobile sulla mappa</div>';
  let mapGroupsCache = [];  // gruppi dell'ultimo render (evita ricalcoli nei click)

  // Gruppo (coordinate identiche) che contiene l'annuncio indicato.
  function mapGroupById(groups, id) {
    if (id == null) return null;
    return groups.find((g) => g.items.some((it) => String(it.a.id) === String(id))) || null;
  }

  // Riquadro di un annuncio del gruppo: id + prezzo + badge BIG/SMA.
  function mapTabHtml(it) {
    const a = it.a;
    const sel = String(a.id) === String(state.expanded) ? ' is-sel' : '';
    return `<button type="button" class="map-tab${sel}" data-id="${esc(a.id)}">
      <span class="map-tab-id">${esc(a.id)}</span>
      <span class="map-tab-price">${eur(a.prezzo)}</span>
      ${badge(it.cat, it.cat === 'BIG' ? 'verde' : 'info')}
    </button>`;
  }

  // Scrive la barra destra in base a state.expanded (unico stato di selezione).
  function renderMapSide(groups) {
    const side = $('#mapview-side');
    if (!side) return;
    const g = mapGroupById(groups, state.expanded);
    if (!g) { side.innerHTML = MAP_SIDE_EMPTY; return; }
    // Il primo annuncio del gruppo fa da default quando l'id non è nel gruppo.
    const cur = g.items.find((it) => String(it.a.id) === String(state.expanded)) || g.items[0];
    const a = cur.a;
    const list = g.items.length > 1
      ? `<div class="map-tabs">${g.items.map(mapTabHtml).join('')}</div>`
      : '';
    side.innerHTML = `<div class="map-side-head">
      <span class="map-side-title">${esc(a.id)}${g.items.length > 1 ? ` · ${g.items.length} annunci` : ''}</span>
      <button type="button" class="map-side-close" title="Chiudi dettaglio">✕</button>
    </div>
    ${list}
    <div class="map-detail">
      <a class="map-detail-open" href="${esc(a.url)}" target="_blank" rel="noopener">Apri annuncio su ${esc(portalName(a.portale))} ↗</a>
      ${detailBody(a)}
    </div>`;
    // Click sulle tab del gruppo: cambia solo il dettaglio, non la mappa.
    side.querySelectorAll('.map-tab').forEach((btn) => {
      btn.addEventListener('click', () => selectMapAd(btn.dataset.id));
    });
    const close = side.querySelector('.map-side-close');
    if (close) close.addEventListener('click', () => clearMapDetail());
  }

  // Pin HTML al posto dei circleMarker: dentro, ben leggibile, lo score FLIP
  // RENO (ROI% arrotondato) o, per i gruppi senza RENO, il numero di annunci.
  const mapReno = (it) => (it.a.flip?.reno?.candidato ? it.a.flip.reno : null);
  function mapPinLabel(g) {
    const rois = g.items.map(mapReno).filter(Boolean).map((r) => r.roi).filter((v) => typeof v === 'number' && isFinite(v));
    if (rois.length) return `${Math.round(Math.max(...rois))}%`;
    return g.items.length > 1 ? String(g.items.length) : '';
  }

  // Evidenzia il pin selezionato (anello ambra via CSS + z-index alto);
  // ripristina il precedente. L.marker non ha bringToFront: si usa
  // setZIndexOffset (base salvata in marker.__baseZ alla creazione).
  function mapHighlight(group) {
    if (mapHighlighted) {
      const { el, marker } = mapHighlighted;
      el.classList.remove('is-sel');
      marker.setZIndexOffset(marker.__baseZ || 0);
      mapHighlighted = null;
    }
    if (!group) return;
    for (const it of group.items) {
      const m = mapMarkers.get(String(it.a.id));
      const el = m && m.getElement();
      if (!el) continue;
      el.classList.add('is-sel');
      m.setZIndexOffset((m.__baseZ || 0) + 1000);
      mapHighlighted = { el, marker: m };
      break;
    }
  }

  // Selezione da click su marker/tab: aggiorna barra + hash, NON rimonta la mappa.
  function selectMapAd(id, groups) {
    state.expanded = id == null ? null : String(id);
    const gs = groups || mapGroupsCache;
    renderMapSide(gs);
    mapHighlight(mapGroupById(gs, state.expanded));
    syncHash();
  }
  function clearMapDetail() {
    state.expanded = null;
    renderMapSide(mapGroupsCache);
    mapHighlight(null);
    syncHash();
  }

  // Tooltip hover: tutti i dati sintetici dell'annuncio + descrizione + link.
  // interactive:true è necessario per poter cliccare il link nel tooltip.
  // Per i gruppi a coordinate identiche elenca una riga per annuncio.
  function mapTipRow(it) {
    const a = it.a;
    const bits = [];
    const r = mapReno(it);
    if (r) bits.push(`RENO ${badge(r.semaforo.toUpperCase(), r.semaforo)} ROI ${num(r.roi, 1)}%`);
    const s = a.flip?.stale;
    if (s) bits.push(`STALE ${badge(s.fascia, s.fascia)} score ${num(s.score)}`);
    return `<div class="tip-row"><span class="tip-id">${esc(a.id)}</span> ${badge(it.cat, it.cat === 'BIG' ? 'verde' : 'info')}
      <div class="tip-main">${eur(a.prezzo)}${a.superficieMq != null ? ` · ${num(a.superficieMq)} m²` : ''}${pmq(a) != null ? ` · ${num(pmq(a))} €/m²` : ''}${(a.camere ?? a.camereAI) != null ? ` · ${num(a.camere ?? a.camereAI)} cam` : ''}</div>
      ${r ? `<div class="motiv">margine netto ${eur(r.margineNetto)} · offerta max ${eur(r.maxOffer)}</div>` : ''}
      ${s ? `<div class="motiv">online ${num(s.giorniOnline)} gg · target ${eur(s.prezzoTarget)}</div>` : ''}
      ${bits.length ? `<div class="tip-badges">${bits.join(' ')}</div>` : ''}
    </div>`;
  }
  function mapTooltipHtml(g) {
    const rows = g.items.map(mapTipRow).join('');
    const a = g.items[0].a;  // dati comuni: zona, descrizione, link del gruppo
    const desc = String(a.descrizione || '').trim();
    const descHtml = desc
      ? `<div class="tip-sect">Descrizione</div><div class="tip-desc">${esc(desc.length > 420 ? desc.slice(0, 420).trimEnd() + '…' : desc)}</div>`
      : '';
    return `<div class="flip-tip-in">
      <div class="tip-head"><strong>${esc(subzona(a.zona) || a.comune || a.titolo || a.id)}</strong>${g.items.length > 1 ? ` <span class="badge info">${g.items.length} annunci</span>` : ''}</div>
      ${a.indirizzo ? `<div class="motiv">${esc(a.indirizzo)}</div>` : ''}
      ${rows}
      ${descHtml}
      <div class="tip-foot"><a href="${esc(a.url)}" target="_blank" rel="noopener">Apri annuncio ↗</a>${g.items.length > 1 ? ' <span class="motiv">· clic = dettaglio nella barra</span>' : ''}</div>
    </div>`;
  }

  // Monta Leaflet dentro #mapview-canvas (una sola istanza per vista).
  function initMapView(groups) {
    const token = mapToken;
    loadLeaflet().then((L) => {
      // Guard contro render concorrenti: il contenitore deve essere ancora
      // nel DOM e appartenere al render che ha lanciato il load.
      if (token !== mapToken) return;
      const el = $('#mapview-canvas');
      if (!el || !el.isConnected) return;
      const map = L.map(el, { scrollWheelZoom: false, zoomControl: false });
      // Zoom in basso a sinistra: il pulsante "← Dashboard" (.mapview-ctrls,
      // top-left) non si sovrappone più al "+".
      L.control.zoom({ position: 'bottomleft' }).addTo(map);
      selMap = map;
      window.__radarMap = map;  // handle per smoke test/debug
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      const pts = groups.map((g) => [g.lat, g.lon]);
            // Container appena reso visibile: dimensioni allineate subito, o
            // fitBounds userebbe una size 0 e non centrerebbe nulla.
            map.invalidateSize();
            // Selezione da URL (?open=<id>): centra sul gruppo dell'annuncio scelto.
            const selGroup = mapGroupById(groups, state.expanded);
            if (selGroup) map.setView([selGroup.lat, selGroup.lon], 15);
            else if (pts.length === 1) map.setView(pts[0], 15);
            else if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30] });
      for (const g of groups) {
        // Pin HTML: dentro il cerchio lo score FLIP RENO (ROI%) ben leggibile,
        // o il numero di annunci per i gruppi senza candidati RENO.
        const label = mapPinLabel(g);
        const multi = g.items.length > 1;
        const size = label.length >= 4 ? (multi ? 54 : 48) : (multi ? 46 : 40);
        // Gruppo misto BIG+SMA: prevale il verde BIG; il tooltip distingue per badge.
        const cat = g.items.some((it) => it.cat === 'BIG') ? 'big' : 'sma';
        const icon = L.divIcon({
          className: 'map-pin-wrap',
          html: `<div class="map-pin ${cat}${multi ? ' multi' : ''}" style="width:${size}px;height:${size}px">` +
            (label ? `<span class="map-pin-label"${label.length >= 4 ? ' style="font-size:12px"' : ''}>${esc(label)}</span>` : '') + '</div>',
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });
        const marker = L.marker([g.lat, g.lon], { icon, riseOnHover: true, zIndexOffset: multi ? 400 : 0 }).addTo(map);
        marker.__baseZ = multi ? 400 : 0;
        // Nessun bindPopup: al click il dettaglio va nella barra destra.
        // offset 0: il bordo inferiore del tooltip tocca il bordo superiore
        // del pin (niente gap tra i due).
        marker.bindTooltip(mapTooltipHtml(g), { direction: 'top', interactive: true, sticky: false, opacity: 1, className: 'flip-tip', offset: [0, -size / 2] });
        // Chiusura ritardata del tooltip hover. Leaflet 1.9.4 registra
        // `mouseout → closeTooltip` IMMEDIATO sul marker (Tooltip.js,
        // _initTooltipInteractions): il "ponte" aggiungeva solo un secondo
        // handler, ma quello nativo chiudeva comunque il tooltip appena il
        // mouse lasciava il pin, prima di poter raggiungere il pannello.
        // Qui il binding nativo viene rimosso e sostituito: il tooltip resta
        // aperto finché il mouse è sul pin O sul pannello; si chiude 250ms
        // dopo che il mouse li ha lasciati entrambi. Listener registrati UNA
        // volta per marker (non a ogni tooltipopen, che accumulerebbe handler).
        // closeTooltip arriva via prototype: `off('mouseout', fn)` non lo
        // rimuove (Leaflet confronta fn === listener.fn). Senza funzione,
        // off rimuove TUTTI i listener mouseout del marker: bindTooltip è
        // appena stato chiamato, quindi c'è solo quello nativo.
        marker.off('mouseout');
        {
          const tip = marker.getTooltip();
          let closeTimer = null;
          const cancel = () => { if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; } };
          // :hover è inaffidabile col DOM rimosso/reinserito da Leaflet in
          // apertura/chiusura: si traccia lo stato con enter/leave reali.
          let tipHover = false;
          const scheduleClose = () => {
            cancel();
            closeTimer = setTimeout(() => {
              closeTimer = null;
              if (!tipHover && marker.isTooltipOpen()) marker.closeTooltip();
            }, 250);
          };
          marker.on('mouseover', cancel);
          marker.on('mouseout', scheduleClose);
          marker.on('tooltipopen', () => {
            cancel();
            const elTip = tip.getElement();
            if (!elTip || elTip.__hoverBridge) return;
            elTip.__hoverBridge = true;
            elTip.addEventListener('mouseenter', () => { tipHover = true; cancel(); });
            elTip.addEventListener('mouseleave', () => { tipHover = false; scheduleClose(); });
          });
          marker.on('tooltipclose', () => { tipHover = false; cancel(); });
        }
        const el = marker.getElement();
        if (el) {
          el.setAttribute('role', 'button');
          el.setAttribute('aria-label', `Immobile ${g.items.map((it) => it.a.id).join(', ')}`);
          marker.on('mouseover', () => el.classList.add('is-hover'));
          marker.on('mouseout', () => el.classList.remove('is-hover'));
        }
        marker.on('click', () => {
          // Gruppo multiplo: default il primo annuncio, se non già selezionato.
          const already = g.items.some((it) => String(it.a.id) === String(state.expanded));
          if (!already) state.expanded = String(g.items[0].a.id);
          selectMapAd(state.expanded, groups);
        });
        for (const it of g.items) mapMarkers.set(String(it.a.id), marker);
      }
      mapHighlight(selGroup);
      // Zoom solo con Ctrl (o Meta) + rotella: la rotella senza modificatore
      // scorre la pagina, niente zoom accidentale durante il pan.
      const isMod = (ev) => ev.key === 'Control' || ev.key === 'Meta';
      const onCtrlDown = (ev) => {
        const tag = (ev.target && ev.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        if (isMod(ev)) map.scrollWheelZoom.enable();
      };
      const onCtrlUp = (ev) => { if (isMod(ev)) map.scrollWheelZoom.disable(); };
      const onBlur = () => map.scrollWheelZoom.disable();
      mapWheelHandlers = { onCtrl: onCtrlDown, onCtrlUp, onBlur };
      window.addEventListener('keydown', onCtrlDown);
      window.addEventListener('keyup', onCtrlUp);
      window.addEventListener('blur', onBlur);
      // Contenitore appena visibile: ricalcola le dimensioni al frame dopo.
            requestAnimationFrame(() => { if (selMap) { selMap.invalidateSize(); } });
      // Resize: un solo listener, rimosso in destroySelMap().
      mapResizeHandler = () => { if (state.view === 'mappa' && selMap) { updateMapTop(); selMap.invalidateSize(); } };
      window.addEventListener('resize', mapResizeHandler);
    }).catch(() => {
      if (token !== mapToken) return;
      const el = $('#mapview-canvas');
      if (el && el.isConnected) el.innerHTML = '<div class="map-fallback motiv">Mappa non disponibile offline</div>';
    });
  }

  // Vista Mappa: altezza reale della topbar (dipende dal viewport) in --map-top.
    function updateMapTop() {
      const tb = document.querySelector('.topbar');
      if (tb) document.body.style.setProperty('--map-top', `${Math.round(tb.getBoundingClientRect().height)}px`);
    }

    // Vista Mappa: overlay full screen + barra dettaglio a destra.
  function renderMapView() {
    const groups = mapGroups(selBigAds(), selSmaAds());
    mapGroupsCache = groups;
    const nBig = groups.reduce((n, g) => n + g.items.filter((it) => it.cat === 'BIG').length, 0);
    const nSma = groups.reduce((n, g) => n + g.items.filter((it) => it.cat === 'SMA').length, 0);
    const senzaCoord = (selBigAds().length + selSmaAds().length) - (nBig + nSma);
    const counts = $('#mapview-counts');
    if (counts) counts.innerHTML = `${nBig} BIG · ${nSma} SMA${senzaCoord > 0 ? `<span class="mapview-note"> · ${senzaCoord} senza coordinate</span>` : ''}`;
    // Firma dei gruppi: se identica la mappa esistente resta (nessun rimontaggio).
    const sig = groups.map((g) => `${g.lat},${g.lon}:${g.items.map((it) => it.a.id).join('|')}`).join(';');
    const el = $('#mapview-canvas');
    if (el && selMap && mapSignature === sig && el.isConnected) {
      mapHighlight(mapGroupById(groups, state.expanded));
      renderMapSide(groups);
      requestAnimationFrame(() => { if (selMap) selMap.invalidateSize(); });
      return;
    }
    // Serve montare: distruggi l'eventuale istanza precedente e pulisci il canvas.
    destroySelMap();
    mapSignature = sig;
    if (el) el.innerHTML = '';
    renderMapSide(groups);
    if (!groups.length) {
      if (el) el.innerHTML = '<div class="map-fallback motiv">Nessun selezionato con coordinate</div>';
      return;
    }
    initMapView(groups);
  }

  function renderDashboard() {
    const ads = targetAds();
    const flip = flipAds();
    const selBig = flip.filter((a) => a.esito === 'Selezionato');
    const selSma = flip.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato');
    const selMic = flip.filter((a) => a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato' && a.esitoMic === 'Selezionato');
    const reno = flip.filter((a) => a.flip?.reno?.candidato).sort((a, b) => b.flip.reno.roi - a.flip.reno.roi);
    const stale = flip.filter((a) => a.flip?.stale).sort((a, b) => b.flip.stale.score - a.flip.stale.score);
    const lead = VIEWS.lead.rows();
    const oppAff = VIEWS.affitto.rows();
    const fuori = rawAds().filter((a) => !isAffitto(a)).length - ads.length;

    let globalBlock = '';
    if (isGlobal()) {
      const g = D.global || {};
      const med = median(ads.map(pmq));
      // Conteggio per portale degli annunci nell'area ammessa (inTarget filtra
      // solo per comune: NON sono i selezionati BIG/SMA).
      const byPortal = {};
      for (const a of ads) for (const f of (a.fonti || [{ portale: a.portale }])) byPortal[f.portale] = (byPortal[f.portale] || 0) + 1;
      const portalRows = Object.entries(byPortal).sort((a, b) => b[1] - a[1])
        .map(([id, n]) => `<div class="mini-row" data-portal="${id}"><span class="t">${esc(portalName(id))}</span><span class="v">${n}</span></div>`).join('');
      const medByComune = ALLOWED.map((c) => {
        const m = median(ads.filter((a) => String(a.comune || '').toLowerCase() === c).map(pmq));
        return `<div class="mini-row"><span class="t">${esc(c)}</span><span class="v">${m != null ? num(m) + ' €/m²' : '—'}</span></div>`;
      }).join('');
      let novitaBlock = '';
      const nv = D.novita;
      if (nv) {
        const ribRows = nv.ribassati.slice(0, 8).map((r) => {
          const a = (g.ads || []).find((x) => x.ledger?.key === r.id);
          const label = a ? `${a.id} — ${subzona(a.zona) || a.comune}` : r.id;
          const pct = r.da ? ((r.a - r.da) / r.da * 100) : null;
          return `<div class="mini-row"${a ? ` data-view="novita" data-id="${esc(a.id)}"` : ''}><span class="t">${esc(label)}</span><span class="v">${eur(r.da)} → ${eur(r.a)}${pct != null ? ` (${num(pct, 1)}%)` : ''}</span></div>`;
        }).join('');
        const sparitiRows = nv.spariti.slice(0, 8).map((s) =>
          `<div class="mini-row"><span class="t">${esc(s.titolo || s.key)} — ${esc(s.zona || s.comune || '')}</span><span class="v">${eur(s.prezzo)} · fino al ${esc(s.lastSeen)}</span></div>`).join('');
        novitaBlock = `
      <div class="kpis">
        ${kpi(nv.nuovi, 'Nuovi dall\'ultimo run', 'novita')}
        ${kpi(nv.ribassati.length, 'Ribassati oggi', 'novita')}
        ${kpi(nv.spariti.length, 'Spariti (probabili vendite)')}
        ${kpi(nv.ripubblicati, 'Ripubblicazioni rilevate')}
        ${kpi(nv.vociTotali, 'Voci in memoria radar')}
      </div>
      ${nv.guardAttivo ? `<div class="card" style="margin-bottom:14px"><div class="motiv">⚠️ GUARD attiva: copertura del run ridotta (pausa lunga o portale rotto) — le sparizioni non sono marcate finché la copertura non risale.${nv.sparitiConfermati ? ` Eccezione: ${nv.sparitiConfermati} sparizioni confermate (assenti da almeno 2 run) marcate comunque.` : ''}</div></div>` : ''}
      <div class="dash-grid" style="margin-bottom:14px">
        <div class="card"><h3>Ribassi osservati</h3>${ribRows || '<div class="motiv">Nessun ribasso rilevato</div>'}</div>
        <div class="card"><h3>Spariti dal mercato — probabili vendite</h3>${sparitiRows || '<div class="motiv">Nessuna sparizione recente</div>'}</div>
      </div>`;
      }
      globalBlock = `
      <div class="kpis">
        ${kpi(g.totaleLordo ?? ads.length, 'Annunci lordi (tutti i portali)')}
        ${kpi(g.duplicatiRimossi ?? 0, 'Duplicati rimossi')}
        ${kpi(g.ads?.length ?? rawAds().length, 'Immobili unici (dedup)')}
        ${kpi(g.multiPortale ?? 0, 'Multi-portale', 'multi')}
        ${kpi(med != null ? num(med) : '—', '€/m² mediano area ammessa')}
      </div>
      ${novitaBlock}
      <div class="dash-grid" style="margin-bottom:14px">
        <div class="card"><h3>Annunci area ammessa per portale</h3>${portalRows || '<div class="motiv">Nessun dato</div>'}</div>
        <div class="card"><h3>€/m² mediano per comune</h3>${medByComune}</div>
      </div>`;
    }

    // Pannello "criteri non pervenuti" (10/12): i DA VERIFICARE classificati
    // per ciò che manca, con conteggi cliccabili che aprono la vista filtrata.
    // Un annuncio può avere più mancanze: i conteggi si sovrappongono (somma > totale).
    let mancBlock = '';
    if (isGlobal() && D.vzone) {
      const dv = D.vzone.daVerificare || [];
      const counts = MANCANZE.map((c) => ({ ...c, n: dv.filter((a) => mancanzeDi(a).includes(c.id)).length }))
        .filter((c) => c.n > 0).sort((a, b) => b.n - a.n);
      const altro = dv.filter((a) => !mancanzeDi(a).length).length;
      const rows = counts.map((c) =>
        `<div class="mini-row" data-view="vzoneDV" data-extra="${esc(c.label)}"><span class="t">${esc(c.label)}</span><span class="v">${c.n}</span></div>`).join('')
        + (altro ? `<div class="mini-row" data-view="vzoneDV"><span class="t">Altro / motivo non classificato</span><span class="v">${altro}</span></div>` : '');
      mancBlock = `
      <div class="dash-grid" style="margin-bottom:14px">
        <div class="card"><h3>DA VERIFICARE — per criterio non pervenuto (${dv.length})</h3>
          <div class="motiv" style="margin-bottom:6px">Clicca un criterio per aprire l'elenco filtrato. Un annuncio con più mancanze compare in ogni categoria pertinente.</div>
          ${rows || '<div class="motiv">Nessun dato mancante</div>'}
        </div>
        <div class="card"><h3>Match completi — dove guardare</h3>
          <div class="mini-row" data-view="vzone"><span class="t">V3-ZONE: valutati con ROI ok / trattativa</span><span class="v">${D.vzone.counts.fasciaA + D.vzone.counts.fasciaB}</span></div>
          <div class="mini-row" data-view="big" data-extra="Selezionato"><span class="t">Selezionati BIG (tutti i criteri ok)</span><span class="v">${selBig.length}</span></div>
          <div class="mini-row" data-view="sma" data-extra="Selezionato"><span class="t">Selezionati SMA</span><span class="v">${selSma.length}</span></div>
          <div class="mini-row" data-view="mic" data-extra="Selezionato"><span class="t">Selezionati MIC</span><span class="v">${selMic.length}</span></div>
        </div>
      </div>`;
    }

    // Sintesi operativa (target + migliori FLIP) in cima alla dashboard: è
    // quello che si guarda per primo, sopra i numeri di copertura globale.
    const focusBlock = `
      <div class="kpis">
        ${kpi(ads.length, `Annunci target (+${fuori} fuori comune)`, 'tutti')}
        ${kpi(selBig.length, 'Selezionati BIG', 'big')}
        ${kpi(selSma.length, 'Selezionati SMA', 'sma')}
        ${kpi(selMic.length, 'Selezionati MIC', 'mic')}
        ${isGlobal() && D.vzone ? kpi(D.vzone.counts.fasciaA + D.vzone.counts.fasciaB, 'V3-ZONE Top (ROI ok / trattativa)', 'vzone') : ''}
        ${isGlobal() && D.vzone ? kpi(D.vzone.counts.daVerificare, 'V3 DA VERIFICARE', 'vzoneDV') : ''}
        ${kpi(reno.length, 'Candidati FLIP RENO', 'reno')}
        ${kpi(reno.filter((a) => a.flip.reno.semaforo !== 'rosso').length, 'RENO verdi/gialli', 'reno')}
        ${kpi(stale.filter((a) => a.flip.stale.score >= 60).length, 'STALE negoziabilità alta', 'stale')}
        ${lead.length ? kpi(lead.length, 'Lead privati (affitti in scope)', 'lead') : ''}
        ${oppAff.length ? kpi(oppAff.filter((a) => a.opportunitaAffitto?.livello !== 'basso').length, 'Affitti → acquisto (alto/medio)', 'affitto') : ''}
      </div>
      <div class="dash-grid" style="margin-bottom:18px">
        <div class="card"><h3>Migliori FLIP RENO (ROI netto)</h3>
          ${reno.slice(0, 6).map((a) => mini(a, `${num(a.flip.reno.roi, 1)}% · offerta max ${eur(a.flip.reno.maxOffer)}`, 'reno')).join('') || '<div class="motiv">Nessun candidato</div>'}
        </div>
        <div class="card"><h3>Più negoziabili (FLIP STALE)</h3>
          ${stale.slice(0, 6).map((a) => mini(a, `score ${num(a.flip.stale.score)} · target ${eur(a.flip.stale.prezzoTarget)}`, 'stale')).join('') || '<div class="motiv">Nessun dato</div>'}
        </div>
      </div>`;

    // La mappa non è più nella dashboard: vive solo nella vista "mappa".
    $('#dashboard').innerHTML = `
      ${focusBlock}
      ${mancBlock}
      ${globalBlock}`;
    $('#dashboard').querySelectorAll('[data-view]').forEach((el) => el.addEventListener('click', () => {
      state.view = el.dataset.view;
      state.sortKey = null;
      state.chatFilter = null; state.chatRank = null;
      state.expanded = el.dataset.id || null;
      // I KPI "Selezionati BIG/SMA/MIC" aprono la vista già filtrata sui selezionati.
      state.extra = el.dataset.extra || ((state.view === 'big' || state.view === 'sma' || state.view === 'mic') ? 'Selezionato' : '');
      render();
    }));
    $('#dashboard').querySelectorAll('[data-portal]').forEach((el) => el.addEventListener('click', () => {
      state.portal = el.dataset.portal;
      state.view = 'dashboard';
      state.sortKey = null; state.expanded = null;
      render();
    }));
  }

  // ------------------------------------------------------------- pagine informative
  function renderInfo() {
    const isColli = state.portal === 'colli';
    $('#view-title').textContent = isColli ? 'COLLI · Criteri e metodo'
      : state.portal === 'aste' ? 'Aste & NPL' : 'Portali differiti';
    $('#dashboard').classList.add('hidden');
    $('#table-wrap').classList.add('hidden');
    document.querySelector('.controls').classList.add('hidden');
        // Uscita dalla mappa: nascondi l'overlay e ripristina lo scroll.
        const mv = $('#mapview');
        if (mv) mv.classList.add('hidden');
        document.body.classList.remove('map-mode');
        destroySelMap();
    let sec = $('#info-section');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'info-section';
      document.querySelector('.main').appendChild(sec);
    }
    sec.classList.remove('hidden');
    if (state.portal === 'colli') {
      const c = D.colli || { ads: [], totale: 0, selezionati: 0, quasi: 0, esclusi: 0 };
      const rif = c.riferimentoClima;
      const climaRiga = rif
        ? `<div class="mini-row"><span class="t">🌡 Clima (HARD)</span><span class="v" style="font-weight:400;color:var(--muted);max-width:640px;white-space:normal;text-align:right">Riferimento ${esc(rif.nome)}: luglio media massime <b>${num(rif.mediaMax, 1)} °C</b> (${esc(rif.anni)}, ERA5-Land, quota ${num(rif.elev)} m). Un immobile è idoneo solo se a luglio sta ≥ <b>${num(rif.deltaMin)} °C</b> sotto Savena, cioè media massime ≤ <b>${num(rif.mediaMax - rif.deltaMin, 1)} °C</b>, calcolato sulle coordinate dell'immobile. Fail-open: senza coordinate o con API irraggiungibile il criterio è "non valutabile" (mai Selezionato, resta nei Quasi idonei).</span></div>`
        : `<div class="mini-row"><span class="t">🌡 Clima (HARD)</span><span class="v" style="font-weight:400;color:var(--muted);max-width:640px;white-space:normal;text-align:right">Riferimento Savena non ancora calcolato: esegui <code>node core/verify-colli.mjs</code>.</span></div>`;
      const hard = [
        ['Comune nel fronte', `${c.comuni || 28} comuni tra collina bolognese e modenese`],
        ['Prezzo', `≤ 30.000 € (tetto hard); target 25.000 €`],
        ['2 camere', 'almeno 2 camere da letto'],
        ['1 bagno', 'almeno 1 bagno'],
        ['Cucina', 'cucina/cucinotto/angolo cottura'],
        ['Ingresso indipendente', 'casa singola, libero su N lati, cielo-terra, no condominio'],
        ['Orto / terreno', 'orto, giardino, terreno, appezzamento'],
        ['Posto camper ≥ 6,7 m', 'spazio esterno manovrabile; se i metri sono citati, almeno 6,7 m'],
        ['Stato ≥ discreto', 'no ruderi / da demolire / collabente / inagibile'],
        ['Vendita piena residenziale', 'no affitto, asta, nuda proprietà, locato, quota, trattativa riservata'],
        ['Superficie ≥ 40 mq', 'solo se dichiarata (fail-open se assente)'],
        ['Clima luglio −5 °C vs Savena', 'vedi riga sopra'],
      ];
      const soft = [
        ['Ferrovia ≤ 10 km', 'stazione più vicina entro 10 km (bonus 30 pt)'],
        ['Trekking / scorci', 'testo cita trekking, sentieri, parco, vista panoramica (bonus 20 pt)'],
        ['Centri vitali', 'rank POI ≥ soglia o centro abitato ≤ 5 km (bonus 20 pt)'],
        ['Prezzo ≤ 25.000 €', 'sotto il target (bonus 15 pt)'],
      ];
      const righe = (arr) => arr.map(([k, v]) => `<div class="mini-row"><span class="t">${esc(k)}</span><span class="v" style="font-weight:400;color:var(--muted);max-width:640px;white-space:normal;text-align:right">${esc(v)}</span></div>`).join('');
      sec.innerHTML = `<div class="card" style="max-width:980px">
        <h3>⛰️ Fronte Colli BO/MO — sezione separata dal radar storico</h3>
        <p class="motiv" style="margin-bottom:12px">Ricerca dedicata per una casa sui colli/appennino bolognese e modenese. Non condivide filtri, comuni, dedup né ledger con il radar BIG/SMA di Bologna/Pianoro/San Lazzaro: i dati arrivano da <code>colli/output/</code> e vivono solo in <code>payload.colli</code>. Ultimo run: <b>${esc(c.source || 'nessuno')}</b> — ${num(c.totale)} annunci totali, <b>${num(c.selezionati)}</b> selezionati, <b>${num(c.quasi)}</b> quasi idonei, ${num(c.esclusi)} esclusi.</p>
        <h4>Criteri HARD (tutti per essere "Selezionato")</h4>
        ${righe(hard)}
        ${climaRiga}
        <h4 style="margin-top:14px">Bonus SOFT (punteggio, mai esclusione)</h4>
        ${righe(soft)}
        <p class="motiv" style="margin-top:12px">Esito "Quasi idoneo": passano tutti gli hard valutabili tranne al più 3 (i non valutabili non contano contro). La sottosezione è ordinata per numero di criteri soddisfatti. A 30k i "Selezionato" possono essere pochi o zero: è atteso.</p>
      </div>`;
    } else if (state.portal === 'aste') {
      // intesasanpaolo escluso: la ricognizione ha accertato che è vendita diretta
      // di patrimonio dismesso, non aste giudiziarie (resta nei Differiti).
      const aste = (D.deferred || []).filter((d) => ['prelios', 'agenziademanio', 'invimit', 'dovalue'].includes(d.id));
      sec.innerHTML = `<div class="card" style="max-width:900px">
        <h3>🔨 Aste giudiziarie &amp; NPL — sezione informativa</h3>
        <p class="motiv" style="margin-bottom:12px">Le aste e i crediti deteriorati (NPL) sono un filone distinto dal flip BIG/SMA: richiedono lettura delle perizie, cauzione, rilanci e tempi giudiziari. Non sono ancora scraping automatizzato: i portali seguenti sono censiti come fonti da esplorare in un round dedicato.</p>
        ${aste.map((d) => `<div class="mini-row"><span class="t">${esc(d.name)}</span><span class="v" style="font-weight:400;color:var(--muted);max-width:560px;white-space:normal;text-align:right">${esc(d.motivo)}</span></div>`).join('')}
        <p class="motiv" style="margin-top:12px">Criteri flip applicabili alle aste: sconto sul valore di perizia, assenza di occupanti, costi di liberazione, ROI netto dopo ristrutturazione. Da parametrizzare in un flip-config dedicato.</p>
      </div>`;
    } else {
      const rows = (D.deferred || []).map((d) => `<div class="mini-row"><span class="t">${esc(d.name)}</span><span class="v" style="font-weight:400;color:var(--muted);max-width:620px;white-space:normal;text-align:right">${esc(d.motivo)}</span></div>`).join('');
      sec.innerHTML = `<div class="card" style="max-width:960px">
        <h3>⏸ Portali differiti</h3>
        <p class="motiv" style="margin-bottom:12px">Portali censiti ma non ancora integrati nello scraping automatico. Motivazioni registrate in DECISIONI.md (correggibili). Alcuni sono alias di portali già coperti, altri richiedono login o sono bloccati da WAF.</p>
        ${rows}
      </div>`;
    }
  }

  // ------------------------------------------------------------- routing
  // Ogni vista ha un URL condivisibile/preferibile: #/<portale>/<vista>?params
  // (hash routing: niente regole server, funziona su Pages, in locale e file://).
  // Params: q, zona, stato, extra, sort=key:dir, open=<id dettaglio>,
  // cf=<filtro chat JSON>, cr=<ids classifica chat>. Push su cambio vista,
  // replace su filtri/ordinamenti (back/forward tra viste, non tra keystroke).
  let applyingHash = false;
  let lastMainKey = null;
  let lastHash = null;
  let hashTimer = null;
  let pendingSelects = null;

  function stateToHash() {
    const p = new URLSearchParams();
    const v = VIEWS[state.view];
    if (v && v.rows) {
      const q = $('#q').value.trim(); if (q) p.set('q', q);
      const fz = $('#f-zona').value; if (fz) p.set('zona', fz);
      const fs = $('#f-stato').value; if (fs) p.set('stato', fs);
      if (state.extra) p.set('extra', state.extra);
      if (state.sortKey) p.set('sort', `${state.sortKey}:${state.sortDir}`);
      if (state.expanded != null) p.set('open', String(state.expanded));
      if (state.chatFilter) p.set('cf', JSON.stringify(state.chatFilter));
      if (state.chatRank) p.set('cr', [...state.chatRank.keys()].join(','));
    }
    const qs = p.toString();
    return `#/${encodeURIComponent(state.portal)}/${encodeURIComponent(state.view)}${qs ? '?' + qs : ''}`;
  }

  // Viste ammesse per il fronte Colli: solo le sue (mai big/sma/lead/mappa),
  // così la sezione resta separata anche via URL condivisibile.
  const COLLI_VIEWS = new Set(['colliSel', 'colliQuasi', 'colliTutti', 'info']);
  function knownPortal(id) {
    return id === 'global' || id === 'aste' || id === 'differiti' || id === 'colli' || (D.portals || []).some((x) => x.id === id);
  }

  function applyHash(hash) {
    const m = /^#\/([^/?]+)\/([^/?]+)(?:\?(.*))?$/.exec(hash || '');
    if (!m) return false;
    let portal, view;
    try { portal = decodeURIComponent(m[1]); view = decodeURIComponent(m[2]); } catch { return false; }
    if (!knownPortal(portal)) return false;
    const infoOnly = portal === 'aste' || portal === 'differiti';
    const viewOk = infoOnly ? view === 'info'
      : portal === 'colli' ? COLLI_VIEWS.has(view)
        : (view in VIEWS);
    if (!viewOk) return false;
    const p = new URLSearchParams(m[3] || '');
    state.portal = portal;
    state.view = view;
    state.sortKey = null; state.sortDir = 1;
    state.expanded = null; state.chatFilter = null; state.chatRank = null;
    state.extra = p.get('extra') || '';
    // I select vengono ripopolati da render() (keep=true): il valore nell'URL
    // va impostato DOPO, o fillSelect lo scarterebbe come opzione inesistente.
    pendingSelects = { q: p.get('q') || '', zona: p.get('zona') || '', stato: p.get('stato') || '' };
    const sort = (p.get('sort') || '').split(':');
    if (sort[0]) { state.sortKey = sort[0]; state.sortDir = sort[1] === '-1' ? -1 : 1; }
    if (p.get('open')) state.expanded = p.get('open');
    try { const cf = JSON.parse(p.get('cf') || 'null'); if (cf && typeof cf === 'object') state.chatFilter = cf; } catch { /* filtro chat malformato: ignora */ }
    const cr = (p.get('cr') || '').split(',').filter(Boolean);
    if (cr.length) state.chatRank = new Map(cr.map((id, i) => [id, i]));
    applyingHash = true;
    try {
      render();
      if (pendingSelects) {
        $('#q').value = pendingSelects.q;
        if ([...$('#f-zona').options].some((o) => o.value === pendingSelects.zona)) $('#f-zona').value = pendingSelects.zona;
        if ([...$('#f-stato').options].some((o) => o.value === pendingSelects.stato)) $('#f-stato').value = pendingSelects.stato;
        pendingSelects = null;
        render(); // ri-render con i filtri dell'URL davvero applicati
      }
    } finally { applyingHash = false; pendingSelects = null; }
    lastHash = location.hash;
    lastMainKey = `${state.portal}/${state.view}`;
    return true;
  }

  function syncHash() {
    if (applyingHash) return;
    const hash = stateToHash();
    if (hash === location.hash) { lastMainKey = `${state.portal}/${state.view}`; lastHash = hash; return; }
    const mainKey = `${state.portal}/${state.view}`;
    const write = () => {
      try {
        if (lastMainKey !== null && mainKey !== lastMainKey) history.pushState(null, '', hash);
        else history.replaceState(null, '', hash);
      } catch { location.hash = hash; }
      lastMainKey = mainKey;
      lastHash = hash;
    };
    // Digitazione nella ricerca: debounce per non allagare la history.
    clearTimeout(hashTimer);
    if (lastMainKey === mainKey) hashTimer = setTimeout(write, 250);
    else write();
  }

  function onHashNav() {
    clearTimeout(hashTimer);
    if (location.hash === lastHash) return;
    if (!applyHash(location.hash)) {
      // Hash sconosciuto (preferito vecchio con portale/vista rimossi): dashboard.
      if (location.hash) {
        state.portal = 'global'; state.view = 'dashboard';
        state.sortKey = null; state.expanded = null;
        state.chatFilter = null; state.chatRank = null; state.extra = '';
        $('#q').value = ''; $('#f-zona').value = ''; $('#f-stato').value = '';
        applyingHash = true;
        try { render(); } finally { applyingHash = false; }
        lastHash = location.hash;
        lastMainKey = `${state.portal}/${state.view}`;
      } else {
        // Hash vuoto (back fino all'ingresso senza hash): ripristina la vista
        // corrente e riscrivi l'hash, così la history resta coerente.
        applyingHash = true;
        try { render(); } finally { applyingHash = false; }
        try { history.replaceState(null, '', stateToHash()); } catch { /* file:// */ }
        lastHash = location.hash;
        lastMainKey = `${state.portal}/${state.view}`;
      }
    }
  }
  window.addEventListener('popstate', onHashNav);
  window.addEventListener('hashchange', onHashNav);

  // ------------------------------------------------------------- render
  function render() {
    renderNav();
    syncHash();
    const infoSec = $('#info-section');
    if (state.view === 'info') { renderInfo(); return; }
    if (infoSec) infoSec.classList.add('hidden');
    const v = VIEWS[state.view];
    const isMap = state.view === 'mappa';
    const isDash = state.view === 'dashboard';
    $('#view-title').textContent = (state.portal === 'colli' ? '' : isGlobal() ? 'GLOBAL · ' : portalName(state.portal) + ' · ') + v.title;
    // Vista Mappa: overlay a tutto schermo, la pagina sotto non scorre.
    const mapview = $('#mapview');
    if (mapview) mapview.classList.toggle('hidden', !isMap);
    document.body.classList.toggle('map-mode', isMap);
    // Fuori dalla mappa l'istanza Leaflet viene distrutta (niente leak).
    if (!isMap) destroySelMap();
    if (isMap) {
      $('#dashboard').classList.add('hidden');
      $('#table-wrap').classList.add('hidden');
      document.querySelector('.controls').classList.add('hidden');
          // L'altezza della barra varia col viewport: l'overlay parte sotto quella reale.
          updateMapTop();
      renderMapView();
      return;
    }
        document.body.style.removeProperty('--map-top');
    $('#dashboard').classList.toggle('hidden', !isDash);
    $('#table-wrap').classList.toggle('hidden', isDash);
    document.querySelector('.controls').classList.toggle('hidden', isDash);
    if (isDash) { renderDashboard(); return; }

    const ads = v.rows();
    fillSelect($('#f-zona'), [...new Set(ads.map((a) => subzona(a.zona)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it')), true);
    fillSelect($('#f-stato'), [...new Set(ads.map((a) => a.stato || 'n/d'))].sort((a, b) => a.localeCompare(b, 'it')), true);
    const fe = $('#f-extra');
    if (v.extra) {
      fe.classList.remove('hidden');
      if (!v.extra.options.includes(state.extra)) state.extra = '';
      fe.innerHTML = `<option value="">${esc(v.extra.label)}: tutti</option>` +
        v.extra.options.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
      fe.value = state.extra;
    } else {
      fe.classList.add('hidden');
      fe.value = '';
      state.extra = '';
    }

    const rows = currentRows();
    const cols = v.cols();
    const sortKey = state.chatRank ? null : (state.sortKey || v.sortKey);
    const sortDir = state.sortKey ? state.sortDir : (v.sortDir || 1);
    const chatNote = state.chatFilter ? ' · 💬 filtro chat attivo (cambia vista per azzerarlo)' : '';
    $('#count').textContent = `${rows.length} annunci${rows.length !== ads.length ? ` (filtrati da ${ads.length})` : ''}${chatNote} — clic su una riga per il dettaglio, clic sulle intestazioni per ordinare`
      + (state.view === 'lead' ? ' · 💬 Affitti da privato in scope BIG/SMA: verificare CASO PER CASO chi pubblica (badge Privato), poi contattare MANUALMENTE dal portale per chiedere interesse alla vendita. Il canone non è un prezzo di vendita.' : '')
      + (state.view === 'affitto' ? ' · 🏚 Affitti datati o sotto mercato (privati E agenzie): score da keyword testo, canone vs mediana zona, permanenza/ribassi e foto AI. Contatto MANUALMENTE dal portale per chiedere se il proprietario vende. Il canone non è un prezzo di vendita.' : '');
    $('#tbl thead').innerHTML = '<tr>' + cols.map((c) =>
      `<th data-key="${c.key}">${esc(c.label)}${c.key === sortKey ? ` <span class="arrow">${sortDir > 0 ? '▲' : '▼'}</span>` : ''}</th>`).join('') + '</tr>';
    const tb = $('#tbl tbody');
    tb.innerHTML = '';
    for (const a of rows) {
      const tr = document.createElement('tr');
      tr.className = 'row';
      tr.innerHTML = cols.map((c) => `<td class="${c.numeric ? 'num' : ''}">${c.render(a)}</td>`).join('');
      tr.addEventListener('click', () => {
        state.expanded = state.expanded === a.id ? null : a.id;
        render();
      });
      tb.appendChild(tr);
      if (state.expanded === a.id) {
        const dtr = document.createElement('tr');
        dtr.className = 'detail';
        dtr.innerHTML = detailHtml(a);
        tb.appendChild(dtr);
      }
    }
    $('#tbl thead').querySelectorAll('th').forEach((th) => th.addEventListener('click', () => {
      const k = th.dataset.key;
      if (state.sortKey === k || (!state.sortKey && k === v.sortKey)) {
        state.sortDir = (state.sortKey ? state.sortDir : (v.sortDir || 1)) * -1;
      } else {
        state.sortDir = 1;
      }
      state.sortKey = k;
      render();
    }));
  }

  // ------------------------------------------------------------- export CSV
  function exportCsv() {
    const v = VIEWS[state.view];
    if (!v || !v.rows || !v.cols) return;
    const rows = currentRows();
    const cols = v.cols();
    const cell = (x) => {
      const s = String(x ?? '');
      return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [
      [...cols.map((c) => c.label), 'Portale', 'Link annuncio'].map(cell).join(';'),
      ...rows.map((a) => [...cols.map((c) => c.sortVal(a)), portalName(a.portale), a.url].map(cell).join(';')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `radar-${state.portal}-${state.view}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  $('#btn-csv').addEventListener('click', exportCsv);

  // Vista Mappa: ritorno alla dashboard (la mappa viene distrutta da render()).
  const mapBack = $('#mapview-back');
  if (mapBack) mapBack.addEventListener('click', () => {
    state.view = 'dashboard';
    state.expanded = null;
    render();
  });

  // Selettore tema (5 palette chiaro→scuro, persistite da theme.js).
  const temaSel = $('#f-tema');
  if (window.RADAR_THEMES && temaSel) {
    temaSel.innerHTML = window.RADAR_THEMES.list
      .map((t) => `<option value="${t.id}">${t.icon} ${t.label}</option>`).join('');
    temaSel.value = window.RADAR_THEMES.current();
    temaSel.addEventListener('change', () => window.RADAR_THEMES.apply(temaSel.value));
  }

  $('#q').addEventListener('input', () => render());
  for (const id of ['#f-zona', '#f-stato']) $(id).addEventListener('change', () => render());
  $('#f-extra').addEventListener('change', () => { state.extra = $('#f-extra').value; render(); });

  // ------------------------------------------------------------- drawer mobile
  function closeNav() {
    document.body.classList.remove('nav-open');
    const t = $('#nav-toggle');
    if (t) t.setAttribute('aria-expanded', 'false');
  }
  const navToggle = $('#nav-toggle');
  if (navToggle) navToggle.addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open');
    navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  const backdrop = $('#nav-backdrop');
  if (backdrop) backdrop.addEventListener('click', closeNav);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // Esc con richiesta in corso: prima ferma la richiesta, non chiude il pannello.
    if (chat.busy && chat.ctrl) { chat.ctrl.abort(); return; }
    closeNav(); closeChat();
  });

  // ------------------------------------------------------------- chat assistente
  // Progressive enhancement: funziona solo se il sito è servito da
  // chat-server.mjs (npm run chat). Via file:// o server assente il pannello
  // spiega come attivarla; il resto del sito non dipende dalla chat.
  // Predicate allineato a core/chat-actions.mjs (matchFilter): stessa semantica.
  function chatMatch(a, f) {
    if (f.comune && String(a.comune || '').toLowerCase() !== f.comune.toLowerCase()) return false;
    if (f.zona && !String(a.zona || '').toLowerCase().includes(f.zona.toLowerCase())) return false;
    if (f.prezzoMax != null && !(a.prezzo != null && a.prezzo <= f.prezzoMax)) return false;
    if (f.prezzoMin != null && !(a.prezzo != null && a.prezzo >= f.prezzoMin)) return false;
    if (f.mqMin != null && !(a.superficieMq != null && a.superficieMq >= f.mqMin)) return false;
    if (f.mqMax != null && !(a.superficieMq != null && a.superficieMq <= f.mqMax)) return false;
    if (f.camereMin != null) { const c = a.camere ?? a.camereAI; if (!(c != null && c >= f.camereMin)) return false; }
    if (f.stato && !String(a.stato || '').toLowerCase().includes(f.stato.toLowerCase())) return false;
    if (f.ascensore && !String(a.ascensore || '').toLowerCase().includes(f.ascensore.toLowerCase())) return false;
    if (f.distanzaMaxKm != null && !(a.distanzaKm != null && a.distanzaKm <= f.distanzaMaxKm)) return false;
    if (f.poiMin != null && !(a.poi?.rank != null && a.poi.rank >= f.poiMin)) return false;
    if (f.profilo === 'BIG' && a.esito !== 'Selezionato') return false;
    if (f.profilo === 'SMA' && !(a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato')) return false;
    if (f.profilo === 'RENO' && !a.flip?.reno?.candidato) return false;
    if (f.profilo === 'STALE' && !(a.flip?.stale && a.flip.stale.fascia !== 'Basso')) return false;
    if (f.testo) {
      const hay = `${a.titolo || ''} ${a.descrizione || ''} ${a.zona || ''} ${a.indirizzo || ''} ${a.agenzia || ''}`.toLowerCase();
      if (!f.testo.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  }

  const chat = { status: null, history: [], lastResult: null, busy: false, auth: sessionStorage.getItem('radar-chat-auth') || '' };
  // In produzione (Cloudflare) l'INTERO sito è dietro password (cookie firmato
  // impostato dalla pagina di login): se sei qui, il gate è già passato.
  // L'header X-Chat-Auth resta per compatibilità; in locale è innocuo.
  const chatHeaders = () => {
    const h = { 'Content-Type': 'application/json' };
    if (chat.auth) h['X-Chat-Auth'] = chat.auth;
    return h;
  };
  try {
    const saved = JSON.parse(sessionStorage.getItem('radar-chat') || 'null');
    if (saved && Array.isArray(saved.history)) { chat.history = saved.history.slice(-12); chat.lastResult = saved.lastResult || null; }
  } catch { /* sessione nuova */ }
  const saveChat = () => {
    try { sessionStorage.setItem('radar-chat', JSON.stringify({ history: chat.history.slice(-12), lastResult: chat.lastResult })); } catch { /* quota */ }
  };

  function chatMsg(cls, text) {
    const div = document.createElement('div');
    div.className = `chat-msg ${cls}`;
    div.textContent = text;
    $('#chat-log').appendChild(div);
    $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
    return div;
  }

  function chatCard(r) {
    const div = document.createElement('div');
    div.className = 'chat-card';
    const badges = [];
    if (r.roi != null) badges.push(badge(`ROI ${num(r.roi, 1)}%`, r.semaforo || 'info'));
    if (r.staleScore != null) badges.push(badge(`STALE ${r.staleScore}`, r.staleFascia || 'info'));
    if (r.nuovo) badges.push(badge('NUOVO', 'verde'));
    if (r.ribassatoOggi) badges.push(badge('RIBASSATO', 'giallo'));
    div.innerHTML = `<div class="t"><span>${esc(r.zona || r.comune)} — ${esc(shortId(r.id))}</span><span class="p">${eur(r.prezzo)}</span></div>
      <div class="d">${num(r.mq)} m² · ${r.camere != null ? num(r.camere) + ' camere · ' : ''}${esc(r.stato || 'stato n/d')}${r.pmq != null ? ' · ' + num(r.pmq) + ' €/m²' : ''}</div>
      ${badges.length ? `<div class="m">${badges.join(' ')}</div>` : ''}`;
    div.title = 'Apri il dettaglio nella tabella';
    div.addEventListener('click', () => openAdInTable(r.id));
    return div;
  }

  function openAdInTable(id) {
    const a = (D.global?.ads || []).find((x) => String(x.id) === String(id));
    if (!a) return;
    state.portal = 'global';
    state.view = 'tutti';
    state.chatFilter = null; state.chatRank = null;
    state.sortKey = null;
    state.expanded = String(id);
    $('#q').value = String(id);
    render();
    if (window.innerWidth <= 760) closeChat();
    const row = [...document.querySelectorAll('#tbl tbody tr.row')].find((tr) => tr.textContent.includes(shortId(id)));
    if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // Applica l'azione del server anche alla tabella (oltre che in chat).
  function applyChatAction(res) {
    if (res.action === 'filter' && res.filtro) {
      state.portal = 'global';
      state.view = 'tutti';
      state.sortKey = null;
      state.expanded = null;
      state.chatRank = null;
      state.chatFilter = res.filtro;
      $('#q').value = '';
      render();
    } else if (res.action === 'rank' && res.rows?.length) {
      state.portal = 'global';
      state.view = 'tutti';
      state.expanded = null;
      state.sortKey = null;
      state.chatFilter = res.filtro && Object.keys(res.filtro).length ? res.filtro : null;
      // Ordine della classifica per id; currentRows lo rispetta finché attivo.
      state.chatRank = new Map(res.rows.map((r, i) => [String(r.id), i]));
      $('#q').value = '';
      render();
    }
  }

  function renderChatResult(res) {
    const label = res.action === 'filter' ? 'Filtro' : res.action === 'rank' ? `Classifica (${res.criterio})` : res.action === 'compare' ? 'Confronto' : 'Annunci';
    if (res.action !== 'clarify' && res.action !== 'answer') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-action';
      btn.textContent = `⚡ ${label} applicato alla tabella — ${res.totale} risultat${res.totale === 1 ? 'o' : 'i'}`;
      btn.addEventListener('click', () => applyChatAction(res));
      $('#chat-log').appendChild(btn);
    }
    if (res.commento) chatMsg('bot', res.commento);
    if (res.rows?.length) {
      const wrap = document.createElement('div');
      wrap.className = 'chat-cards';
      for (const r of res.rows.slice(0, 10)) wrap.appendChild(chatCard(r));
      if (res.totale > 10) {
        const more = document.createElement('button');
        more.type = 'button'; more.className = 'chat-action';
        more.textContent = `… altri ${res.totale - 10}: apri la tabella`;
        more.addEventListener('click', () => applyChatAction(res));
        wrap.appendChild(more);
      }
      $('#chat-log').appendChild(wrap);
    }
    if (res.missing?.length) chatMsg('err', `ID non trovati tra i candidati: ${res.missing.join(', ')}`);
    $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
  }

  // Durante l'attesa il bottone invio diventa STOP (■): abort della richiesta.
  function setChatBusy(busy) {
    chat.busy = busy;
    const btn = $('#chat-send');
    btn.disabled = false;
    btn.textContent = busy ? '■' : '➤';
    btn.classList.toggle('stop', busy);
    btn.setAttribute('aria-label', busy ? 'Ferma la richiesta' : 'Invia');
    btn.title = busy ? 'Ferma la richiesta in corso' : '';
  }

  async function sendChat(text) {
    if (chat.busy || !text.trim()) return;
    if (!chat.status?.enabled) { chatMsg('err', 'Chat non attiva: avvia il server con «npm run chat» e apri http://localhost:8787.'); return; }
    setChatBusy(true);
    chat.ctrl = new AbortController();
    $('#chat-chips').innerHTML = '';
    chatMsg('user', text);
    chat.history.push({ role: 'user', content: text });
    const wait = chatMsg('bot wait', 'Sto cercando… (■ per fermare)');
    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: chatHeaders(),
        body: JSON.stringify({ messages: chat.history.slice(-12), lastResult: chat.lastResult }),
        signal: chat.ctrl.signal,
      });
      const res = await resp.json();
      wait.remove();
      if (resp.status === 401) {
        chat.history.pop();
        chat.auth = '';
        sessionStorage.removeItem('radar-chat-auth');
        chatMsg('err', 'Accesso scaduto: ricarica la pagina e reinserisci la password del sito.');
      } else if (!resp.ok) {
        chat.history.pop();
        chatMsg('err', res.error || `Errore ${resp.status}`);
      } else {
        renderChatResult(res);
        chat.history.push({ role: 'assistant', content: res.commento || '' });
        chat.lastResult = { action: res.action, filtro: res.filtro, criterio: res.criterio, totale: res.totale, rows: (res.rows || []).slice(0, 12) };
        if (res.action === 'filter' || (res.action === 'rank' && res.rows?.length)) applyChatAction(res);
        saveChat();
      }
    } catch (e) {
      wait.remove();
      if (e.name === 'AbortError') {
        // Stop dell'utente: la domanda resta in history ma senza risposta;
        // la rimuovo per non confondere il turno successivo del modello.
        chat.history.pop();
        chatMsg('bot wait', '⏹ Richiesta fermata.');
      } else {
        chatMsg('err', `Server chat non raggiungibile: ${e.message}. Avvia «npm run chat».`);
      }
    } finally {
      chat.ctrl = null;
      setChatBusy(false);
      $('#chat-input').focus();
    }
  }

  function openChat() {
    document.body.classList.add('chat-open');
    $('#btn-chat').classList.add('active');
    $('#btn-chat').setAttribute('aria-expanded', 'true');
    $('#chat-input').focus();
  }
  function closeChat() {
    document.body.classList.remove('chat-open');
    $('#btn-chat').classList.remove('active');
    $('#btn-chat').setAttribute('aria-expanded', 'false');
  }
  // Ridimensionamento col trascinamento del bordo sinistro (persistito).
  const CHAT_MIN_W = 300;
  const chatMaxW = () => Math.round(window.innerWidth * 0.94);
  const setChatWidth = (px, save) => {
    const w = Math.min(chatMaxW(), Math.max(CHAT_MIN_W, Math.round(px)));
    $('#chat-panel').style.setProperty('--chat-w', w + 'px');
    if (save) { try { localStorage.setItem('radar-chat-w', String(w)); } catch { /* quota */ } }
    return w;
  };
  try {
    const savedW = parseInt(localStorage.getItem('radar-chat-w'), 10);
    if (savedW) setChatWidth(savedW, false);
  } catch { /* storage assente */ }
  const resizer = $('#chat-resizer');
  let dragStartX = 0, dragStartW = 0;
  resizer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dragStartX = e.clientX;
    dragStartW = $('#chat-panel').getBoundingClientRect().width;
    document.body.classList.add('chat-resizing');
    resizer.setPointerCapture(e.pointerId);
  });
  resizer.addEventListener('pointermove', (e) => {
    if (!document.body.classList.contains('chat-resizing')) return;
    setChatWidth(dragStartW + (dragStartX - e.clientX), false);
  });
  const endDrag = (e) => {
    if (!document.body.classList.contains('chat-resizing')) return;
    document.body.classList.remove('chat-resizing');
    try { resizer.releasePointerCapture(e.pointerId); } catch { /* già rilasciato */ }
    setChatWidth($('#chat-panel').getBoundingClientRect().width, true);
  };
  resizer.addEventListener('pointerup', endDrag);
  resizer.addEventListener('pointercancel', endDrag);
  resizer.addEventListener('dblclick', () => setChatWidth(380, true));
  // Accessibilità: frecce quando il separatore ha il focus (passo 20px).
  resizer.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const w = $('#chat-panel').getBoundingClientRect().width;
    setChatWidth(w + (e.key === 'ArrowLeft' ? 20 : -20), true);
  });
  window.addEventListener('resize', () => {
    const w = $('#chat-panel').getBoundingClientRect().width;
    if (w > chatMaxW()) setChatWidth(chatMaxW(), false);
  });

  $('#btn-chat').addEventListener('click', () => document.body.classList.contains('chat-open') ? closeChat() : openChat());
  $('#chat-close').addEventListener('click', closeChat);
  $('#chat-backdrop').addEventListener('click', closeChat);
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (chat.busy) { if (chat.ctrl) chat.ctrl.abort(); return; }
    const v = $('#chat-input').value.trim();
    $('#chat-input').value = '';
    sendChat(v);
  });

  async function initChat() {
    const chips = ['I 5 migliori per ROI', 'Trilocali a San Lazzaro sotto 150k', 'I più negoziabili', 'Novità di oggi'];
    try {
      let resp = await fetch('/api/chat/status', { headers: chatHeaders() });
      // 401 = cookie di sito scaduto o assente: il gate ora copre tutto il sito,
      // quindi basta ricaricare la pagina per riavere la pagina di login.
      if (resp.status === 401) {
        chat.auth = '';
        sessionStorage.removeItem('radar-chat-auth');
        chat.status = { enabled: false, authErrata: true };
      } else if (resp.ok) chat.status = await resp.json();
      else chat.status = { enabled: false };
    } catch { chat.status = { enabled: false }; }
    if (chat.status.enabled) {
      $('#chat-model').textContent = `${chat.status.provider} · ${chat.status.model}`;
      if (!chat.history.length) {
        chatMsg('bot', 'Ciao! Cerca tra i candidati del radar in linguaggio naturale: filtri, classifiche, confronti e domande sugli annunci. I risultati si applicano anche alla tabella.');
      } else {
        for (const m of chat.history) chatMsg(m.role === 'user' ? 'user' : 'bot', m.content);
      }
      $('#chat-chips').innerHTML = chips.map((c) => `<button type="button">${esc(c)}</button>`).join('');
      $('#chat-chips').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => sendChat(b.textContent)));
    } else {
      $('#chat-model').textContent = 'non attiva';
      if (chat.status?.authErrata) {
        chatMsg('bot', 'Accesso al sito scaduto: ricarica la pagina e reinserisci la password.');
      } else {
        const online = location.hostname.endsWith('.pages.dev') || location.protocol === 'https:';
        const why = chat.status?.datiOk === false ? 'Dati del sito mancanti: esegui «node build-site.mjs».'
          : chat.status?.provider ? `LLM non configurato (${chat.status.provider}): ${online ? 'imposta il secret AI_API_KEY sul progetto Cloudflare.' : 'vedi ai-config.json / core/ai-config.mjs.'}`
          : online ? 'La chat online non è configurata su questo progetto.' : 'Il sito è aperto come file statico o il server chat non è attivo.';
        chatMsg('bot', online
          ? `Chat non disponibile.\n\n${why}\n\nIl resto del sito funziona normalmente anche senza chat.`
          : `La chat richiede il server locale.\n\n${why}\n\n1. Avvia: npm run chat\n2. Apri: http://localhost:8787\n\nIl resto del sito funziona normalmente anche senza chat.`);
      }
      $('#chat-input').disabled = true;
      $('#chat-send').disabled = true;
    }
  }
  initChat();

  // Avvio: l'URL decide la vista (preferito/link condiviso), altrimenti dashboard.
  if (!applyHash(location.hash)) {
    render();
    lastHash = location.hash;
    lastMainKey = `${state.portal}/${state.view}`;
  }
})();