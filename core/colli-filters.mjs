// core/colli-filters.mjs — profilo di selezione del fronte "Colli" (D15).
// Indipendente da applyFilters/applyProfiles del radar storico: comuni, zone,
// soglie prezzo/POI e criteri sono quelli di core/colli-config.mjs.
//
// Esito per annuncio:
//   applyColli(ad, opts) → Object.assign-able {
//     esitoColli:  'Selezionato' | 'Quasi idoneo' | 'Escluso',
//     motivazioneColli: string,
//     colli: { criteriSoddisfatti: n, criteriTotali: n, score, hard:[], soft:[],
//              manca:[], quasiRank }
//   }
//
// HARD (tutti obbligatori per 'Selezionato'):
//   comune ammesso, prezzo ≤ 40.000, ≥ 2 camere, ≥ 1 bagno, cucina,
//   ingresso indipendente, orto/terreno, spazio per camper ≥ 6,7 m,
//   stato almeno "discreto" (no ruderi/da demolire), non affitto/asta/nuda
//   proprietà/locato, non trattativa riservata, superficie ≥ 40 mq se nota,
//   clima: a luglio ≥ 5 °C in meno del quartiere Savena (valutato da
//   core/clima-colli.mjs sulle coordinate dell'immobile e timbrato in
//   ad.clima prima della profilatura; non valutabile → fail-open, mai
//   'Selezionato'), quota ≥ 600 m s.l.m. (D24; valutato da
//   core/quota-colli.mjs via OpenTopoData srtm30m e timbrato in ad.quota
//   prima della profilatura; non valutabile → fail-open, mai 'Selezionato').
// SOFT (punteggio, mai esclusione): ferrovia ≤ 10 km, trekking/scorci nel
//   testo, centri vitali (rank POI), prezzo sotto il target 25k.
//
// "Quasi idoneo": almeno 5 degli hard soddisfatti — alimenta la sottosezione
// del sito ordinata per numero di criteri (l'utente sa che a 40k i
// "Selezionato" saranno pochissimi o zero).

import {
  PREZZO_MAX, PREZZO_TARGET, MQ_MIN, MIN_POI_COLLI, BONUS, CLIMA_DELTA_MIN,
  QUOTA_MIN,
  comuneColli, nearestCenterColli, nearestStazioneColli,
  RE_CAMPER, RE_CAMPER_METRI, RE_INGRESSO_INDIPENDENTE, RE_ORTO, RE_CUCINA,
  STATI_ESCLUSI_COLLI,
} from './colli-config.mjs';
import {
  detectAffitto, detectAuction, detectNudaProprieta, detectImmobileLocato,
  detectTrattativaRiservata, detectNonResidential,
} from './filters.mjs';
import { detectQuotaParziale, detectAbitabilitaNegata } from './text-rules.mjs';

// Camere con la stessa priorità dei filtri storici: planimetria > campo > AI.
function camereEff(ad) {
  const v = ad.camerePlanimetria ?? ad.camere ?? ad.camereAI ?? null;
  return Number.isFinite(v) ? Number(v) : null;
}
function bagniEff(ad) {
  const v = ad.bagni ?? ad.bagniAI ?? null;
  return Number.isFinite(v) ? Number(v) : null;
}
function testo(ad) {
  return `${ad.titolo || ''}\n${ad.descrizione || ''}\n${ad.altreCaratteristiche || ''}`;
}

