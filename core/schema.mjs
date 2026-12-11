// Schema comune di annuncio per tutti i portali + normalizzazione.
// Ogni adattatore produce oggetti con questi campi (null/'' se non disponibili).
// I moduli core (filters/flip/poi/dedup) lavorano solo su questo schema.

export function emptyAd(portal) {
  return {
    id: '',                 // id univoco NEL portale (stringa)
    portale: portal,        // slug del portale (es. 'idealista')
    url: '',
    area: '',               // area di ricerca da cui proviene
    titolo: '',
    comune: '',
    provincia: '',
    zona: '',
    indirizzo: '',
    lat: null,
    lon: null,
    prezzo: null,
    prezzoMq: '',
    tipologia: '',
    locali: null,
    camere: null,
    bagni: null,
    superficieMq: null,
    piano: '',
    pianoSolo: '',
    pianiEdificio: '',
    ascensore: '',
    cucina: '',
    arredato: '',
    balcone: '',
    terrazzo: '',
    cantina: '',
    stato: '',
    ape: '',
    riscaldamento: '',
    speseCondominio: '',
    altreCaratteristiche: '',
    dettaglioSuperficie: '',
    agenzia: '',
    telefono: '',            // numero pubblicato nell'annuncio (privato o agenzia), '' se non pubblicato
    privato: false,          // true se venditore privato (no agenzia)
    aggiornatoIl: '',        // YYYY-MM-DD
    pubblicatoIl: '',       // YYYY-MM-DD
    descrizione: '',
    foto: '',
    fotoLista: [],           // max 3 URL foto (vision affitto); [] = usa solo foto
    planimetrie: [],         // [{url, caption}]
    planimetriaUrl: '',
    camerePlanimetria: null, // verifica visiva a valle
    notaPlanimetria: '',
    scrapedAt: new Date().toISOString(),
  };
}

// Normalizza un annuncio parziale di un adattatore nello schema comune.
export function normalizeAd(portal, partial) {
  const ad = { ...emptyAd(portal), ...partial };
  ad.id = String(ad.id ?? '');
  ad.zona = sanitizeZona(ad.zona);
  ad.planimetriaUrl = ad.planimetriaUrl || ad.planimetrie?.[0]?.url || '';
  // fotoLista: max 5 URL distinti, solo http(s); fallback sulla copertina.
  // 5 (non 3): la vision notturna sceglie fino a 4 foto interne + planimetrie.
  ad.fotoLista = [...new Set((Array.isArray(ad.fotoLista) ? ad.fotoLista : [])
    .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u)))].slice(0, 5);
  if (!ad.fotoLista.length && ad.foto) ad.fotoLista = [ad.foto];
  if (ad.prezzoMq === '' && ad.prezzo != null && ad.superficieMq) {
    ad.prezzoMq = `${Math.round(ad.prezzo / ad.superficieMq)} €/m²`;
  }
  return ad;
}

