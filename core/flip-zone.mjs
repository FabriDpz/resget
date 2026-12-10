// ---------------------------------------------------------------------------
// V3-ZONE — modello economico del JSON Radar_Flip_Zone_2026-12 dentro RENO.
// Modulo PURO (nessuna I/O): tetti d'offerta completi/parziali sui mq REALI,
// utile/ROI ante imposte al prezzo richiesto, sconto necessario, comparabili
// omogenei (microzona+segmento+mq±20%+piano), stress test, DA VERIFICARE.
// Decisioni utente 10/12/2026: affianca la vecchia stima netta (analyzeReno),
// non la sostituisce. Parametri e zone: core/flip-zone-config.mjs.
// I "no" duri (asta, affitto, seminterrato, nuda proprietà, demolizione…) sono
// quelli di analyzeReno: qui si ricevono già filtrati tramite `hard`.
// ---------------------------------------------------------------------------

import { VZONE_PARAMS as P, VZONE_TAGLI, resolveZona } from './flip-zone-config.mjs';

// "2.129 €/m²" / 2129 -> numero o null (locale: flip.mjs importa questo modulo,
// un import circolare sarebbe fragile).
function parsePrezzoMq(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const m = String(v || '').replace(/[^\d]/g, '');
  return m ? parseInt(m, 10) : null;
}
const isAsta = (ad) => /\basta\b|\baste\b|vendita\s+giudiziaria/i.test(`${ad.titolo} ${ad.descrizione}`);
const isAffitto = (ad) => /\baffitto\b|\blocazione\b|\/mese\b/i.test(`${ad.titolo} ${ad.tipologia}`);

const round1 = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------------------
// Segmento (MIC/SMA/BIG) dalle camere ESISTENTI — prompt 10/12/2026:
// priorità al dato documentato (planimetria/portale); se discordano → verifica
// prima della classifica; camereAI da solo → segmento PROVVISORIO; se l'AI
// contraddice un documentato → segnalazione, vince il documentato.
// Un valore mancante NON equivale a zero. Oltre 2 camere → nessun segmento.
// Ritorna { segmento, provvisorio, fonte, camere, daVerificare, motivo }.
// ---------------------------------------------------------------------------
export function segmentaAd(ad) {
  const plan = ad.camerePlanimetria;
  const port = ad.camere;
  const ai = ad.camereAI;
  const r = { segmento: null, provvisorio: false, fonte: '', camere: null, daVerificare: false, motivo: '' };

  if (plan != null && port != null && plan !== port) {
    return { ...r, daVerificare: true, motivo: `Camere discordanti: planimetria ${plan} vs portale ${port} — verificare la fonte` };
  }
  let n = null;
  if (plan != null) { n = plan; r.fonte = 'planimetria'; }
  else if (port != null) { n = port; r.fonte = 'portale'; }
  else if (ai != null) { n = ai; r.fonte = `AI (conf ${ad.camereAIConfidenza ?? '?'})`; r.provvisorio = true; }
  else if (ad.locali === 1 && /monolocale|monolocale|open\s*space|ambiente unico/i.test(`${ad.tipologia} ${ad.titolo}`)) {
    // Monolocale dichiarato: 1 locale + tipologia = documentazione di ambiente unico.
    n = 0; r.fonte = 'tipologia portale (monolocale)';
  } else if (ad.locali === 1) {
    n = 0; r.fonte = 'locali portale (1 locale)'; r.provvisorio = true;
  }
  if (n == null) {
    return { ...r, daVerificare: true, motivo: 'Camere non documentate: conteggio ignoto (mancante ≠ zero)' };
  }
  r.camere = n;
  // Discrepanza AI vs documentato: solo segnalazione, il documentato vince.
  if (ai != null && (plan != null || port != null) && ai !== n) {
    r.discrepanzaAI = `AI: ${ai} vs documentato: ${n}`;
  }
  if (n > 2) return { ...r, motivo: `${n} camere: oltre i tre segmenti MIC/SMA/BIG` };
  r.segmento = n === 0 ? 'MIC' : n === 1 ? 'SMA' : 'BIG';
  // "Seconda camera" solo proposta/rendering: segnalazione dal testo.
  const testo = `${ad.titolo} ${ad.descrizione}`;
  if (r.segmento !== 'MIC' && /rendering|soppalco|possibilit[àa]\s+di\s+ricavare|ricavare\s+(la\s+)?seconda\s+camera|seconda\s+camera\s+(ricavabile|ipotizzabile)|sacrificando\s+il\s+soggiorno/i.test(testo)) {
    r.notaCamere = 'Distribuzione con camera ricavata/proposta (rendering/soppalco/soggiorno sacrificato): verificare in planimetria';
  }
  return r;
}

