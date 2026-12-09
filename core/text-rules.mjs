// Regole deterministiche sul TESTO COMPLETO dell'annuncio (requisiti §2).
// Fix 08/12 sera (casi reali segnalati dall'utente):
//   - millecase ceb3bcda: API price=500 ma il testo dice "Richiesta € 500.000,00";
//   - trovit 6790002796206492034: "Si vende la quota di 1/6 della proprietà";
//   - idealista 7253338: sottotetto C/2 venduto come "attico abitabile".
// Modulo PURO (niente IO): consumato da build-site e runner PRIMA dei filtri,
// così le regole girano su tutto il testo senza re-scrape. Fail-closed: una
// violazione accertata nel testo esclude; un dato mancante non inventa nulla.

// --- Prezzo reale dal testo -------------------------------------------------
// Forme italiane: "€ 500.000,00", "500.000 €", "euro 130.000", "Richiesta
// 149.000,00 €". Scarta canoni ("al mese"), €/m², cifre < 10.000 (caparre,
// spese, rendite) e valori > 2.000.000 (fuori scala per questo radar).
const PREZZO_RE = /(?:€|euro\b)\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{4,7}(?:,\d{1,2})?)|(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{4,7})\s*(?:€|euro\b)/gi;

export function prezziNelTesto(ad) {
  const text = `${ad.titolo || ''} ${ad.descrizione || ''}`;
  const out = [];
  for (const m of text.matchAll(PREZZO_RE)) {
    const raw = m[1] || m[2];
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 24);
    if (/^\s*(?:al|\/|per)\s*mese|^\s*\/\s*m|^\s*al\s*mese/i.test(after)) continue; // canone/€/mq
    if (/\/\s*m[²2q]/i.test(m[0]) || /^\s*[²2]/.test(after)) continue;
    const n = Math.round(parseFloat(raw.replace(/\./g, '').replace(',', '.')));
    if (!Number.isFinite(n) || n < 10000 || n > 2000000) continue;
    out.push({ valore: n, evidenza: m[0].trim() });
  }
  return out;
}

// Corregge ad.prezzo se il testo dichiara un prezzo di vendita diverso.
// Vince il testo SOLO con divario forte (>15% e >5.000 €): piccoli scarti sono
// arrotondamenti del portale, non errori. Mai su annunci affitto (il canone
// nel testo non è un prezzo di vendita). Ritorna la correzione o null.
export function correggiPrezzoDaTesto(ad, { isAffitto = false } = {}) {
  if (isAffitto) return null;
  const candidati = prezziNelTesto(ad);
  if (!candidati.length) return null;
  // Se il prezzo del portale compare nel testo, è confermato: niente correzione.
  if (ad.prezzo != null && candidati.some((c) => Math.abs(c.valore - ad.prezzo) / Math.max(c.valore, ad.prezzo) <= 0.02)) return null;
  // Prezzo più citato; a parità il più alto (il prezzo di vendita, non acconti).
  const freq = new Map();
  for (const c of candidati) freq.set(c.valore, (freq.get(c.valore) || 0) + 1);
  const best = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  const ev = candidati.find((c) => c.valore === best).evidenza;
  if (ad.prezzo == null) {
    // Prezzo assente ma dichiarato nel testo: recuperato (la trattativa
    // riservata presunta non si applica più).
    const prima = ad.prezzo;
    ad.prezzo = best;
    ad.prezzoDaTesto = { prima, dopo: best, evidenza: ev };
    return ad.prezzoDaTesto;
  }
  const diff = Math.abs(best - ad.prezzo);
  if (diff / Math.max(best, ad.prezzo) > 0.15 && diff > 5000) {
    const prima = ad.prezzo;
    ad.prezzo = best;
    ad.prezzoDaTesto = { prima, dopo: best, evidenza: ev };
    if (ad.superficieMq) ad.prezzoMq = `${Math.round(best / ad.superficieMq)} €/m²`;
    return ad.prezzoDaTesto;
  }
  return null;
}

