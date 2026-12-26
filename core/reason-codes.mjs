// ---------------------------------------------------------------------------
// reasonFor — mappa una motivazione di esclusione (stringa storica, formato
// invariato per i consumatori) all'ID stabile del catalogo core/criteri.mjs.
// Modulo PURO. L'ordine conta: le forme più specifiche precedono le generiche.
// Usato dal valutatore (reasonCodes), dal replay/confronto e dai test: la
// motivazione leggibile resta la stessa, l'ID rende la ragione tracciabile.
// ---------------------------------------------------------------------------

const REASON_RULES = [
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

export function reasonFor(motivo) {
  const s = String(motivo || '');
  // Note informative della regola bilocali (non escludono: il BIG è idoneo).
  if (/^Bilocale con 2 camere da letto reali|^Bilocale convertibile in trilocale/.test(s)) return null;
  for (const [re, id] of REASON_RULES) if (re.test(s)) return id;
  return null;
}

// Codici stabili per una motivazione composita ("reason; reason; …").
// Le ragioni non mappate restano tracciabili come 'non-mappata:<testo>'.
export function reasonCodes(motivazione) {
  const out = [];
  for (const part of String(motivazione || '').split('; ')) {
    if (!part || part === 'Tutti i criteri soddisfatti') continue;
    const id = reasonFor(part);
    if (!id && /^Bilocale con 2 camere da letto reali|^Bilocale convertibile in trilocale/.test(part)) continue; // nota informativa, non esclusione
    out.push(id || `non-mappata:${part.slice(0, 60)}`);
  }
  return [...new Set(out)];
}