// Camper: serve evidenza di spazio esterno MANOVRABILE e, se i metri sono
// citati, almeno 6,7 m. Un "giardino" generico non basta come posto camper,
// ma piazzale/cortile/area di sosta sì. Fail-open: se il testo cita "camper"
// senza metri, il criterio è soddisfatto (i metri quasi mai sono dichiarati).
function criterioCamper(ad) {
  const t = testo(ad);
  const metriM = t.match(/(\d{1,2})\s*[xX×]\s*(\d{1,2}(?:[.,]\d)?)\s*(?:metri|m\b)?/g);
  // Dimensioni esplicite (es. "6,7 x 3 metri" o "7 x 4"): basta una ≥ 6,7 m.
  for (const dim of metriM || []) {
    const nums = dim.match(/\d{1,2}(?:[.,]\d)?/g)?.map((n) => parseFloat(n.replace(',', '.'))) || [];
    if (nums.some((n) => n >= 6.7)) return { ok: true, evidenza: dim.trim() };
  }
  const m = t.match(RE_CAMPER);
  if (!m) return { ok: false, evidenza: '' };
  const ctx = t.slice(Math.max(0, m.index - 60), m.index + 90).replace(/\s+/g, ' ').trim();
  // "camper" citato esplicitamente: sempre ok (anche senza metri, fail-open D2).
  if (/camper|caravan|roulotte|camping/i.test(m[0])) return { ok: true, evidenza: ctx };
  // Sinonimi spaziosi: richiedono un indizio di ampiezza nelle vicinanze.
  if (/ampio|grande|vasto|pianeggiante|multiplo|sosta|privato|esclusiv/i.test(ctx)
    || /piazzale|area di sosta/i.test(m[0])) return { ok: true, evidenza: ctx };
  return { ok: false, evidenza: ctx };
}

function criterioCucina(ad) {
  // Campo strutturato prima del testo: molti portali espongono cucina.
  const campo = String(ad.cucina || '');
  if (campo && !/^\s*$/.test(campo) && !/^no\b/i.test(campo)) return { ok: true, evidenza: `campo cucina: ${campo}` };
  const t = testo(ad);
  const m = t.match(RE_CUCINA);
  if (m) return { ok: true, evidenza: t.slice(Math.max(0, m.index - 50), m.index + 70).replace(/\s+/g, ' ').trim() };
  // Fallback conservativo: locali ≥ 4 in un annuncio residenziale → cucina presente.
  if (Number(ad.locali) >= 4) return { ok: true, evidenza: `locali=${ad.locali} (cucina dedotta)` };
  return { ok: false, evidenza: '' };
}

function criterioStato(ad) {
  const stato = String(ad.stato || '');
  if (STATI_ESCLUSI_COLLI.test(stato)) return { ok: false, evidenza: `stato: ${stato}` };
  const t = testo(ad);
  const mStat = t.match(/\b(rudere|da demolire|collabente|inagibile|fatiscente)\b/i);
  if (mStat) return { ok: false, evidenza: mStat[0] };
  // Fail-open: stato non dichiarato ma prezzo/tipologia compatibili → si valuta.
  return { ok: true, evidenza: stato || 'stato non dichiarato (valutabile)' };
}

