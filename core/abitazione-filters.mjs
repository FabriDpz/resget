// core/abitazione-filters.mjs — motore PURO dei criteri del profilo built-in
// "Abitazione" (casa di famiglia: Pianoro, ≤ 400k, 3 camere, 2 bagni, giardino
// e corte spaziosi, garage, cantina, camere/bagni finestrati, piano unico).
// Stesso pattern di core/colli-filters.mjs (hard/soft, esito, manca, quasiRank),
// ma autonomo: nessun I/O, solo la profilatura dell'annuncio già raccolto.
//
// Esito: 'Selezionato' | 'Quasi idoneo' | 'Escluso' + motivazione.
// I blocchi di "vendita piena" (affitto, asta, nuda proprietà, locato, quota,
// abitabilità negata, non residenziale, trattativa riservata) escludono sempre.

import { STATI_ESCLUSI_COLLI } from './colli-config.mjs';
import {
  detectAffitto, detectAuction, detectNudaProprieta, detectImmobileLocato,
  detectTrattativaRiservata, detectNonResidential,
  detectPianoAltoSenzaAscensore, detectSeminterratoDaTesto, pianoNumero,
} from './filters.mjs';
import { detectQuotaParziale, detectAbitabilitaNegata } from './text-rules.mjs';

// Camere/bagni con la priorità dei filtri storici: planimetria > campo > AI.
function camereEff(ad) {
  const v = ad.camerePlanimetria ?? ad.camere ?? ad.camereAI ?? null;
  return Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null;
}
function bagniEff(ad) {
  const v = ad.bagni ?? ad.bagniAI ?? null;
  return Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null;
}
function testo(ad) {
  return [ad.titolo, ad.descrizione, ad.altreCaratteristiche].filter(Boolean).join(' ');
}
// Finestra di testo attorno a un match (evidenza leggibile nei criteri).
function ctx(t, m, prima = 50, dopo = 70) {
  if (!m) return '';
  return t.slice(Math.max(0, m.index - prima), m.index + (m[0]?.length || 0) + dopo).replace(/\s+/g, ' ').trim();
}
function numero(s) {
  const t = String(s).trim();
  // Formato italiano: il punto con gruppi di 3 cifre è separatore delle
  // migliaia ("6.000" → 6000), la virgola è il decimale.
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(t)) return parseFloat(t.replace(/\./g, '').replace(',', '.'));
  return parseFloat(t.replace(',', '.'));
}
const normComune = (s) => String(s || '').trim().toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');

// --- Criteri testuali ---
function critCamereFinestrate(t) {
  const neg = t.match(/\bcamer[ae]\b[^.;]{0,40}\b(?:senza\s+finestr\w*|ciec[ha]|non\s+finestrat\w*)|\bcamer[ae]\s+ciec[ha]\b|\bciec[ha]\b[^.;]{0,20}\bcamer[ae]\b|\bcamer[ae]\b[^.;]{0,30}\bCIE\b/i);
  if (neg) return { ok: false, na: false, evidenza: ctx(t, neg), estratto: neg[0] };
  const pos = t.match(/\bfinestrat\w*\b|\bcon\s+finestr[ae]\b|\bcamer[ae]\b[^.;]{0,30}\b(?:luminos\w*|con\s+finestr\w*)/i);
  if (pos) return { ok: true, na: false, evidenza: ctx(t, pos) };
  return { ok: false, na: true, evidenza: 'finestratura camere non dichiarata' };
}

function critBagniFinestrati(t) {
  const neg = t.match(/\bbagn\w*[^.;]{0,40}\b(?:senza\s+finestr\w*|ciec[oa]\b|non\s+finestrat\w*)/i);
  if (neg) return { ok: false, na: false, evidenza: ctx(t, neg), estratto: neg[0] };
  const pos = t.match(/\bbagn\w*[^.;]{0,40}\b(?:finestrat\w*|finestr\w*)|\bfinestrat\w*[^.;]{0,40}\bbagn\w*/i);
  if (pos) return { ok: true, na: false, evidenza: ctx(t, pos) };
  return { ok: false, na: true, evidenza: 'finestratura bagni non dichiarata' };
}