// Estrae un quartiere dalla descrizione ("in zona Mazzini", "quartiere Navile").
// Passa da sanitizeZona: scarta vani interni e descrittori. Ritorna '' se nulla.
export function zonaFromDescrizione(desc) {
  const d = String(desc || '');
  const m = d.match(/(?:in\s+)?zona\s+(?:di\s+)?([A-Za-zàèéìòù' ]{3,40}?)(?:\s*[,.;]|\s+(?:più|precisamente|comoda|ben|in|a|di|nei|presso|adiac|esattamente)\b)/i)
    || d.match(/quartiere\s+([A-Za-zàèéìòù' ]{3,40}?)(?:\s*[,.;]|\s+(?:in|a|di|di)\b)/i);
  return m ? sanitizeZona(m[1]) : '';
}

// Pulisce il campo zona: scarta vani interni ("zona giorno/notte"), descrittori
// generici ("residenziale", "comoda") e catture di testo lungo (breadcrumb o
// body della pagina scambiati per quartiere). Mantiene le sottozone " / ".
export function sanitizeZona(raw) {
  let z = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!z) return '';
  // Rimuove un eventuale prefisso "zona "/"quartiere " ridondante.
  z = z.replace(/^(?:zona|quartiere)\s+/i, '').trim();
  // Cattura di testo lungo (regex che ha inglobato descrizione/footer): non è una zona.
  if (z.length > 60) return '';
  // Scarta se contiene parole tipiche di descrizione/footer invece di un quartiere.
  if (/\b(wikicasa|immobiliare|tempocasa|tecnocasa|provincia|emilia|romagna|prezzo|appartamento|vendita|locali|bagno|mq|m2|foto|planimetria|mutuo|agenzia|©)\b/i.test(z)) return '';
  // Frase descrittiva catturata dopo "zona": trovacasa bo-tc-75892 aveva
  // zona="quali attività commerciali" (da "servizi della zona quali attività…").
  if (/\b(quali|attivita|attività|commerciali|servizi|parchi|fermate|scuole|negozi|trasporti)\b/i.test(z)) return '';
  const clean = (part) => {
    const p = part.trim();
    if (!p) return '';
    const low = p.toLowerCase();
    // Vani interni dell'appartamento, non quartieri.
    if (/^(giorno|notte|living|cottura|pranzo|relax|ingresso|studio|hobby|ripostiglio|disimpegno|corridoio|soggiorno|salotto|sala|cucina|camera|camere|bagno|lavanderia|tinello|mansarda|taverna|cantina|garage|box|posto auto)\b/.test(low)) return '';
    // Parole descrittive ovunque nella stringa: non è un nome di quartiere.
    if (/\b(residenziale|tranquilla|tranquillo|comoda|comodo|servita|servito|strategica|strategico|centrale|periferica|periferico|signorile|elegante|prestigiosa|prestigioso|ambita|ambito|ambitissima|ambitissimo|richiesta|richiesto|silenziosa|silenzioso|verde|servitissima|esclusiva|esclusivo|panoramica|panoramico|collinare|pedemontana|pedecollinare|circostante|pregio|indiscutibile|ricca|ricco|lussuosa|lussuoso|moderna|moderno|antica|antico|storica|storico|nuova|nuovo|recente|piena|pieno|immediata|immediato|adiacenze|adiacente|vicinanze|vicino|limitrofa|limitrofo|esclusivamente|prettamente|interamente|totalmente|parzialmente)\b/.test(low)) return '';
    // Avverbio in -mente o frase introdotta da preposizione: descrittiva, non zona.
    if (/mente$/.test(low)) return '';
    if (/^(di|del|della|dei|degli|delle|a|al|alla|in|nel|nella|da|per|con|su|tra|fra)\b/.test(low)) return '';
    // Too short or purely numeric: not a neighborhood.
    if (p.length < 3 || /^\d+$/.test(p)) return '';
    return p;
  };
  // Gestione sottozone "A / B": pulisci ogni parte e ricomponi.
  if (z.includes('/')) {
    const parts = z.split('/').map(clean).filter(Boolean);
    return parts.join(' / ');
  }
  return clean(z);
}

// Stato immobile: mappa dizionari dei portali verso i valori usati dai filtri
// ("Da ristrutturare", "Buono / Abitabile", "Ottimo / Ristrutturato", "Nuovo").
export function mapStato(raw) {
  const s = String(raw || '').toLowerCase();
  if (!s) return '';
  if (/demolire|pessimo|cattivo/.test(s)) return 'Da demolire';
  if (/ristrutturare|renovat|restaur|da sistemare|fixer/.test(s)) return 'Da ristrutturare';
  if (/nuovo|new|costruzione|in costruzione/.test(s)) return 'Nuovo / In costruzione';
  if (/ottimo|ristrutturat|pari al nuovo|excelente|perfetto/.test(s)) return 'Ottimo / Ristrutturato';
  if (/buono|abitabile|good|buon stato|discreto/.test(s)) return 'Buono / Abitabile';
  return String(raw);
}

// Camere da letto DOCUMENTATE nella descrizione (conteggio delle occorrenze).
// Fix 10/12 (trovit 1840005789726289873: "Tinello con cucinotto, Camera da letto
// matrimoniale, Bagno" contato 2 perché "aria condizionata nuova nella camera
// da letto" in un'altra frase raddoppiava il conteggio):
//   - un ELENCO di vani ("camera matrimoniale, camera singola, bagno") conta
//     tutte le occorrenze della frase;
//   - fuori dagli elenchi, le occorrenze della stessa frase sono quasi sempre
//     la STESSA camera ripresa ("camera matrimoniale con aria nella camera da
//     letto"): si conta 1 per frase, non la somma;
//   - il massimo tra le frasi vince (l'elenco è la fonte più informativa).
// "camera matrimoniale" (senza "da letto") è una camera a tutti gli effetti.
const CAMERA_OCCORRENZA_RE = /\bcamera\s+(?:da\s+letto\s+)?(?:singola|doppia|matrimoniale|padronale|ospiti)\b|\bcamera\s+da\s+letto\b/gi;
// "due camere", "tre camere da letto", "camera doppia e camera singola":
// numero dichiarato per parola, contabile come le occorrenze.
const CAMERA_PAROLA_RE = /\b(una|due|tre|quattro|cinque|sei)\s+camere\b(?:\s+da\s+letto)?/gi;
const NUM_PAROLA = { una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6 };
export function camereDocumentateNelTesto(desc) {
  const t = String(desc || '');
  let max = 0;
  // Frasi: . ! ? ; e newline (la virgola separa i vani nell'elenco: ogni
  // "camera" dell'elenco è distinta, quindi la frase va tenuta intera).
  for (const frase of t.split(/[.!?;\n]+/)) {
    const occ = frase.match(CAMERA_OCCORRENZA_RE) || [];
    let nParola = 0;
    for (const m of frase.matchAll(CAMERA_PAROLA_RE)) nParola += NUM_PAROLA[m[1].toLowerCase()] || 0;
    if (!occ.length && !nParola) continue;
    // Elenco di vani: "composto da: tinello, camera matrimoniale, bagno" —
    // ≥2 virgole E almeno un altro vano oltre alle camere.
    const virgole = (frase.match(/,/g) || []).length;
    const altriVani = /\b(?:tinello|cucinott[oa]|cucina|soggiorno|salotto|sala|bagno|ingresso|ripostiglio|disimpegno|lavanderia)\b/i.test(frase);
    const elenco = virgole >= 2 && altriVani;
    const n = elenco ? occ.length + nParola : Math.max(occ.length ? 1 : 0, nParola);
    if (n > max) max = n;
  }
  return max > 0 ? max : null;
}

// Deduce il numero di camere da letto dal testo (descrizione/titolo).
// Fallback conservativo: locali - 1 (1 soggiorno) se non esplicito.
export function bedroomsFromText(desc, locali) {
  const t = String(desc || '');
  let m = t.match(/(\d+)\s*(?:camere?\s+da\s+letto|camere\b)/i);
  if (m) return parseInt(m[1], 10);
  const words = { una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, singola: 1, doppia: 2, matrimoniale: 1 };
  // \b finale: senza, "due camere" non matchava perché "camera" è seguito da "e"
  // (carattere di parola) e il confine non sussiste → il fallback locali-1 gonfiava
  // il numero di camere su tutti i portali che non espongono il campo.
  m = t.match(/\b(una|due|tre|quattro|cinque|sei|singola|doppia|matrimoniale)\s+camere?\b/i);
  if (m) return words[m[1].toLowerCase()] || null;
  const cnt = camereDocumentateNelTesto(t);
  // Tipologia dichiarata: "bilocale" = 1 camera + soggiorno, "trilocale" = 2.
  const tipo = t.match(/\b(monolocale|bilocale|trilocale|quadrilocale|cinquelocale)\b/i);
  const daTipo = tipo ? { monolocale: 0, bilocale: 1, trilocale: 2, quadrilocale: 3, cinquelocale: 4 }[tipo[1].toLowerCase()] : null;
  // Elenco vani e tipologia sono due fonti documentate: se discordano (elenco
  // gonfiato da riprese della stessa camera, o "bilocale" con vera seconda
  // camera) non si inventa un vincitore — il chiamante decide (filters: DA
  // VERIFICARE). Qui, per compatibilità, vince il conteggio dell'elenco.
  if (cnt != null) return cnt;
  if (daTipo != null) return daTipo;
  if (locali && locali >= 2) return locali - 1;
  return null;
}

// Contrasto tra le due fonti documentate nel testo: elenco dei vani vs
// tipologia dichiarata ("bilocale" con elenco che conta 2 camere). Ritorna
// { elenco, tipo } solo se ENTRAMBE presenti e discordanti, altrimenti null.
export function camereTestoDiscordanti(desc) {
  const t = String(desc || '');
  const elenco = camereDocumentateNelTesto(t);
  const tipo = t.match(/\b(monolocale|bilocale|trilocale|quadrilocale|cinquelocale)\b/i);
  if (elenco == null || !tipo) return null;
  const daTipo = { monolocale: 0, bilocale: 1, trilocale: 2, quadrilocale: 3, cinquelocale: 4 }[tipo[1].toLowerCase()];
  return elenco !== daTipo ? { elenco, tipo: daTipo, parola: tipo[1] } : null;
}

// Open space con camera NON separata (trovit 7490001796551774422, segnalato
// 11/12: "ampio open space … ingresso su ampia sala con angolo cottura, camera
// divisa da un mobile arredo" contato 2 camere dal portale). La "camera" è una
// zona dell'ambiente unico: 0 camere separate reali, segmento MIC non SMA/BIG.
// Richiede il contesto open space/ambiente unico E la divisione non muraria:
// una camera separata da un muro in un trilocale vero non matcha.
export function cameraNonSeparataDaTesto(desc) {
  const t = String(desc || '');
  const openSpace = /\bopen\s?space\b|\bopenspace\b|\bambiente\s+unico\b|\bunico\s+ambiente\b/i.test(t);
  if (!openSpace) return '';
  const m = t.match(/\bcamera\s+(?:da\s+letto\s+)?(?:divisa|separata|delimitata|ricavata|definita)[^.!?]{0,60}?(?:mobile|arredo|libreria|parete\s+attrezzata|divano|tenda|quinta|cartongesso\s+mobile|movibile)\b/i)
    || t.match(/\b(?:zona\s+notte|angolo\s+(?:notte|letto))\s+(?:divis[ao]|separat[ao]|delimitat[ao])[^.!?]{0,60}?(?:mobile|arredo|libreria|divano|tenda)\b/i);
  if (m) return `Open space: camera non separata ("${m[0].trim().slice(0, 100)}") — nessuna camera da letto reale`;
  return '';
}