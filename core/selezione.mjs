// ---------------------------------------------------------------------------
// SELEZIONE PROGRESSIVA (incremento C): un'uscita CERTA da ogni ramo vendita
// permette di saltare i costi successivi (geocode Nominatim, POI) per QUEL
// candidato. Non è un nuovo criterio: è l'ordine di esecuzione del §5 del
// refactoring. Vincoli:
//  - l'esclusione deve essere PROVATA da un fatto già presente (prezzo/mq/
//    testo), mai da un'assenza: i dati mancanti seguono la policy del criterio;
//  - il ramo lead affitto (privato) non ha tetto di prezzo → un affitto
//    rilevabile dal testo NON è mai un'uscita certa;
//  - il ramo colli ha criteri propri → la funzione non si applica (COLLI);
//  - gli annunci restano nel JSON con l'esito calcolato (tracciabilità e
//    vista GLOBAL invariate): si saltano solo le chiamate esterne.
// ---------------------------------------------------------------------------
import { detectAffitto } from './filters.mjs';

// Ragioni di esclusione PROVATE da fatti già raccolti. Escluse volutamente:
// 'Coordinate non disponibili' e 'Rank POI insufficiente' (dipendono
// dall'enrich che stiamo per saltare), 'Camere non documentate'/discordanti
// (verifica aperta: il testo d'origine può documentarle), 'Bilocale non
// convertibile' (il backfill può provare la convertibilità). Il prezzo-nota
// CONTA come certo: la policy vigente (regola utente 22/11) esclude trattativa
// riservata/prezzo assente a prescindere da ogni arricchimento geo, e il
// testo completo è già stato raccolto al dettaglio.
const RAGIONI_CERT = /^(Prezzo > |Superficie \d|Tipologia non residenziale|Uso non residenziale|Uso dichiarato non|Comune non ammesso|Comune reale |Zona esclusa|Località esclusa|Seminterrato|Nuda propriet|Quota|Usufrutto|Abitabilit|Da demolire|Stato: |Asta giudiziaria|Cessione di attivit|Locale commerciale|Residenza non consentita|Residenziale solo ipotetico|Spazio grezzo|Bilocale solo ipotetico|Immobile all'estero|Fuori provincia|Provincia [A-Z]{2}|Trattativa riservata|Prezzo non dichiarato|MIC: \d+ camere|Camere da letto: |Monolocale: nessuna camera separata|Monolocale: minimo )/;

// ad profilato (esito/esitoSma/esitoMic presenti) → { certa, motivi }.
// certa = ogni profilo vendita ha ALMENO UNA ragione provata da un fatto già
// presente. Un vincolo sicuramente violato esclude quel profilo anche se un
// altro criterio è incerto (§4): 'Coordinate non disponibili' accanto a
// 'Prezzo > tetto' non riapre nulla — il geocode non può abbassare il prezzo.
export function uscitaCertaVendita(ad) {
  if (!ad || ad.esito == null) return { certa: false, motivi: [] };
  // Affitto (anche solo rilevabile dal testo): il ramo lead privato resta
  // aperto, il tetto vendita non si applica al canone → mai uscita certa qui.
  if (detectAffitto(ad)) return { certa: false, motivi: [] };
  const tuttiEsclusi = ad.esito === 'Escluso' && ad.esitoSma === 'Escluso' && ad.esitoMic === 'Escluso';
  if (!tuttiEsclusi) return { certa: false, motivi: [] };
  const provati = [];
  for (const m of [ad.motivazione, ad.motivazioneSma, ad.motivazioneMic]) {
    const parti = String(m || '').split('; ').filter(Boolean);
    const prova = parti.find((p) => RAGIONI_CERT.test(p));
    if (!prova) return { certa: false, motivi: [] };
    provati.push(prova);
  }
  return { certa: true, motivi: [...new Set(provati)] };
}

// Partizione per l'enrich: chi ha ancora un esito possibile (o un ramo lead)
// riceve geocode+POI; gli altri restano nel JSON così come sono, con il
// contatore ad.enrichSaltato (motivazioni) per il bilancio del run.
export function splitPerEnrich(ads) {
  const daArricchire = [];
  const saltati = [];
  for (const ad of ads) {
    const u = uscitaCertaVendita(ad);
    if (u.certa) { ad.enrichSaltato = { motivi: u.motivi }; saltati.push(ad); }
    else daArricchire.push(ad);
  }
  return { daArricchire, saltati };
}