function critGarage(ad, t) {
  const tG = t.replace(/\bsenza\s+(?:garage|box|post[oi]\s+auto|ricovero\s+auto|autorimessa)\b/gi, ' ');
  if (ad.garage === true) return { ok: true, na: false, evidenza: 'campo garage: sì' };
  // "posti auto" (plurale) è la forma più comune negli annunci suoi cortili.
  const m = tG.match(/\bgarage\b|\bbox\s+auto\b|\bbox\b|\bpost[oi]\s+auto\b|\bautorimessa\b|\bricovero\s+auto\b/i);
  return m
    ? { ok: true, na: false, evidenza: ctx(tG, m) }
    : { ok: false, na: false, evidenza: 'garage/box/posto auto assente' };
}

function critCantina(ad, t) {
  if (ad.cantina === true) return { ok: true, na: false, evidenza: 'campo cantina: sì' };
  const tC = t.replace(/\bsenza\s+(?:cantina|solaio|sottotetto)\b/gi, ' ');
  const m = tC.match(/\bcantin[ae]\b|\bsolaio\b|\bsottotetto\b/i);
  return m
    ? { ok: true, na: false, evidenza: ctx(tC, m) }
    : { ok: false, na: false, evidenza: 'cantina assente' };
}

function critSoggiornoCucina(ad, t) {
  const openSpace = t.match(/open\s*space|cucina\s+a\s+vista|angolo\s+cottura|zona\s+giorno\s+unica|cucina\s+(?:in|nel)\s+soggiorno/i);
  if (openSpace) return { ok: false, na: false, evidenza: ctx(t, openSpace), estratto: openSpace[0] };
  const mSC = t.match(/soggiorno[^.;]{0,25}\bcucina\b/i);
  if (mSC) {
    // "soggiorno e cucina separati" è la dichiarazione positiva, non un open space.
    const sep = /separat/i.test(t.slice(mSC.index, mSC.index + mSC[0].length + 25));
    if (sep) return { ok: true, na: false, evidenza: ctx(t, mSC) };
    return { ok: false, na: false, evidenza: ctx(t, mSC) };
  }
  if (ad.cucina === true) return { ok: true, na: false, evidenza: 'campo cucina: sì' };
  const mC = t.match(/\bcucina\b/i);
  if (mC) return { ok: true, na: false, evidenza: ctx(t, mC) };
  return { ok: false, na: true, evidenza: 'cucina/soggiorno non dichiarati' };
}

function critPianoUnico(ad, t) {
  const multi = t.match(/\bduplex\b|\bsu\s+due\s+livelli\b|\bsu\s+due\s+piani\b|\bsoppalco\b|\bscala\s+interna\b|\b(?:due|2)\s+piani\b|\bpiano\s+(?:terra\s+)?e\s+seminterrato\b/i);
  if (multi) {
    // "edificio di due piani" parla del fabbricato, non dell'unità.
    const intorno = t.slice(Math.max(0, multi.index - 80), multi.index + 80);
    if (!/\b(?:edificio|palazzina|stabile|fabbricato|condominio|complesso)\b/i.test(intorno)) {
      return { ok: false, na: false, evidenza: ctx(t, multi), estratto: multi[0] };
    }
  }
  const mUnico = t.match(/\bpiano\s+unico\b|\bunico\s+piano\b|\bsu\s+un\s+(?:solo\s+)?piano\b|\btutto\s+su\s+un\s+piano\b|\bun\s+solo\s+livello\b/i);
  if (mUnico) return { ok: true, na: false, evidenza: ctx(t, mUnico) };
  const n = pianoNumero(ad);
  if (n != null && n >= 0) return { ok: true, na: false, evidenza: `piano ${n}` };
  return { ok: false, na: true, evidenza: 'piano unico non deducibile' };
}

// In "giardino di 150 mq e corte di 100 mq" la misura dopo "corte"
// ha precedenza su quella del giardino che la precede.
function misuraEsterno(t, spazio, soglia) {
  const superficie = String.raw`(\d+(?:[.,]\d+)?)\s*(?:mq|m²|m2|metri)`;
  const m = t.match(new RegExp(`${superficie}\\s+(?:di\\s+)?${spazio}\\b`, 'i'))
    || t.match(new RegExp(`${spazio}[^.;]{0,40}?${superficie}`, 'i'))
    || t.match(new RegExp(`${superficie}[^.;]{0,25}?${spazio}`, 'i'));
  if (!m) return null;
  const mq = numero(m[1]);
  return { ok: mq >= soglia, na: false, mq, evidenza: ctx(t, m) };
}

