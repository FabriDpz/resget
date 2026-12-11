// Motivi di scarto con categoria (D28). Un motivo è utile all'affinamento del
// filtro solo se dice PERCHÉ l'annuncio non va: "prezzo alto" non è
// affinabile (dipende dall'annuncio, non dalla regola), "zona sbagliata" sì.
// Modulo PURO: nessun DOM, nessun fs — la persistenza sta nel chiamante.
// Lo usano il sito (via core/motivi-scarto-core.js), la pagina agente
// (core/crm-page.mjs) e lo script di raccolta (scripts/motivi-scarto.mjs).

// id = valore salvato (stabile, mai rinominare); label = testo nei bottoni.
export const CATEGORIE = [
  { id: 'zona', label: 'Zona sbagliata', aiuta: true, hint: 'il comune dichiarato non è la posizione reale' },
  { id: 'indirizzo', label: 'Indirizzo/zona da verificare', aiuta: true, hint: 'via o quartiere che il filtro non conosce' },
  { id: 'stato', label: 'Condizioni peggiori del dichiarato', aiuta: true, hint: 'l’annuncio sembrava ristrutturato e non lo è' },
  { id: 'piano', label: 'Piano/ascensore', aiuta: true, hint: 'piano alto senza ascensore, seminterrato' },
  { id: 'tipo', label: 'Tipologia non adatta', aiuta: true, hint: 'non è un residenziale flip: nuda proprietà, locato, asta' },
  { id: 'vincoli', label: 'Vincoli/abusi', aiuta: true, hint: 'abusi edilizi, vincolo paesaggistico, sanatorie' },
  { id: 'dati', label: 'Dati annuncio errati', aiuta: true, hint: 'superficie, camere o classe energetica sbagliate' },
  { id: 'duplicato', label: 'Duplicato/già visto', aiuta: true, hint: 'stesso immobile su un altro portale o già valutato' },
  { id: 'contatto', label: 'Agenzia/contatto da evitare', aiuta: true, hint: 'agenzia già in trattativa o poco affidabile' },
  { id: 'prezzo', label: 'Prezzo non conveniente', aiuta: false, hint: 'convenienza: non affina il filtro, resta come memoria' },
  { id: 'altro', label: 'Altro', aiuta: true, hint: 'spiega nel testo libero' },
];

export const CATEGORIA_DEFAULT = 'altro';
const BY_ID = new Map(CATEGORIE.map((c) => [c.id, c]));

// Categoria valida? Mai throw: input sconosciuto → null.
export function categoriaValida(id) {
  return BY_ID.has(String(id || '')) ? String(id) : null;
}

export function categoriaInfo(id) {
  return BY_ID.get(String(id || '')) || null;
}

export function categoriaLabel(id) {
  const c = categoriaInfo(id);
  return c ? c.label : '';
}

// La categoria dice qualcosa sul filtro? Falso per prezzo (convenienza) e per
// nessuna categoria: un motivo senza categoria non è affinabile.
export function aiutaFiltro(id) {
  const c = categoriaInfo(id);
  return Boolean(c && c.aiuta);
}

// Normalizza le categorie di una risposta: array (multi-select, ordine
// preservato, senza duplicati e senza id ignoti) oppure stringa singola.
export function normalizzaCategorie(raw) {
  const list = Array.isArray(raw) ? raw : raw == null || raw === '' ? [] : String(raw).split(/[,;\s]+/);
  const out = [];
  for (const v of list) {
    const id = categoriaValida(v);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

// Un motivo partecipa all'affinamento solo se ha testo sufficiente E almeno
// una categoria che aiuta. Il testo minimo evita "ok", "no", "-".
export const MIN_TESTO_AFFINABILE = 12;

export function motivoAffinabile({ categorie, testo } = {}) {
  const cats = normalizzaCategorie(categorie).filter(aiutaFiltro);
  const t = String(testo || '').trim();
  return cats.length > 0 && t.length >= MIN_TESTO_AFFINABILE;
}

// Conteggio per categoria sui contributi affinabili: { zona: 3, piano: 1 }.
// Gli scarti senza testo o senza categoria utile restano fuori dal conteggio
// (ma restano nel registro: la memoria dell'annuncio non si perde).
export function contaPerAffinamento(voci) {
  const out = {};
  for (const c of CATEGORIE) out[c.id] = { label: c.label, aiuta: c.aiuta, totale: 0, affinabili: 0 };
  for (const v of voci || []) {
    const cats = normalizzaCategorie(v?.categorie);
    const ok = motivoAffinabile({ categorie: cats, testo: v?.testo });
    for (const id of cats) {
      out[id].totale += 1;
        // La convenienza non affina MAI, nemmeno se lo stesso motivo porta anche
        // una categoria utile: altrimenti "prezzo" salirebbe in classifica solo
        // perché qualcuno ha selezionato anche "zona".
        if (ok && out[id].aiuta) out[id].affinabili += 1;
    }
  }
  return out;
}

// Righe ordinate per numero di contributi affinabili: è la lista che si legge
// quando si decide quale regola del filtro rivedere.
export function classificaAffinamento(voci) {
  const conta = contaPerAffinamento(voci);
  return Object.entries(conta)
    .map(([id, v]) => ({ id, ...v }))
    .sort((a, b) => b.affinabili - a.affinabili || b.totale - a.totale || a.label.localeCompare(b.label, 'it'));
}

// Nota libera dell'agente → categorie dedotte dal testo (parole chiave).
// Serve a dare una categoria anche ai commenti scritti a mano: senza questo,
// l'affinamento vedrebbe solo gli scarti fatti con i chip.
const PAROLE = {
  zona: /zona|quartiere|comune|fuori (?:radar|zona)|vicenza|fuori bologna|periferia|paese|frazione/i,
  indirizzo: /\bvia\b|viale|piazza|indirizzo|mappa|posizione reale|street ?view/i,
  stato: /ristruttur|da rifare|bagno|impiant|tetto|facciata|umidit|salute|condizioni|demolir|nuovo/i,
  piano: /piano|ascensore|seminterrat|interrato|soffitta|attico|scala/i,
  tipo: /nuda propriet|locat|affitt|asta|magazzino|ufficio|garage|box|terreno|cielo|multipropriet/i,
  vincoli: /vincolo|paesaggist|abuso|sanatoria|condono|agibilit|certificat|urbanist/i,
  dati: /metri|mq|superficie|camere|locale|classe energ|ape|dati|scheda|foto/i,
  duplicato: /gi[àa] vist|duplicat|stesso immobile|ripetut/i,
  contatto: /agenzia|contatto|telefon|non risponde|trattativ|esclusiv/i,
  prezzo: /prezzo|troppo caro|caro|costa|budget|convenien|rendiment|roi/i,
};

export function categorieDaTesto(testo) {
  const t = String(testo || '');
  const out = [];
  for (const [id, re] of Object.entries(PAROLE)) if (re.test(t)) out.push(id);
  return out;
}