// ---------------------------------------------------------------------------
// Formule del JSON, sui mq REALI (calcolo.cap_offerta):
// exit = base × fattore_taglia × mq × (1 − sconto_uscita)
// lavori = mq × costo_scenario × (1 + imprevisti)
// tetto = (exit/(1+ROI) − agenzia×exit − fissi − lavori − extra) / (1+acquisto)
// Il tetto può essere negativo: l'operazione non raggiunge l'obiettivo.
// ---------------------------------------------------------------------------
export function calcoloVZone({ baseMq, fattoreTaglia, mq, extra = 0, scenarioUscita = 'richiesta' }) {
  // sconto uscita UNA sola volta: sui prezzi richiesti; le chiusure documentate
  // (scenarioUscita='rogito') non si scontano di nuovo.
  const sconto = scenarioUscita === 'rogito' ? 0 : P.scontoUscita;
  const exit = baseMq * fattoreTaglia * mq * (1 - sconto);
  const tetti = {};
  for (const [scen, costoMq] of [['completi', P.lavoriMqCompleti], ['parziali', P.lavoriMqParziali]]) {
    const lavori = mq * costoMq * (1 + P.imprevistiLavori);
    const tetto = (exit / (1 + P.roiObiettivo) - P.agenziaVendita * exit - P.costiFissi - lavori - extra) / (1 + P.acquistoProxy);
    tetti[scen] = { lavori: Math.round(lavori), tetto: Math.round(tetto * 100) / 100 };
  }
  return { exit: Math.round(exit), ...tetti };
}

// Utile e ROI ante imposte AL PREZZO RICHIESTO, per scenario.
// costoTotale = P×(1+acquisto) + fissi + lavori + extra; utile = exit×(1−agenzia) − costoTotale.
function economicsAtPrezzo(prezzo, exit, lavori, extra) {
  const costoTotale = prezzo * (1 + P.acquistoProxy) + P.costiFissi + lavori + extra;
  const utile = exit * (1 - P.agenziaVendita) - costoTotale;
  const roi = costoTotale > 0 ? utile / costoTotale : null;
  return { costoTotale: Math.round(costoTotale), utile: Math.round(utile), roi: roi != null ? round1(roi * 100) : null };
}

// Stress (regole.stress del JSON): exit −10%, lavori +20%, +6 mesi di possesso.
// Gli interessi effettivi non sono noti: dichiarati come non inclusi.
function stressAtPrezzo(prezzo, exit, lavori, extra) {
  const exitS = exit * (1 + P.stress.exit);
  const lavoriS = lavori * (1 + P.stress.lavori);
  const possessoExtra = P.possessoSeiMesi; // altri 6 mesi ≈ costo possesso base
  return {
    ...economicsAtPrezzo(prezzo, exitS, lavoriS, extra + possessoExtra),
    nota: 'exit −10%, lavori +20%, +6 mesi possesso; interessi effettivi non inclusi',
  };
}

// Scenario lavori motivato dall'annuncio: 'parziali' solo se lo stato è
// buono/abitabile (restyling); 'completi' se da ristrutturare o stato incerto.
function scenarioDaStato(stato) {
  const s = String(stato || '').toLowerCase();
  if (/da ristrutturare|ristrutturazione|grezzo|al rustico/.test(s)) return { scenario: 'completi', motivato: true };
  if (/buono|abitabile/.test(s)) return { scenario: 'parziali', motivato: true };
  if (/ottimo|ristrutturat[oa]|nuovo|pari al nuovo/.test(s)) return { scenario: 'parziali', motivato: true };
  return { scenario: 'completi', motivato: false }; // incerto → completi per la classifica
}

// ---------------------------------------------------------------------------
// Comparabili omogenei (regole.ammissibilita): stesso id zona JSON + stesso
// segmento + usato abitabile/ristrutturato + mq ±20% (quando disponibile) +
// piano/ascensore simili. UNICI per indirizzo+prezzo+mq (no doppioni portale).
// ---------------------------------------------------------------------------
const BUONO = /buono|abitabile|ottimo|ristrutturat[oa]|nuovo/i;
const RISTR = /da ristrutturare/i;