function critGiardino(t, soglia) {
  const misura = misuraEsterno(t, 'giardino', soglia);
  if (misura) return misura;
  const forte = t.match(/\b(?:ampio|grande)\s+giardino\b|\bgiardino\s+(?:privato|esclusivo|di\s+propriet[àa])\b/i);
  if (forte) return { ok: true, na: false, mq: null, evidenza: ctx(t, forte) };
  const solo = t.match(/\bgiardino\b/i);
  if (solo) return { ok: false, na: true, mq: null, evidenza: ctx(t, solo) };
  return { ok: false, na: false, mq: null, evidenza: 'giardino assente' };
}

function critCorte(t, soglia) {
  const misura = misuraEsterno(t, '(?:corte|cortile|piazzale)', soglia);
  if (misura) return misura;
  const camper = /\bcamper\b|\bcaravan\b/i.test(t)
    && /\bcorte\b|\bcortile\b|\bpiazzale\b|\bparcheggio\b/i.test(t);
  if (camper) {
    const mC = t.match(/\bcamper\b|\bcaravan\b/i);
    return { ok: true, na: false, mq: null, evidenza: ctx(t, mC) };
  }
  const solo = t.match(/\bcorte\b|\bcortile\b|\bpiazzale\b/i);
  if (solo) return { ok: false, na: true, mq: null, evidenza: ctx(t, solo) };
  return { ok: false, na: false, mq: null, evidenza: 'corte/cortile assente' };
}

function critPoi(ad, chiave, sogliaM, nome) {
  const p = ad.poi && typeof ad.poi === 'object' ? ad.poi[chiave] : null;
  const d = p && Number.isFinite(Number(p.distanzaM)) ? Number(p.distanzaM) : null;
  if (d === null) return { ok: false, na: true, evidenza: `distanza ${nome} non disponibile` };
  return { ok: d <= sogliaM, na: false, evidenza: `${nome} a ${Math.round(d)} m` };
}

function critStato(ad, t, condizione) {
  const stato = String(ad.stato || '');
  if (STATI_ESCLUSI_COLLI.test(stato)) return { ok: false, evidenza: `stato: ${stato}` };
  if (condizione && condizione !== 'default' && condizione !== 'any') {
    return { ok: stato === condizione, evidenza: stato || 'non dichiarata' };
  }
  const m = t.match(/\b(rudere|da demolire|collabente|inagibile|fatiscente|demolire)\b/i);
  if (m) return { ok: false, evidenza: ctx(t, m) };
  return { ok: true, evidenza: stato || 'stato non dichiarato (valutabile)' };
}

