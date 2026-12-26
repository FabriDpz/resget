// ---------------------------------------------------------------------------
// VALUTATORE UNICO dei profili BIG/SMA/MIC — contratto riusabile in raccolta,
// replay e build. NON duplica regole: delega ad applyFilters/applyProfiles
// (core/filters.mjs, fonte normativa) e aggiunge la vista per-stadio richiesta
// dal refactoring: esiti per profilo + ragioni accertate (ID catalogo) +
// fatti ancora utili. Stesso input, stessa policy ⇒ stesso risultato (puro).
//
// Stadi (ordine del flusso reale):
//   'card'      — dati della card (prezzo/mq/locali/titolo); descrizione corta
//   'dettaglio' — scheda completa (testo, camere, piano, stato)
//   'enrich'    — coordinate + POI disponibili
//   'build'     — registri AI/vision applicati, dati cached completi
//
// Le 4+1 situazioni operative per criterio:
//   - incompatibilità provata  → reasonCodes del profilo (esclude SOLO quel profilo)
//   - criterio soddisfatto     → nessuna ragione, esito Selezionato
//   - verifica per ambiguità   → reasonCodes 'camere-precedenza' (DA VERIFICARE)
//   - dato in attesa di stadio → fattiRichiesti (NON è un'esclusione accertata:
//     un campo non ancora scaricato non è un'omissione del dettaglio)
//   - scheda non valutabile    → 'scheda-valutabile' (policy fail-closed D2)
// ---------------------------------------------------------------------------

import { applyFilters, PROFILES, detectAffitto } from './filters.mjs';
import { applyColli } from './colli-filters.mjs';
import { applyAbitazione } from './abitazione-filters.mjs';
import { toApplyProfile, ABITAZIONE_FAMILY } from './profiles.mjs';
import { reasonCodes } from './reason-codes.mjs';
import { POLICY_VERSION } from './criteri.mjs';

const STADI = ['card', 'dettaglio', 'enrich', 'build'];

// Fatti che ogni stadio successivo può ancora apportare, con il criterio che
// ne dipende. 'prezzo'/mq possono arrivare già in card: la lista è ciò che
// MANCA sull'annuncio, non ciò che lo stadio teoricamente produce.
// Il ramo lead affitto non ha vincolo di prezzo vendita (canone ≠ prezzo):
// per gli affitti il prezzo mancante non è un fatto in attesa (regola 23/11).
export function fattiRichiesti(ad, stadio, { affitto = false } = {}) {
  const idx = STADI.indexOf(stadio);
  const out = [];
  const descLen = String(ad.descrizione || '').replace(/\s+/g, ' ').trim().length;
  if (idx < STADI.indexOf('dettaglio') && descLen < 25) {
    out.push({ fatto: 'descrizione', criterio: 'scheda-valutabile', stadio: 'dettaglio' });
  }
  if (ad.prezzo == null && !affitto) out.push({ fatto: 'prezzo', criterio: 'prezzo-nota', stadio: 'dettaglio' });
  if (ad.superficieMq == null) out.push({ fatto: 'superficieMq', criterio: 'min-superficie', stadio: 'dettaglio' });
  if (ad.camere == null && ad.camerePlanimetria == null && ad.camereAI == null && ad.locali !== 1) {
    out.push({ fatto: 'camere', criterio: 'camere-precedenza', stadio: idx < STADI.indexOf('build') ? 'dettaglio' : 'build' });
  }
  if (idx < STADI.indexOf('enrich') && (ad.lat == null || ad.lon == null)) {
    out.push({ fatto: 'coordinate', criterio: 'distanza-o-area', stadio: 'enrich' });
  }
  if (idx < STADI.indexOf('enrich') && ad.poi?.rank == null && ad.lat != null) {
    out.push({ fatto: 'poi.rank', criterio: 'poi-rank', stadio: 'enrich' });
  }
  return out;
}

// Esclusioni già certe alla CARD: incompatibilità provata coi soli dati card
// (mq sotto il minimo di ogni profilo, prezzo sopra il tetto più alto,
// tipologia non residenziale dichiarata). NON include ciò che dipende dal
// testo completo: una card troncata non prova la scheda vuota. Usabile per
// saltare dettagli/POI/AI su annunci fuori da OGNI profilo e ramo vendita;
// il chiamante deve comunque preservare i rami secondari (affitti/colli).
export function esclusioniCerteCard(ad, { minSuperficie = PROFILES.mic.minSuperficie, maxPrezzo = PROFILES.big.maxPrezzo } = {}) {
  const motivi = [];
  const mq = ad.superficieMq ?? null;
  const prezzo = ad.prezzo ?? null;
  if (mq != null && mq < minSuperficie) motivi.push('min-superficie');
  if (prezzo != null && prezzo > maxPrezzo) motivi.push('tetto-prezzo');
  // Tutti i profili richiedono residenza: la tipologia dichiarata non
  // residenziale è certa già in card (il testo può solo aggiungere prove).
  if (/ufficio|studio|negozio|capannon|laboratorio|magazzino|deposito|commerciale/i.test(ad.tipologia || '')) motivi.push('non-residenziale');
  return motivi;
}

