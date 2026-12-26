/* Codici stabili dei motivi di esclusione — gemello browser
 * (window.RADAR_REASON_CODES) di core/reason-codes.mjs. Il sito è vanilla
 * senza bundler: le regole vanno replicate in ENTRAMBI i file
 * (test-reason-codes.mjs verifica la parità, regola per regola). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (root) root.RADAR_REASON_CODES = factory();
}(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // L'ordine conta: le forme più specifiche precedono le generiche.
  var REASON_RULES = [
    [/^Comune non ammesso/, 'comune-whitelist'],
    [/^Provincia [A-Z]{2} dichiarata nel titolo/, 'provincia-fuori'],
    [/^Comune reale .*descrizione contraddice/, 'comune-contraddetto'],
    [/^Fuori provincia BO/, 'provincia-fuori'],
    [/^Comune reale .*apertura di annuncio/, 'comune-fuori-testo'],
    [/^Comune reale .*titolo contraddice/, 'comune-fuori-testo'],
    [/^Immobile all'estero/, 'estero'],
    [/^Zona esclusa/, 'zona-esclusa'],
    [/^Località esclusa/, 'localita-fuori-mano'],
    [/^Troppo distante dal centro abitato/, 'distanza-o-area'],
    [/^Coordinate non disponibili/, 'distanza-o-area'],
    [/^Seminterrato/, 'seminterrato'],
    [/^Piano \d+°/, 'piano-alto-no-ascensore'],
    [/^Residenza non consentita/, 'no-residenza'],
    [/^Da demolire e ricostruire/, 'demolizione'],
    [/^Tipologia non residenziale|^Cessione di attività|^Locale commerciale|^Uso non residenziale|^Uso dichiarato non residenziale/, 'non-residenziale'],
    [/^Residenziale solo ipotetico|^Spazio grezzo|^Bilocale solo ipotetico/, 'ipotetico-residenziale'],
    [/^Nuda proprietà/, 'nuda-proprieta'],
    [/^Immobile locato/, 'locato'],
    [/^Quota|^Diritto|^Usufrutto/, 'quota-parziale'],
    [/^Abitabilità|^Uso dichiarato non abitativo/, 'abitabilita-negata'],
    [/^Annuncio di affitto/, 'affitto'],
    [/^Asta giudiziaria/, 'asta'],
    [/^Trattativa riservata|^Prezzo non dichiarato|^Prezzo non verificabile/, 'prezzo-nota'],
    [/^Prezzo > /, 'tetto-prezzo'],
    [/^Descrizione assente o troncata/, 'scheda-valutabile'],
    [/^Stato: /, 'demolizione'],
    [/^Stato ".*": nessun margine|^Ristrutturazione già eseguita/, 'stato-flip-inutile'],
    [/^Rank POI insufficiente/, 'poi-rank'],
    [/^Camere discordanti/, 'camere-precedenza'],
    [/^Open space: camera non separata/, 'camera-non-separata'],
    [/^Camere non documentate/, 'camere-precedenza'],
    [/^Monolocale: nessuna camera separata/, 'camere-min-max'],
    [/^MIC: \d+ camere separate/, 'camere-min-max'],
    [/^Superficie \d+([.,]\d+)? m² </, 'min-superficie'],
    [/^Monolocale: minimo \d+ locali/, 'min-locali'],
    [/^Bilocale non convertibile/, 'bilocale-convertibile'],
    [/^Mancano \d+ criteri hard/, 'abitazione-hard'],
    [/^Tutti i criteri verificabili soddisfatti/, 'abitazione-hard'],
    [/^Planimetria: .*camera\/e da letto reali|^Camere da letto reali: 0|^Camere da letto: .*\(verificate dall'AI|^Camere da letto: /, 'camere-min-max'],
    [/camere da letto reali \(.*esattamente|^(Planimetria: )?\d+ camere da letto reali \(|^Camere da letto: \d+ \(/, 'camere-min-max'],
  ];

  // Nota informativa della regola bilocali: non è un'esclusione.
  var NOTA_BILOCALI = /^Bilocale con 2 camere da letto reali|^Bilocale convertibile in trilocale/;

  function reasonFor(motivo) {
    var s = String(motivo || '');
    if (NOTA_BILOCALI.test(s)) return null;
    for (var i = 0; i < REASON_RULES.length; i++) {
      if (REASON_RULES[i][0].test(s)) return REASON_RULES[i][1];
    }
    return null;
  }

  // Codici stabili per una motivazione composita ("reason; reason; …").
  function reasonCodes(motivazione) {
    var out = [];
    var parti = String(motivazione || '').split('; ');
    for (var i = 0; i < parti.length; i++) {
      var part = parti[i];
      if (!part || part === 'Tutti i criteri soddisfatti') continue;
      var id = reasonFor(part);
      if (!id && NOTA_BILOCALI.test(part)) continue;
      var code = id || ('non-mappata:' + part.slice(0, 60));
      if (out.indexOf(code) < 0) out.push(code);
    }
    return out;
  }

  return {
    REASON_RULES: REASON_RULES,
    reasonFor: reasonFor,
    reasonCodes: reasonCodes,
  };
}));