function pianoNum(ad) {
  const m = String(ad.pianoSolo || ad.piano || '').match(/-?\d+/);
  if (m) return parseInt(m[0], 10);
  if (/terra|rialzato/i.test(`${ad.piano}`)) return 0;
  return null;
}
function ascensoreSi(ad) {
  const a = String(ad.ascensore || '').toLowerCase();
  if (/s[iì]|presente|con/.test(a)) return true;
  if (/no|assente|senza/.test(a)) return false;
  return null;
}
function pianoSimile(a, b) {
  const pa = pianoNum(a); const pb = pianoNum(b);
  if (pa == null || pb == null) return true; // ignoto: non squalifica (dichiarato in confidenza)
  if (Math.abs(pa - pb) > 2) return false;
  // piano alto: ascensore deve essere compatibile (uno senza ascensore oltre
  // il 2° non è confrontabile con uno servito).
  if (Math.max(pa, pb) >= 3) {
    const aa = ascensoreSi(a); const ab = ascensoreSi(b);
    if (aa != null && ab != null && aa !== ab) return false;
  }
  return true;
}

const uniqKey = (ad) => `${String(ad.indirizzo || ad.url || ad.id).toLowerCase().replace(/\s+/g, ' ').trim()}|${ad.prezzo}|${ad.superficieMq}`;

export function comparabiliPer(ad, ads, zonaId, segmento) {
  const mq = ad.superficieMq;
  const seen = new Set([uniqKey(ad)]);
  const out = [];
  for (const c of ads) {
    if (c === ad || c.prezzo == null) continue;
    if (isAsta(c) || isAffitto(c)) continue;
    const stato = String(c.stato || '');
    if (!BUONO.test(stato) || RISTR.test(stato)) continue;
    const cz = resolveZona(c.comune, c.zona, { comuneRisolto: Boolean(c._comuneRisolto) });
    if (!cz.zona || cz.zona.id !== zonaId) continue;
    const cs = segmentaAd(c);
    if (cs.daVerificare || cs.segmento !== segmento) continue;
    if (mq != null && c.superficieMq != null && Math.abs(c.superficieMq - mq) / mq > 0.20) continue;
    if (!pianoSimile(ad, c)) continue;
    const k = uniqKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      id: c.id, portale: c.portale, url: c.url, prezzo: c.prezzo,
      mq: c.superficieMq ?? null, stato: c.stato || '',
      pmq: parsePrezzoMq(c.prezzoMq) ?? (c.superficieMq ? Math.round(c.prezzo / c.superficieMq) : null),
      tipoPrezzo: 'richiesta', // compravendite documentate: non disponibili dai portali
    });
  }
  return out;
}