// --- Quote parziali / diritti reali ------------------------------------------
// "Si vende la quota di 1/6 della proprietà", "50% della proprietà",
// "diritto di abitazione vitalizio", usufrutto: non è piena proprietà.
export function detectQuotaParziale(ad) {
  const text = `${ad.titolo || ''} ${ad.descrizione || ''} ${ad.altreCaratteristiche || ''}`;
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  for (const s of sentences) {
    if (/agenzia|societ[àa]|franchising|network|permute|ci\s+occupiamo/i.test(s)) continue;
    const quota = s.match(/(?:vendita\s+(?:di\s+)?|si\s+vende\s+|cede(?:si)?\s+|in\s+vendita\s+)(?:la\s+)?quota\s+(?:di\s+)?\d+\s*\/\s*\d+|\bquota\s+(?:di\s+)?\d+\s*\/\s*\d+\s+(?:della\s+)?(?:propriet|immobile)|\b(?:vendita|cede|cessione)\s+(?:del|di)\s+\d{1,2}\s*%\s+(?:della\s+)?(?:propriet|immobile)|\b\d{1,2}\s*%\s+della\s+propriet[àa]\b/i);
    if (quota) return `Quota parziale di proprietà: "${quota[0].trim().slice(0, 100)}" (piena proprietà richiesta)`;
    const diritto = s.match(/\b(?:diritto\s+di\s+abitazione\s+(?:vitalizi[oa]|riservat[oa])|usufrutto\s+(?:vitalizio|riservato)|gravat[oa]\s+dal\s+diritto\s+di\s+abitazione|nudo\s+proprietario\s+rimane)\b/i);
    if (diritto) return `Diritto reale di terzi sull'immobile: "${diritto[0].trim().slice(0, 100)}" (non piena disponibilità)`;
  }
  return '';
}