// valutaProfilo(ad, profilo, opts) → esito di UN profilo di selezione
// (core/profiles.mjs). Unico punto in cui i parametri del profilo entrano nel
// valutatore: nessuna soglia duplicata qui. `maxKm`/`minPoi` passati dal
// chiamante (flag CLI) vincono sul parametro del profilo; assenti = parametro.
// Puro: nessuna I/O. Non modifica la policy (POLICY_VERSION) né i criteri.
export function valutaProfilo(ad, profilo, { maxKm, minPoi, regoleImparate = null } = {}) {
  const apply = toApplyProfile(profilo);
  if (!apply) throw new Error(`tipo profilo sconosciuto: ${profilo?.kind}`);
  const p = profilo.params || {};
  if (profilo.kind === 'colli') {
    const r = applyColli(ad, apply);
    return {
      profilo: profilo.id,
      kind: 'colli',
      esito: r.esitoColli,
      motivazione: r.motivazioneColli,
      colli: r.colli,
    };
  }
  if (apply.family === ABITAZIONE_FAMILY) {
    const r = applyAbitazione(ad, apply);
    return {
      profilo: profilo.id,
      kind: 'vendita',
      esito: r.esitoAbitazione,
      motivazione: r.motivazioneAbitazione,
      reasonCodes: reasonCodes(r.motivazioneAbitazione),
      abitazione: r.abitazione,
    };
  }
  const r = applyFilters(ad, apply, {
    maxKm: maxKm ?? p.maxKm,
    minPoi: minPoi ?? p.minPoi,
    regoleImparate,
  });
  // applyFilters scrive ad.motivazioneFiltro (ramo bilocali): campo transitorio
  // del singolo profilo, va rimosso come fa applyProfiles per non sporcare l'ad.
  const motivoBilocali = ad.motivazioneFiltro;
  delete ad.motivazioneFiltro;
  return {
    profilo: profilo.id,
    kind: 'vendita',
    esito: r.esito,
    motivazione: r.motivazione,
    reasonCodes: r.reasonCodes ?? reasonCodes(r.motivazione),
    convertibile: r.convertibile,
    centroVicino: r.centroVicino,
    distanzaKm: r.distanzaKm,
    ...(motivoBilocali ? { motivoBilocali } : {}),
  };
}

// valuta(fatti, { stadio, maxKm, minPoi, minBedrooms }) → esiti per profilo.
// Puro: nessuna I/O. applyProfiles resta l'API storica (stessi campi, stessi
// valori); valuta aggiunge reasonCodes per profilo, fattiRichiesti e versione.
export function valuta(ad, { stadio = 'build', maxKm = 3, minPoi, minBedrooms = 2, regoleImparate = null } = {}) {
  if (!STADI.includes(stadio)) throw new Error(`stadio ignoto: ${stadio}`);
  const opts = { maxKm, ...(minPoi != null ? { minPoi } : {}), minBedrooms, regoleImparate };
  const big = applyFilters(ad, { ...PROFILES.big, minCamere: minBedrooms }, opts);
  const sma = applyFilters(ad, PROFILES.sma, opts);
  const mic = applyFilters(ad, PROFILES.mic, opts);
  const perProfilo = (label, r) => ({
    profilo: label,
    esito: r.esito,
    motivazione: r.motivazione,
    reasonCodes: r.reasonCodes ?? reasonCodes(r.motivazione),
  });
  return {
    policyVersion: POLICY_VERSION,
    stadio,
    esiti: {
      BIG: perProfilo('BIG', big),
      SMA: perProfilo('SMA', sma),
      MIC: perProfilo('MIC', mic),
    },
    convertibile: big.convertibile,
    centroVicino: big.centroVicino,
    distanzaKm: big.distanzaKm,
    fattiRichiesti: fattiRichiesti(ad, stadio, { affitto: Boolean(detectAffitto(ad)) }),
    // Un vincolo sicuramente violato esclude quel profilo anche se altri
    // criteri sono incerti: già garantito da applyFilters (reasons additive).
  };
}