export function applyColli(ad, opts = {}) {
  const minPoi = opts.minPoi ?? MIN_POI_COLLI;
  // D64: i parametri del profilo Colli (se presenti) sostituiscono i default
  // di colli-config; senza profilo il comportamento resta identico (stringhe
  // e soglie storiche invariate).
  const prezzoMax = opts.prezzoMax ?? PREZZO_MAX;
  const prezzoMin = opts.prezzoMin ?? 0;
  const prezzoTarget = opts.prezzoTarget ?? PREZZO_TARGET;
  const mqMin = opts.mqMin ?? MQ_MIN;
  const quotaMin = opts.quotaMin ?? QUOTA_MIN;
  const climaDeltaMin = opts.climaDeltaMin ?? CLIMA_DELTA_MIN;
  // Filtro comuni: array/Set di slug (o nomi) → Set di slug ammessi.
  // Assente o vuoto = tutti i comuni del fronte Colli.
  const comuniAmmessi = opts.comuni && (Array.isArray(opts.comuni) || opts.comuni instanceof Set)
    ? new Set([...opts.comuni].map((c) => String(c).trim().toLowerCase()))
    : null;
  const out = { hard: [], soft: [], manca: [] };
  const add = (label, tipo, ok, evidenza = '') => {
    (tipo === 'hard' ? out.hard : out.soft).push({ label, tipo, ok, evidenza });
    if (tipo === 'hard' && !ok) out.manca.push(label);
  };

  // --- Hard: comune ammesso (gate geografico del fronte) ---
  const com = comuneColli(ad.comune) || comuneColli(ad.zona);
  const comOk = Boolean(com) && (!comuniAmmessi
    || comuniAmmessi.has(String(com.slug || '').toLowerCase())
    || comuniAmmessi.has(String(com.name || '').toLowerCase()));
  add('Comune nel fronte Colli', 'hard', comOk, com ? `${com.name} (${com.provincia})` : `comune: ${ad.comune || 'n/d'}`);

  // --- Hard: prezzo entro il tetto ---
  const prezzo = Number(ad.prezzo);
  const prezzoOk = Number.isFinite(prezzo) && prezzo > 0 && prezzo <= prezzoMax;
  add(`Prezzo ≤ ${prezzoMax.toLocaleString('it-IT')} €`, 'hard', prezzoOk,
    Number.isFinite(prezzo) ? `${prezzo.toLocaleString('it-IT')} €` : 'prezzo assente');
  if (prezzoMin > 0) add(`Prezzo ≥ ${prezzoMin.toLocaleString('it-IT')} €`, 'hard', prezzo >= prezzoMin);

  // --- Hard: 2 camere ---
  const cam = camereEff(ad);
  const minCamere = opts.minCamere ?? 2;
  if (opts.camereEsatte != null) {
    add(`${opts.camereEsatte} camere esatte`, 'hard', cam === opts.camereEsatte, cam === null ? 'camere non dichiarate' : `${cam} camere`);
  } else if (minCamere > 0) {
    add(`${minCamere} camere`, 'hard', cam !== null && cam >= minCamere, cam === null ? 'camere non dichiarate' : `${cam} camere`);
  }

  // --- Hard: 1 bagno ---
  const bag = bagniEff(ad);
  const minBagni = opts.minBagni ?? 1;
  if (minBagni > 0) add(minBagni === 1 ? '1 bagno' : `${minBagni} bagni`, 'hard', bag !== null && bag >= minBagni, bag === null ? 'bagni non dichiarati' : `${bag} bagni`);

  // --- Hard: cucina ---
  const cuc = criterioCucina(ad);
  if (opts.cucinaRichiesta !== false) add('Cucina', 'hard', cuc.ok, cuc.evidenza);

  // --- Hard: ingresso indipendente ---
  const t = testo(ad);
  const mInd = t.match(RE_INGRESSO_INDIPENDENTE);
  if (opts.ingressoIndipendente !== false) add('Ingresso indipendente', 'hard', Boolean(mInd),
    mInd ? t.slice(Math.max(0, mInd.index - 50), mInd.index + 70).replace(/\s+/g, ' ').trim() : '');

  // --- Hard: orto / terreno ---
  const mOrto = t.match(RE_ORTO);
  if (opts.ortoRichiesto !== false) add('Orto / terreno', 'hard', Boolean(mOrto),
    mOrto ? t.slice(Math.max(0, mOrto.index - 50), mOrto.index + 70).replace(/\s+/g, ' ').trim() : '');

  // --- Hard: posto camper ≥ 6,7 m ---
  const camper = criterioCamper(ad);
  if (opts.camperRichiesto !== false) add('Posto camper ≥ 6,7 m', 'hard', camper.ok, camper.evidenza);

  // --- Hard: stato almeno discreto ---
  const stato = criterioStato(ad);
  if (!opts.condizione || opts.condizione === 'default') {
    add('Stato ≥ discreto (no ruderi)', 'hard', stato.ok, stato.evidenza);
  } else if (opts.condizione !== 'any') {
    add(`Condizione: ${opts.condizione}`, 'hard', ad.stato === opts.condizione, ad.stato || 'non dichiarata');
  }

  // --- Hard: non affitto/asta/nuda proprietà/locato/quota/trattativa ---
  const blocco = detectAffitto(ad) ? 'affitto'
    : detectAuction(ad) ? 'asta'
      : detectNudaProprieta(ad) ? 'nuda proprietà'
        : detectImmobileLocato(ad) ? 'immobile locato'
          : detectQuotaParziale(ad) ? 'quota parziale'
            : detectAbitabilitaNegata(ad) ? 'abitabilità negata'
              : detectNonResidential(ad) ? 'non residenziale'
                : detectTrattativaRiservata(ad) ? 'trattativa riservata'
                  : null;
  add('Vendita piena residenziale', 'hard', blocco === null, blocco || '');

  // --- Hard: mq minimi (se dichiarati; fail-open se assenti) ---
  // Number(null) = 0: un campo ASSENTE non è "0 mq" (violazione inventata).
  const mq = ad.superficieMq == null || ad.superficieMq === '' ? NaN : Number(ad.superficieMq);
  const mqOk = !Number.isFinite(mq) || mq >= mqMin;
  add(`Superficie ≥ ${mqMin} mq (se nota)`, 'hard', mqOk, Number.isFinite(mq) ? `${mq} mq` : 'mq non dichiarati');

  // --- Hard: clima di luglio ≥ 5 °C sotto il quartiere Savena ---
  // Valutato da core/clima-colli.mjs (ERA5-Land) sulle coordinate dell'immobile
  // e timbrato in ad.clima PRIMA della profilatura. ok === null → non
  // valutabile (coordinate assenti o Open-Meteo irraggiungibile): non esclude
  // l'annuncio dalla vista, ma non può entrare nei "Selezionato".
  // Con una soglia diversa dal default il verdetto si ricalcola dal deltaMax.
  const clima = ad.clima || null;
  const climaOk = clima
    ? (Number.isFinite(Number(clima.deltaMax))
      ? Number(clima.deltaMax) >= Number(climaDeltaMin)
      : clima.ok)
    : null;
  out.hard.push({
    label: `Clima: luglio ≥ ${climaDeltaMin} °C sotto Savena`,
    tipo: 'hard',
    ok: climaOk === true,
    na: climaOk === null || climaOk === undefined,
    evidenza: climaOk === true || climaOk === false
      ? clima.motivazione
      : (clima ? clima.motivazione : 'criterio non calcolato (serve il geocoding)'),
  });
  if (climaOk !== true) out.manca.push(`clima luglio (-${climaDeltaMin} °C vs Savena)`);

  // --- Hard: quota ≥ 600 m s.l.m. (D24) ---
  // Valutato da core/quota-colli.mjs (OpenTopoData srtm30m, fallback
  // open-elevation) sulle coordinate dell'immobile e timbrato in ad.quota
  // PRIMA della profilatura. Stesso contratto fail-open del clima:
  // ok === null → non valutabile, non esclude ma impedisce 'Selezionato'.
  const quota = ad.quota || null;
  const quotaOk = quota
    ? (Number.isFinite(Number(quota.elev)) ? Number(quota.elev) >= Number(quotaMin) : quota.ok)
    : null;
  out.hard.push({
    label: `Quota ≥ ${quotaMin} m s.l.m.`,
    tipo: 'hard',
    ok: quotaOk === true,
    na: quotaOk === null || quotaOk === undefined,
    evidenza: quotaOk === true || quotaOk === false
      ? quota.motivazione
      : (quota ? quota.motivazione : 'criterio non calcolato (serve il geocoding)'),
  });
  if (quotaOk !== true) out.manca.push(`quota ≥ ${quotaMin} m`);

  const hardTot = out.hard.length;
  const hardOk = out.hard.filter((c) => c.ok).length;
  const hardNa = out.hard.filter((c) => c.na).length;

  // --- Soft: bonus di punteggio ---
  let score = 0;
  const lat = Number(ad.lat), lon = Number(ad.lon);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);

  if (hasCoords) {
    const st = nearestStazioneColli(lat, lon);
    const ferOk = Boolean(st) && st.km <= BONUS.ferrovia.maxKm;
    add(`Ferrovia ≤ ${BONUS.ferrovia.maxKm} km`, 'soft', ferOk, st ? `${st.name} a ${st.km.toFixed(1)} km` : 'stazioni non verificate');
    if (ferOk) score += BONUS.ferrovia.punti;

    const centro = nearestCenterColli(lat, lon);
    const rank = ad.poi?.rank;
    const centriOk = Number.isFinite(rank) ? rank >= minPoi : Boolean(centro) && centro.km <= 5;
    add('Centri vitali vicini', 'soft', centriOk, Number.isFinite(rank) ? `rank POI ${rank}` : (centro ? `${centro.name} a ${centro.km.toFixed(1)} km` : 'n/d'));
    if (centriOk) score += BONUS.centriVitali.punti;
  } else {
    add('Ferrovia ≤ 10 km', 'soft', false, 'coordinate non disponibili');
    add('Centri vitali vicini', 'soft', false, 'coordinate non disponibili');
  }

  const mTrek = t.match(/\b(trekking|sentier|escursion|cammino|via degli dei|park|parco naturale|area naturale|oasi|panoramic|vista (?:sui|sulle)? (?:colli|monti|valli|appennino)|scorcio|belvedere)\b/i);
  add('Trekking / scorci naturalistici', 'soft', Boolean(mTrek),
    mTrek ? t.slice(Math.max(0, mTrek.index - 50), mTrek.index + 70).replace(/\s+/g, ' ').trim() : '');
  if (mTrek) score += BONUS.trekking.punti;

  const sottoTarget = Number.isFinite(prezzo) && prezzo > 0 && prezzo <= prezzoTarget;
  add(`Prezzo ≤ ${prezzoTarget.toLocaleString('it-IT')} € (target)`, 'soft', sottoTarget,
    Number.isFinite(prezzo) ? `${prezzo.toLocaleString('it-IT')} €` : 'prezzo assente');
  if (sottoTarget) score += BONUS.prezzoSottoTarget.punti;

  // --- Esito ---
  const softOk = out.soft.filter((c) => c.ok).length;
  const criteriSoddisfatti = hardOk + softOk;
  const criteriTotali = hardTot + out.soft.length;
  let esito, motivazione;
  if (hardOk === hardTot) {
    esito = 'Selezionato';
    motivazione = 'Tutti i criteri hard soddisfatti';
  } else if (hardOk + hardNa === hardTot && hardNa > 0) {
    // Tutti gli hard valutabili passano, ma il clima non è calcolabile
    // (coordinate assenti / API giù): non è un "Selezionato", resta in vista
    // come quasi idoneo con la motivazione esplicita (fail-open D2).
    esito = 'Quasi idoneo';
    motivazione = `Tutti i criteri verificabili soddisfatti; non valutabile: ${out.manca.join(', ')}`;
  } else if (hardOk >= Math.max(5, hardTot - 3 - hardNa)) {
    esito = 'Quasi idoneo';
    motivazione = `Mancano: ${out.manca.join(', ')}`;
  } else {
    esito = 'Escluso';
    motivazione = `Mancano ${out.manca.length} criteri hard: ${out.manca.join(', ')}`;
  }
  // Quasi-idonei: priorità a chi ha più hard; a parità, più bonus soft.
  const quasiRank = esito === 'Quasi idoneo' ? hardOk * 100 + softOk * 10 + Math.min(score, 99) : null;

  return {
    esitoColli: esito,
    motivazioneColli: motivazione,
    colli: {
      criteriSoddisfatti, criteriTotali, hardOk, hardTot, hardNa, score,
      criteri: [...out.hard, ...out.soft],
      manca: out.manca,
      quasiRank,
    },
  };
}