export function applyAbitazione(ad, opts = {}) {
  const comuni = Array.isArray(opts.comuni) && opts.comuni.length ? opts.comuni : ['pianoro'];
  const prezzoMin = opts.prezzoMin ?? 0;
  const maxPrezzo = opts.maxPrezzo ?? 400000;
  const minCamere = opts.minCamere ?? 3;
  const maxCamere = opts.maxCamere ?? null;
  const minBagni = opts.minBagni ?? 2;
  const minLocali = opts.minLocali ?? 3;
  const minSuperficie = opts.minSuperficie ?? 80;
  const condizione = opts.condizione ?? 'default';
  const camereEsatte = opts.camereEsatte ?? null;
  const escludiSeminterrati = opts.escludiSeminterrati !== false;
  const escludiPianiAlti = opts.escludiPianiAltiSenzaAscensore !== false;
  const escludiLocati = opts.escludiLocati !== false;
  const escludiAste = opts.escludiAste !== false;
  const escludiNuda = opts.escludiNudaProprieta !== false;
  const escludiQuote = opts.escludiQuoteParziali !== false;
  const stazioneMaxM = opts.stazioneMaxM ?? 500;
  const busMaxM = opts.busMaxM ?? 500;
  const giardinoMinMq = opts.giardinoMinMq ?? 200;
  const corteMinMq = opts.corteMinMq ?? 200;
  const pianoUnico = opts.pianoUnico !== false;
  const camereFinestrate = opts.camereFinestrate !== false;
  const bagniFinestrati = opts.bagniFinestrati !== false;
  const garageRichiesto = opts.garageRichiesto !== false;
  const cantinaRichiesta = opts.cantinaRichiesta !== false;
  const soggiornoSeparati = opts.soggiornoCucinaSeparati !== false;
  const terrazzoOpzionale = opts.terrazzoPanoramicoOpzionale !== false;

  const out = { hard: [], soft: [], manca: [] };
  const add = (label, tipo, ok, evidenza = '', na = false, dettaglio = null) => {
    const c = { label, tipo, ok: Boolean(ok), na: Boolean(na), evidenza };
    // Per le difformità mostra solo la frase o la misura che ha attivato il filtro.
    if (!ok && dettaglio != null) c.dettaglio = dettaglio;
    (tipo === 'hard' ? out.hard : out.soft).push(c);
    if (tipo === 'hard' && !c.ok) out.manca.push(label);
    return c;
  };

  const t = testo(ad);

  // --- 1. Comune ammesso ---
  const comAd = normComune(ad.comune);
  const ammessi = new Set(comuni.map(normComune));
  const comOk = Boolean(comAd) && ammessi.has(comAd);
  add('Comune ammesso', 'hard', comOk, ad.comune ? `${ad.comune}` : 'comune assente');

  // --- 2. Prezzo ---
  const prezzo = ad.prezzo == null || ad.prezzo === '' ? NaN : Number(ad.prezzo);
  if (!Number.isFinite(prezzo) || prezzo <= 0) {
    add(`Prezzo ≤ ${maxPrezzo.toLocaleString('it-IT')} €`, 'hard', false, 'prezzo assente', true);
  } else {
    const ok = prezzo <= maxPrezzo && (prezzoMin <= 0 || prezzo >= prezzoMin);
    add(`Prezzo ≤ ${maxPrezzo.toLocaleString('it-IT')} €`, 'hard', ok, `${prezzo.toLocaleString('it-IT')} €`);
    if (prezzoMin > 0) add(`Prezzo ≥ ${prezzoMin.toLocaleString('it-IT')} €`, 'hard', prezzo >= prezzoMin, `${prezzo.toLocaleString('it-IT')} €`);
  }

  // --- 3. Camere ---
  const cam = camereEff(ad);
  if (camereEsatte != null) {
    add(`${camereEsatte} camere esatte`, 'hard', cam !== null && cam === camereEsatte,
      cam === null ? 'camere non dichiarate' : `${cam} camere`, cam === null);
  } else if (minCamere > 0) {
    add(`Camere ≥ ${minCamere}`, 'hard', cam !== null && cam >= minCamere,
      cam === null ? 'camere non dichiarate' : `${cam} camere`, cam === null);
  }
  if (maxCamere != null) {
    add(`Camere ≤ ${maxCamere}`, 'hard', cam !== null && cam <= maxCamere,
      cam === null ? 'camere non dichiarate' : `${cam} camere`, cam === null);
  }

  // --- 4. Bagni ---
  const bag = bagniEff(ad);
  if (minBagni > 0) {
    add(`Bagni ≥ ${minBagni}`, 'hard', bag !== null && bag >= minBagni,
      bag === null ? 'bagni non dichiarati' : `${bag} bagni`, bag === null);
  }

  // --- 5. Locali ---
  const loc = ad.locali == null || ad.locali === '' ? NaN : Number(ad.locali);
  if (minLocali > 0) {
    add(`Locali ≥ ${minLocali}`, 'hard', Number.isFinite(loc) && loc >= minLocali,
      Number.isFinite(loc) ? `${loc} locali` : 'locali non dichiarati', !Number.isFinite(loc));
  }

  // --- 6. Superficie ---
  const mq = ad.superficieMq == null || ad.superficieMq === '' ? NaN : Number(ad.superficieMq);
  if (minSuperficie > 0) {
    add(`Superficie ≥ ${minSuperficie} mq`, 'hard', Number.isFinite(mq) && mq >= minSuperficie,
      Number.isFinite(mq) ? `${mq} mq` : 'mq non dichiarati', !Number.isFinite(mq));
  }

  // --- 7. Camere finestrate ---
  if (camereFinestrate) {
    const c = critCamereFinestrate(t);
    add('Camere finestrate', 'hard', c.ok, c.evidenza, c.na, c.estratto);
  }

  // --- 8. Bagni finestrati ---
  if (bagniFinestrati) {
    const c = critBagniFinestrati(t);
    add('Bagni finestrati', 'hard', c.ok, c.evidenza, c.na, c.estratto);
  }

  // --- 9. Garage / posto auto ---
  if (garageRichiesto) {
    const c = critGarage(ad, t);
    add('Garage / posto auto', 'hard', c.ok, c.evidenza, c.na);
  }

  // --- 10. Cantina ---
  if (cantinaRichiesta) {
    const c = critCantina(ad, t);
    add('Cantina', 'hard', c.ok, c.evidenza, c.na);
  }

  // --- 11. Soggiorno e cucina separati ---
  if (soggiornoSeparati) {
    const c = critSoggiornoCucina(ad, t);
    add('Soggiorno e cucina separati', 'hard', c.ok, c.evidenza, c.na, c.estratto);
  }

  // --- 12. Tutta su un piano ---
  if (pianoUnico) {
    const c = critPianoUnico(ad, t);
    add('Tutta su un piano', 'hard', c.ok, c.evidenza, c.na, c.estratto);
  }

  // --- 13. Giardino ≥ soglia ---
  const giard = critGiardino(t, giardinoMinMq);
  add(`Giardino ≥ ${giardinoMinMq} mq`, 'hard', giard.ok, giard.evidenza, giard.na, giard.mq);

  // --- 14. Corte/cortile/piazzale ≥ soglia ---
  const corte = critCorte(t, corteMinMq);
  add(`Corte ≥ ${corteMinMq} mq per camper e auto`, 'hard', corte.ok, corte.evidenza, corte.na, corte.mq);

  // --- 15. Stazione treni ---
  const staz = critPoi(ad, 'treno', stazioneMaxM, 'stazione');
  add(`Stazione ≤ ${stazioneMaxM} m`, 'hard', staz.ok, staz.evidenza, staz.na);

  // --- 16. Fermata bus ---
  const bus = critPoi(ad, 'bus', busMaxM, 'bus');
  add(`Fermata bus ≤ ${busMaxM} m`, 'hard', bus.ok, bus.evidenza, bus.na);

  // --- 17. Vendita piena residenziale (blocco sempre escludente) ---
  const blocco = (escludiLocati && detectAffitto(ad)) ? 'affitto'
    : (escludiAste && detectAuction(ad)) ? 'asta'
      : (escludiNuda && detectNudaProprieta(ad)) ? 'nuda proprietà'
        : (escludiLocati && detectImmobileLocato(ad)) ? 'immobile locato'
          : (escludiQuote && detectQuotaParziale(ad)) ? 'quota parziale'
            : detectAbitabilitaNegata(ad) ? 'abitabilità negata'
              : detectNonResidential(ad) ? 'non residenziale'
                : detectTrattativaRiservata(ad) ? 'trattativa riservata'
                  : null;
  add('Vendita piena residenziale', 'hard', blocco === null, blocco || '');

  // --- 18. Non seminterrato ---
  if (escludiSeminterrati) {
    const floorTxt = `${ad.piano || ''} ${ad.pianoSolo || ''}`.toLowerCase();
    if (/seminterr|sotterr|interrato/.test(floorTxt)) {
      add('Non seminterrato', 'hard', false, `piano: ${ad.piano || ad.pianoSolo}`);
    } else {
      const semiTesto = detectSeminterratoDaTesto(ad);
      add('Non seminterrato', 'hard', !semiTesto, semiTesto || 'ok');
    }
  }

  // --- 19. Piano alto solo con ascensore ---
  if (escludiPianiAlti) {
    const pianoAlto = detectPianoAltoSenzaAscensore(ad);
    add('Piano alto con ascensore', 'hard', !pianoAlto, pianoAlto || 'ok');
  }

  // --- 20. Stato ammesso ---
  const st = critStato(ad, t, condizione);
  if (!condizione || condizione === 'default') {
    add('Stato ammesso (no ruderi)', 'hard', st.ok, st.evidenza);
  } else if (condizione !== 'any') {
    add(`Condizione: ${condizione}`, 'hard', st.ok, st.evidenza);
  }

  const hardTot = out.hard.length;
  const hardOk = out.hard.filter((c) => c.ok).length;
  const hardNa = out.hard.filter((c) => c.na).length;

  // --- Soft: bonus di punteggio (mai escludenti) ---
  let softPunti = 0;
  let softMax = 0;
  const addSoft = (label, ok, punti, evidenza = '') => {
    softMax += punti;
    add(label, 'soft', ok, evidenza);
    if (ok) softPunti += punti;
  };

  if (terrazzoOpzionale) {
    const m = t.match(/terrazz\w*[^.;]{0,60}\b(?:panoramic|vista)\w*|\b(?:panoramic|vista)\w*[^.;]{0,60}terrazz\w*/i);
    addSoft('Terrazzo panoramico', Boolean(m), 15, m ? ctx(t, m) : '');
  }

  addSoft('Ampiezza (mq superiori alla soglia)', Number.isFinite(mq) && mq >= minSuperficie * 1.3, 10,
    Number.isFinite(mq) ? `${mq} mq` : 'mq non dichiarati');

  const statoOttimo = /^nuovo|ottimo|ristrutturat|signorile|elegante|pregio|chiavi\s+in\s+mano|pari\s+al\s+nuovo/i.test(`${ad.stato || ''} ${t}`);
  addSoft('Stato ottimo / nuovo', statoOttimo, 10, ad.stato || '');

  const ascTxt = String(ad.ascensore || '').trim().toLowerCase();
  const ascOk = /^s[iìí]$|^true$|^si$/.test(ascTxt)
    || /\bascensore\b/i.test(t) && !/senza\s+ascensore|no\s+ascensore/i.test(t);
  addSoft('Ascensore', ascOk, 8, ascTxt || (ascOk ? 'dal testo' : ''));

  const giardAmpio = (giard.mq != null && giard.mq >= giardinoMinMq * 1.5)
    || (corte.mq != null && corte.mq >= corteMinMq * 1.5)
    || /\bcamper\b|\bcaravan\b/i.test(t);
  addSoft('Giardino/corte oltre soglia o spazio camper', giardAmpio, 10,
    giard.mq != null ? `giardino ${giard.mq} mq` : (corte.mq != null ? `corte ${corte.mq} mq` : ''));

  const daRistrutturare = /da\s+ristrutturare|da\s+rinnovare|da\s+sistemare|da\s+restaurare/i.test(`${ad.stato || ''} ${t}`);
  addSoft('Nessuna ristrutturazione necessaria', !daRistrutturare, 10, daRistrutturare ? 'da ristrutturare' : '');

  // --- Score: 80% hard + 20% soft, arrotondato 0..100 ---
  const quotaHard = hardTot > 0 ? hardOk / hardTot : 0;
  const quotaSoft = softMax > 0 ? softPunti / softMax : 0;
  const score = Math.max(0, Math.min(100, Math.round(quotaHard * 80 + quotaSoft * 20)));

  const softOk = out.soft.filter((c) => c.ok).length;
  const criteriSoddisfatti = hardOk + softOk;
  const criteriTotali = hardTot + out.soft.length;
  const quasiRank = hardOk * 100 + softOk * 10 + Math.min(score, 99);

  const labelsNa = out.hard.filter((c) => c.na).map((c) => c.label);
  const n = hardTot - hardOk;

  // --- Esito (stringhe vincolanti) ---
  // Gate di profilo: comune fuori elenco o prezzo fuori budget escludono sempre.
  const prezzoFuori = Number.isFinite(prezzo) && prezzo > 0 && (prezzo > maxPrezzo || (prezzoMin > 0 && prezzo < prezzoMin));
  const gateFail = !comOk || prezzoFuori;
  let esito;
  let motivazione;
  if (blocco !== null || gateFail) {
    // Blocco "vendita piena" o gate di profilo (comune/prezzo): sempre Escluso.
    esito = 'Escluso';
    motivazione = `Mancano ${n} criteri hard: ${out.manca.slice(0, 4).join(', ')}`;
  } else if (hardOk === hardTot) {
    esito = 'Selezionato';
    motivazione = 'Tutti i criteri soddisfatti';
  } else if (hardNa > 0 && hardOk + hardNa === hardTot) {
    esito = 'Quasi idoneo';
    motivazione = `Tutti i criteri verificabili soddisfatti; non valutabile: ${labelsNa.join(', ')}`;
  } else if (hardOk >= Math.max(5, hardTot - 3 - hardNa)) {
    esito = 'Quasi idoneo';
    motivazione = `Mancano ${n} criteri hard: ${out.manca.join(', ')}`;
  } else {
    esito = 'Escluso';
    motivazione = `Mancano ${n} criteri hard: ${out.manca.slice(0, 4).join(', ')}`;
  }

  return {
    esitoAbitazione: esito,
    motivazioneAbitazione: motivazione,
    abitazione: {
      criteriSoddisfatti,
      criteriTotali,
      hardOk,
      hardTot,
      hardNa,
      softOk,
      score,
      criteri: [...out.hard, ...out.soft],
      manca: out.manca,
      quasiRank,
    },
  };
}
