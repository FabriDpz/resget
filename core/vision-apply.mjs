// Applicazione FAIL-CLOSED degli esiti vision agli annunci (modulo puro).
// registry: { 'portale:id': { rendering: {esito, confidence, evidenza}, stato: {...}, ... } }
// Ogni entry di task: esito = data JSON del modello, confidence/evidenza replicati
// (si preferisce la confidence dell'esito se presente), più data/model opzionali.
// Regole (dal brief): mai sovrascrivere un valore dichiarato dal portale; i campi
// nuovi (*Vision) sono additivi e nessun modulo esistente li legge ancora.

const vuota = (v) => v == null || v === '';

// Confidence dell'esito: numero dell'esito, altrimenti quello dell'entry.
function confDi(entry) {
  const c = entry?.esito?.confidence ?? entry?.confidence;
  return typeof c === 'number' && Number.isFinite(c) ? c : null;
}
const evidenzaDi = (entry) => entry?.esito?.evidenza ?? entry?.evidenza ?? '';

// Mappa i valori vision (enum breve) sui valori normalizzati dello schema (mapStato).
const STATO_SCHEMA = {
  'da ristrutturare': 'Da ristrutturare',
  'datato': 'Datato',
  'buono': 'Buono / Abitabile',
  'ristrutturato': 'Ottimo / Ristrutturato',
  'nuovo': 'Nuovo / In costruzione',
};
function stessoStato(a, b) {
  const norm = (s) => STATO_SCHEMA[String(s || '').toLowerCase()] || String(s || '');
  return norm(a) === norm(b);
}

// Vision true/false → valore schema; confronto semantico con quello del portale.
const siNo = (v) => (v === true ? 'Sì' : 'No');
function boolPortale(v) {
  const s = String(v || '').trim().toLowerCase();
  if (/^(s[iì]|si|true|1|presente|yes)/.test(s)) return true;
  if (/^(no|false|0|assente)/.test(s)) return false;
  return null; // valore non interpretabile: non è una discrepanza
}

// Mappa campo vision → campo schema (boxAuto e doppiVetri non hanno campo schema).
const DOTAZIONI_SCHEMA = {
  balcone: 'balcone',
  terrazzo: 'terrazzo',
  cantina: 'cantina',
  cucinaAbitabile: 'cucina',
};