// --- Abitabilità già in possesso (regola utente 08/12) ------------------------
// L'unità deve essere GIÀ abitabile/agibile: esclude abitabilità negata,
// da ottenere, o uso dichiarato non abitativo (sottotetto/magazzino senza
// cambio d'uso già fatto). Il silenzio NON esclude (D2: quasi nessun annuncio
// la dichiara; le categorie non residenziali le cattura detectNonResidential).
export function detectAbitabilitaNegata(ad) {
  const text = `${ad.titolo || ''} ${ad.descrizione || ''} ${ad.altreCaratteristiche || ''}`;
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  for (const raw of sentences) {
    if (/agenzia|societ[àa]|franchising|network|ci\s+occupiamo|assistiamo/i.test(raw)) continue;
    const contact = raw.match(/maggiori informazioni|per info|contatt\w*/i);
    const s = contact ? raw.slice(0, contact.index) : raw;
    if (!s) continue;
    const neg = s.match(/(?:abitabilit[àa]|agibilit[àa])\s+(?:non\s+(?:presente|posseduta|ottenuta|concessa|rilasciata)|assente|mancante|da\s+(?:ottenere|richiedere|recuperare|acquisire)|priva\s+di)|(?:privo|priva|privi|sprovvist[oa]|non\s+dotat[oa]|senza)\s+(?:di\s+)?(?:abitabilit[àa]|agibilit[àa])|non\s+(?:è\s+)?(?:abitabile|agibile)\b|\bnon\s+costituisce\s+(?:unit[àa]\s+)?abitativ/i);
    if (neg) return `Abitabilità non in possesso: "${neg[0].trim().slice(0, 100)}" (requisito: già abitabile)`;
    // Uso dichiarato non abitativo dell'unità in vendita (sottotetto C/2
    // "attico": idealista 7253338). "ad uso magazzino/deposito/soffitta" come
    // soggetto, non come vano accessorio ("appartamento con soffitta").
    const uso = s.match(/\b(?:appartamento|immobile|unit[àa]|locale|sottotetto|attico|soluzione)\s+ad\s+uso\s+(?:magazzino|deposito|soffitta|solaio|cantina|laboratorio|ufficio|commerciale)\b|\bvendita\s+(?:di\s+)?(?:un\s+)?sottotetto\b|\bsottotetto\s*\(?\s*cat/i);
    if (uso) return `Uso dichiarato non abitativo: "${uso[0].trim().slice(0, 100)}" (abitabilità non in possesso)`;
  }
  return '';
}

// --- Sotto prezzo sospetto: verifica abitabile/commerciale (regola 08/12) -----
// Un prezzo molto sotto il mercato di zona spesso nasconde un non-residenziale
// (A/10, C/2) o un'abitabilità da ottenere. NON è un veto: l'annuncio resta
// dov'è ma viene marcato per la verifica (testo già setacciato dalle regole
// deterministiche; qui si chiede conferma a vision/decision/occhio umano).
export function marcaSottoPrezzo(ad, { isAffitto = false } = {}) {
  if (isAffitto || ad.prezzo == null || !ad.superficieMq || ad.superficieMq < 20) return null;
  const euroMq = ad.prezzo / ad.superficieMq;
  // Soglia per l'area del radar (Bologna mediana ~2400 €/mq, Pianoro ~1400):
  // sotto 1400 €/mq un appartamento "normale" anche a Pianoro è raro. Include
  // il caso segnalato idealista 37331520 (1364 €/mq "da personalizzare").
  if (euroMq >= 1400) return null;
  ad.sottoPrezzoSospetto = {
    euroMq: Math.round(euroMq),
    motivo: 'Prezzo/m² molto sotto mercato: verificare destinazione residenziale e abitabilità (foto + testo + catasto)',
  };
  return ad.sottoPrezzoSospetto;
}

// --- Comune reale dal testo (preposizione + nome, anche abbreviato) ----------
// trovit 1380001796120560836: "a Castel San Pietro" (= Castel San Pietro Terme)
// listato come Bologna. Le forme brevi dei comuni fuori whitelist sono
// aliasizzati; il match richiede una preposizione di luogo e scarta frasi su
// agenzie/sedi/confronti di mercato.
const ALIAS_COMUNI_FUORI = {
  'castel san pietro': 'Castel San Pietro Terme',
  'san giovanni persiceto': 'San Giovanni in Persiceto',
  'san lazzaro': null, // dentro whitelist: mai alias fuori
  "ozzano": "Ozzano dell'Emilia",
  "anzola": "Anzola dell'Emilia",
  "granarolo": "Granarolo dell'Emilia",
  'castel bolognese': 'Castel Bolognese',
};

export function comuneFuoriDaTesto(ad, comuniFuori) {
  const text = `${ad.titolo || ''} ${ad.descrizione || ''}`;
  if (!text.trim()) return '';
  const NON_LUOGO = /\b(?:agenzia|sede|ufficio|filiale|studio|rispetto|media|prezzi|mercato|confronto|come|distanza|km\s+da)\b/i;
  const nomi = [];
  for (const c of comuniFuori) {
    nomi.push({ re: c, name: c });
    const low = c.toLowerCase();
    for (const [alias, full] of Object.entries(ALIAS_COMUNI_FUORI)) {
      if (full && full.toLowerCase() === low) nomi.push({ re: alias, name: c });
    }
  }
  for (const raw of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (NON_LUOGO.test(raw)) continue;
    for (const { re, name } of nomi) {
      const esc = re.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${esc}\\b`, 'i').test(String(ad.comune || ''))) continue;
      const m = raw.match(new RegExp(`(?:\\ba|\\bnel(?:\\s+comune\\s+di)?|\\bin(?:\\s+comune\\s+di)?|\\bcomune\\s+di|\\bpresso|\\bvendita\\s+a)\\s+${esc}\\b`, 'i'));
      if (m) return name;
    }
  }
  return '';
}