function median(values) {
  const s = values.filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return null;
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

// ---------------------------------------------------------------------------
// Analisi V3-Zone per un annuncio. `ads` = pool completo (per i comparabili).
// `hard` = motivi dei "no" duri già calcolati da analyzeReno (aste, locato,
// seminterrato…): se presenti, niente calcolo V3-Zone.
// Ritorna sempre un oggetto; `stato` ∈ 'valutato' | 'da_verificare' | 'fuori'.
// ---------------------------------------------------------------------------
export function analyzeVZone(ad, ads, { hard = null } = {}) {
  const base = { stato: 'fuori', motivi: [], segmento: null, provvisorio: false };
  if (hard) return { ...base, motivi: [hard] };
  if (isAsta(ad) || isAffitto(ad)) return { ...base, motivi: ['Asta o affitto: fuori dal flip'] };

  const seg = segmentaAd(ad);
  const mq = ad.superficieMq;
  const prezzo = ad.prezzo ?? null;
  const motivi = [];

  const zonaRes = resolveZona(ad.comune, ad.zona, { comuneRisolto: Boolean(ad._comuneRisolto) });
  let zona = zonaRes.zona;
  let candidati = zonaRes.candidati;
  let zonaIncerta = false;
  if (zonaRes.motivo === 'inattiva') return { ...base, motivi: ['Zona fuori radar (esclusa): nessun calcolo'] };
  if (zonaRes.motivo === 'confine' || zonaRes.motivo === 'ambigua') {
    zonaIncerta = true;
    motivi.push(zonaRes.motivo === 'confine'
      ? `Zona di confine non risolta (${candidati.map((z) => z.id).join(' / ')}): serve il civico/Comune`
      : `Zona ambigua (${candidati.map((z) => z.id).join(' / ')}): nessuna assegnazione automatica`);
  } else if (zonaRes.motivo === 'sconosciuta') {
    zonaIncerta = true;
    motivi.push(`Zona "${ad.zona || 'n/d'}" non mappata nelle zone del modello`);
  }

  // Prezzo/m² molto sotto mercato (text-rules): fonte primaria e natura del
  // prezzo da verificare prima di qualunque graduatoria (regole.ammissibilita).
  if (ad.sottoPrezzoSospetto) motivi.push(`Prezzo sospetto (${ad.sottoPrezzoSospetto.euroMq} €/m²): ${ad.sottoPrezzoSospetto.motivo}`);
  if (seg.discrepanzaAI) motivi.push(`Discrepanza camere AI: ${seg.discrepanzaAI}`);
  if (seg.notaCamere) motivi.push(seg.notaCamere);
  if (seg.daVerificare) motivi.push(seg.motivo);
  if (mq == null || !(mq > 0)) motivi.push('superficieMq mancante o non positiva');
  if (prezzo == null) motivi.push('Prezzo richiesto mancante: valutazione economica sospesa');
  // Pertinenza obbligatoria che rende il prezzo ambiguo (prompt punto 2).
  const testo = `${ad.titolo} ${ad.descrizione} ${ad.altreCaratteristiche}`;
  if (/box\s+(obbligatorio|incluso\s+nel\s+prezzo|compreso)|prezzo\s+comprensivo\s+di\s+(box|garage)|con\s+box\s+a\s+\d|box\s+a\s+parte|garage\s+a\s+parte/i.test(testo)
      && /a\s+parte|separat|obbligatorio|\+\s*€|\+\s*euro/i.test(testo)) {
    motivi.push('Pertinenza (box/garage) con prezzo separato o obbligatorio: prezzo dell\'appartamento ambiguo');
  }

  const fuoriSegmento = seg.segmento == null && !seg.daVerificare;
  if (fuoriSegmento) return { ...base, segmento: null, motivi: [...motivi, seg.motivo || 'Nessun segmento MIC/SMA/BIG'] };

  // Base €/m²: zona risolta, oppure il MINORE dei candidati (solo pre-screening).
  let baseMq = zona?.baseMq ?? null;
  let affidabilita = zona?.affidabilita ?? 'bassa';
  if (zonaIncerta && candidati.length) {
    baseMq = Math.min(...candidati.map((z) => z.baseMq));
    affidabilita = 'bassa';
  }

  const taglia = seg.segmento ? VZONE_TAGLI[seg.segmento] : null;
  const statoScen = scenarioDaStato(ad.stato);
  const out = {
    ...base,
    segmento: seg.segmento,
    provvisorio: seg.provvisorio,
    fonteCamere: seg.fonte,
    camere: seg.camere,
    zonaId: zona?.id ?? null,
    zonaNome: zona?.zona ?? (candidati.map((z) => z.zona).join(' / ') || ''),
    zonaIncerta,
    candidatiZona: candidati.map((z) => z.id),
    baseMq,
    affidabilita,
    scenario: statoScen.scenario,
    scenarioMotivato: statoScen.motivato,
    cantina: ad.cantina || '',
    mq,
    prezzo,
    motivi,
  };

  const blockers = [];
  if (ad.sottoPrezzoSospetto) blockers.push('prezzo sotto mercato: verificare fonte primaria e natura del prezzo');
  if (seg.daVerificare) blockers.push('segmento da verificare');
  if (seg.provvisorio) blockers.push('segmento provvisorio (solo AI/locali)');
  if (zonaIncerta) blockers.push('zona incerta');
  if (mq == null || !(mq > 0)) blockers.push('mq mancanti');
  if (prezzo == null) blockers.push('prezzo mancante');
  if (baseMq == null) blockers.push('base zona non disponibile');

  if (baseMq != null && taglia && mq > 0) {
    // Stima iniziale di zona (pre-screening anche per i DA VERIFICARE con mq).
    let fonteArv = 'base zona (modello 2026-12)';
    let baseEff = baseMq;
    let comps = [];
    if (!zonaIncerta && zona && !seg.daVerificare && !seg.provvisorio) {
      comps = comparabiliPer(ad, ads, zona.id, seg.segmento);
      if (comps.length >= 3) {
        const med = median(comps.map((c) => c.pmq).filter((v) => v != null));
        if (med != null) {
          // La mediana dei comparabili è GIÀ al netto del fattore taglia? No:
          // i comparabili hanno lo stesso segmento, quindi il fattore è già
          // incorporato nei loro prezzi → baseEff = med / fattoreTaglia.
          baseEff = med / taglia.fattoreTaglia;
          fonteArv = `comparabili (${comps.length} omogenei, mediana ${Math.round(med)} €/m²)`;
        }
      } else {
        blockers.push(`Comparabili insufficienti: ${comps.length}/3 omogenei (microzona+segmento+mq±20%+piano)`);
      }
    }
    // Punteggio economico DEFINITIVO solo senza blockers (prompt: "non
    // assegnare un punteggio economico definitivo" ai DA VERIFICARE). Con
    // blockers si conservano solo i tetti di PRE-SCREENING, marcati come tali.
    const definitivo = blockers.length === 0;
    const calc = calcoloVZone({ baseMq: baseEff, fattoreTaglia: taglia.fattoreTaglia, mq });
    out.preScreening = !definitivo;
    out.tettoCompleti = calc.completi.tetto;
    out.tettoParziali = calc.parziali.tetto;
    out.lavoriCompleti = calc.completi.lavori;
    out.lavoriParziali = calc.parziali.lavori;
    out.assunzioneMqLavori = 'mq_lavori ≈ superficieMq (approssimazione dichiarata)';
    if (definitivo) {
      out.exitStimato = calc.exit;
      out.baseMqEff = Math.round(baseEff);
      out.fonteArv = fonteArv;
      out.comparabili = comps;
      const lavScen = out.scenario === 'completi' ? calc.completi : calc.parziali;
      const tettoScen = lavScen.tetto;
      out.tettoNegativo = tettoScen < 0;
      if (prezzo != null) {
        const eco = economicsAtPrezzo(prezzo, calc.exit, lavScen.lavori, 0);
        out.costoTotale = eco.costoTotale;
        out.utile = eco.utile;
        out.roi = eco.roi;
        out.scontoNecessario = prezzo > 0 && tettoScen < prezzo
          ? round1((1 - tettoScen / prezzo) * 100) : 0;
        out.roiAlRichiesto = eco.roi != null && eco.roi >= P.roiObiettivo * 100;
        out.entroTrattativa = !out.roiAlRichiesto && out.scontoNecessario > 0
          && out.scontoNecessario <= P.scontoIngressoScansione * 100;
        out.fascia = out.roiAlRichiesto ? 'A' : out.entroTrattativa ? 'B' : 'C';
        out.stress = stressAtPrezzo(prezzo, calc.exit, lavScen.lavori, 0);
      }
      if (out.tettoNegativo) motivi.push('Tetto negativo: l\'operazione non raggiunge l\'obiettivo ROI nemmeno a prezzo zero');
    }
  }

  if (blockers.length) {
    out.stato = 'da_verificare';
    out.motivi = [...motivi, ...blockers];
  } else {
    out.stato = 'valutato';
  }
  return out;
}

// ---------------------------------------------------------------------------
// Top per segmento: fino a 5 per MIC/SMA/BIG, prima fascia A (ROI ok al
// richiesto) poi B (entro trattativa 6%); ordinati per ROI decrescente.
// DA VERIFICARE e fascia C restano separati (prompt punto 5).
// ---------------------------------------------------------------------------
export function topVZone(ads, { perSegmento = 5 } = {}) {
  const res = { MIC: [], SMA: [], BIG: [], daVerificare: [], oltreTrattativa: [] };
  for (const ad of ads) {
    const v = ad.flip?.vzone;
    if (!v) continue;
    if (v.stato === 'da_verificare') { res.daVerificare.push(ad); continue; }
    if (v.stato !== 'valutato') continue;
    if (v.fascia === 'C' || v.tettoNegativo) { res.oltreTrattativa.push(ad); continue; }
    if (v.segmento && res[v.segmento]) res[v.segmento].push(ad);
  }
  const byRoi = (a, b) => (b.flip.vzone.roi ?? -999) - (a.flip.vzone.roi ?? -999);
  for (const s of ['MIC', 'SMA', 'BIG']) {
    res[s].sort((a, b) => {
      const fa = a.flip.vzone.fascia; const fb = b.flip.vzone.fascia;
      return fa !== fb ? fa.localeCompare(fb) : byRoi(a, b);
    });
    res[s] = res[s].slice(0, perSegmento);
  }
  res.daVerificare.sort(byRoi);
  res.oltreTrattativa.sort(byRoi);
  return res;
}