// Applica il registro vision a UN annuncio (mutato in place). Ritorna
// { applicati: [task ids], gateRendering: bool }.
export function applyVisionRegistry(ad, registry, { minConfidence = 0.7 } = {}) {
  const applicati = [];
  if (!ad || !registry || typeof registry !== 'object') return { applicati, gateRendering: false };
  const entry = registry[`${ad.portale}:${ad.id}`];
  if (!entry || typeof entry !== 'object') return { applicati, gateRendering: false };

  const ok = (t) => {
    const e = entry[t];
    const c = confDi(e);
    return e?.esito && typeof e.esito === 'object' && c != null && c >= minConfidence ? c : null;
  };

  // CANCELLO rendering: foto inaffidabili → stato/camere/dotazioni non si applicano.
  let gateRendering = false;
  const rc = ok('rendering');
  if (rc != null && entry.rendering.esito.rendering === true) {
    gateRendering = true;
    ad.visionRendering = { rendering: true, confidence: rc, evidenza: evidenzaDi(entry.rendering) };
    ad.visionSospetto = true;
    applicati.push('rendering');
  }

  // stato: campo nuovo statoVision; ad.stato solo se vuoto e conf >= 0.8.
  if (!gateRendering) {
    const sc = ok('stato');
    const esito = entry.stato?.esito;
    if (sc != null && esito.stato != null) {
      const sv = { stato: esito.stato, confidence: sc, evidenza: evidenzaDi(entry.stato) };
      if (vuota(ad.stato) && sc >= 0.8) {
        ad.stato = STATO_SCHEMA[esito.stato] || esito.stato;
        ad.fonteStato = `vision foto (conf ${sc})`;
      } else if (!vuota(ad.stato) && sc >= 0.8 && !stessoStato(ad.stato, esito.stato)) {
        sv.discrepanza = true; // segnale per il sito: il portale NON si sovrascrive
      }
      ad.statoVision = sv;
      applicati.push('stato');
    }
  }

  // camere: camerePlanimetria SOLO da planimetria, conf >= 0.8, tutti i campi null.
  if (!gateRendering) {
    const cc = ok('camere');
    const esito = entry.camere?.esito;
    if (cc != null && esito.camere != null) {
      ad.camereVision = { camere: esito.camere, fonte: esito.fonte ?? null, confidence: cc, evidenza: evidenzaDi(entry.camere) };
      if (ad.camere == null && ad.camerePlanimetria == null && ad.camereAI == null
        && cc >= 0.8 && esito.fonte === 'planimetria') {
        ad.camerePlanimetria = esito.camere;
        ad.notaPlanimetria = `Vision AI (${esito.fonte}, conf ${cc}): ${evidenzaDi(entry.camere)}`;
      }
      // DISCORDANZA planimetria vs portale (idealista 37536422, segnalato
      // 11/12: portale "2 camere", la planimetria ne documenta 1 — la seconda
      // è un divano letto in zona giorno, conf 0.95 già in cache dall'08/12).
      // Il dato del portale NON si sovrascrive (D2); la discordanza tra due
      // fonti documentate è un "no" finché la fonte non è chiarita: campo
      // dedicato letto da applyFilters (DA VERIFICARE), camerePlanimetria
      // resta riservato al riempimento dei buchi.
      if (ad.camere != null && ad.camerePlanimetria == null
        && cc >= 0.8 && esito.fonte === 'planimetria' && esito.camere !== ad.camere) {
        ad.camerePlanimetriaVision = { camere: esito.camere, confidence: cc, evidenza: evidenzaDi(entry.camere) };
      }
      applicati.push('camere');
    }
  }

  // dotazioni: riempie solo campi vuoti; discrepanze tracciate, mai sovrascritte.
  if (!gateRendering) {
    const dc = ok('dotazioni');
    const esito = entry.dotazioni?.esito;
    if (dc != null) {
      const campi = [];
      const valori = {};
      const discrepanze = [];
      for (const k of Object.keys(DOTAZIONI_SCHEMA).concat(['boxAuto', 'doppiVetri'])) {
        const v = esito[k];
        if (v !== true && v !== false) continue;
        valori[k] = v;
        const schema = DOTAZIONI_SCHEMA[k];
        if (!schema) continue; // boxAuto/doppiVetri: restano solo in dotazioniVision
        if (vuota(ad[schema])) {
          ad[schema] = siNo(v);
          campi.push(schema);
        } else if (dc >= 0.8) {
          const bp = boolPortale(ad[schema]);
          if (bp != null && bp !== v) discrepanze.push({ campo: schema, portale: ad[schema], vision: v });
        }
      }
      ad.dotazioniVision = { campi, valori, confidence: dc, evidenza: evidenzaDi(entry.dotazioni) };
      if (discrepanze.length) ad.dotazioniVision.discrepanze = discrepanze;
      applicati.push('dotazioni');
    }
  }

  // qualita: si applica ANCHE con cancello rendering attivo.
  const qc = ok('qualita');
  if (qc != null) {
    ad.visionQualita = { ...entry.qualita.esito, confidence: qc };
    applicati.push('qualita');
  }

  // pdf-brochure: evidenza additiva; prezzoVision solo se prezzo null e conf >= 0.8.
  const pc = ok('pdf-brochure');
  if (pc != null) {
    const esito = entry['pdf-brochure'].esito;
    const pdf = {};
    for (const [k, v] of Object.entries(esito)) if (v != null) pdf[k] = v;
    ad.visionPdf = pdf;
    if (ad.prezzo == null && esito.prezzo != null && pc >= 0.8) ad.prezzoVision = esito.prezzo;
    applicati.push('pdf-brochure');
  }

  return { applicati, gateRendering };
}