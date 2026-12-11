// TASK VISION ESTESI del radar (vendita E affitto): definizioni dichiarative
// dei campi da estrarre dalle foto con un modello vision Ollama locale.
// L'orchestrator notturno (main thread) consuma queste API: per ogni task usa
// selectMedia per scegliere le immagini, aiVisionJson(cfg, system, userText(ad),
// urls, {maxImages}) per la chiamata, validate(data) per il controllo fail-closed
// e visionCacheKey per la cache. L'applicazione agli annunci è in vision-apply.mjs.
//
// CANCELLO RENDERING: il task `rendering` va eseguito per primo sulle stesse
// foto degli altri task. Se rendering=true con confidence >= minConfidence,
// gli esiti di stato/camere/dotazioni su quelle foto sono INAFFIDABILI e non
// vanno applicati (lo gestisce l'orchestrator/applyVisionRegistry); `qualita`
// si applica comunque, `pdf-brochure` non dipende dalle foto.
//
// selectMedia(ad, media): media è una lista opzionale [{url, caption, tipo}]
// ('foto'|'planimetria'|'pdf'); se assente si deriva dallo schema dell'annuncio
// (planimetrie/planimetriaUrl + fotoLista/foto). Ritorna URL http(s)/file:// distinti.

// file:// = immagini dell'archivio media locale (processing notturno).
const isHttp = (u) => typeof u === 'string' && /^(https?:\/\/|file:\/\/)/i.test(u);
// Loghi/icone (idealista: logo-default-no-margin.svg catturato dai selettori
// img generici): nessun modello vision li accetta → HTTP 400. Filtro anche
// nel fallback sugli URL dell'annuncio, non solo nell'archivio media.
// /blur/ è il CDN idealista (WEB_DETAIL-XL-L): le planimetrie passano di lì e
// sono immagini vere (859752991.jpg, 56 KB). Il filtro scartava la planimetria
// di idealista 37536422 → camere mai rieseguite (fix 11/12). I loghi restano
// esclusi dagli altri token (svg, logo, default-no-margin, profilephotos).
const isUnusable = (u) => /\.(svg|ico)(?:[?#]|$)/i.test(String(u)) || /logo|icon|placeholder|default-no-margin|profilephotos/i.test(String(u));
const PLAN_RE = /planimetr|floor\s*plan|\bpianta\b/i;

function mediaLista(ad, media) {
  let list;
  if (Array.isArray(media) && media.length) {
    list = media;
  } else {
    const plan = (Array.isArray(ad.planimetrie) ? ad.planimetrie : [])
      .map((p) => ({ url: p?.url, caption: p?.caption || '', tipo: 'planimetria' }));
    if (ad.planimetriaUrl) plan.push({ url: ad.planimetriaUrl, caption: '', tipo: 'planimetria' });
    const fotos = [...(Array.isArray(ad.fotoLista) ? ad.fotoLista : []), ad.foto]
      .map((u) => ({ url: u, caption: '', tipo: 'foto' }));
    list = [...plan, ...fotos];
  }
  const seen = new Set();
  return list.filter((m) => {
    if (!m || !isHttp(m.url) || isUnusable(m.url) || seen.has(m.url)) return false;
    seen.add(m.url);
    return true;
  });
}

const isPlanimetria = (m) => m.tipo === 'planimetria' || PLAN_RE.test(`${m.caption || ''} ${m.url || ''}`);
const urls = (list, max) => list.slice(0, max).map((m) => m.url);
const soleFoto = (ad, media) => mediaLista(ad, media).filter((m) => !isPlanimetria(m));

// Validatori condivisi: ogni esito deve avere confidence 0-1 ed evidenza testuale.
const baseValid = (d) => Boolean(d) && typeof d === 'object' && !Array.isArray(d)
  && typeof d.confidence === 'number' && Number.isFinite(d.confidence)
  && d.confidence >= 0 && d.confidence <= 1
  && typeof d.evidenza === 'string';
const boolOrNull = (v) => v === null || typeof v === 'boolean';
const numOrNull = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
const strOrNull = (v) => v === null || typeof v === 'string';
const intOrNull = (v, max) => v === null || (Number.isInteger(v) && v >= 0 && v <= max);

const STATI_VISION = ['da ristrutturare', 'datato', 'buono', 'ristrutturato', 'nuovo'];
const DOTAZIONI_CAMPI = ['balcone', 'terrazzo', 'cantina', 'boxAuto', 'cucinaAbitabile', 'doppiVetri'];

const contesto = (ad) => `Annuncio: ${ad.tipologia || 'immobile'} a ${ad.comune || '?'}`
  + ` (${ad.superficieMq ?? '?'} m², locali ${ad.locali ?? '?'}). Giudica SOLO dalle immagini allegate.`;

export const VISION_TASKS = [
  {
    id: 'rendering',
    maxImages: 3,
    system: 'Sei un analista immobiliare. Distingui FOTO AUTENTICHE da RENDERING/immagini generate al computer o foto stock. Indizi di rendering: luce perfetta e uniforme, arredi virtuali, assenza totale di imperfezioni o oggetti personali, watermark, prospettive impossibili. Indizi di foto stock: watermark di agenzie/banche immagini, persone in posa da modello. Rispondi SOLO JSON: {"rendering": true|false|null, "confidence": 0.0-1.0, "evidenza": "<max 15 parole su cosa si vede>"}. rendering=null se le immagini non permettono di decidere. NON dedurre dal testo o dal prezzo.',
    userText: (ad) => `${contesto(ad)} Le foto sono autentiche o rendering/immagini generate/stock?`,
    // Prime 3 foto, MAI planimetrie.
    selectMedia: (ad, media) => urls(soleFoto(ad, media), 3),
    validate: (d) => baseValid(d) && boolOrNull(d.rendering),
    applyHint: 'CANCELLO: se rendering=true con confidence >= minConfidence, gli esiti di stato/camere/dotazioni sulle stesse foto vanno marcati inaffidabili e NON applicati (visionSospetto=true). qualita si applica comunque.',
  },
  {
    id: 'stato',
    maxImages: 4,
    system: 'Sei un analista immobiliare. Dalle foto INTERNE giudica lo stato reale dell\'immobile. Rispondi SOLO JSON: {"stato": "da ristrutturare"|"datato"|"buono"|"ristrutturato"|"nuovo"|null, "confidence": 0.0-1.0, "evidenza": "<max 15 parole su cosa si vede>"}. da ristrutturare=muri/impianti/finiture compromessi, lavori necessari; datato=finiture anni \'60-\'80 ma abitabile; buono=ordinario manutenuto; ristrutturato=finiture recenti; nuovo=mai abitato/prima consegna. stato=null se vedi solo esterni o rendering. NON dedurre dal prezzo o dal testo.',
    userText: (ad) => `${contesto(ad)} Che stato reale mostrano le foto interne?`,
    // Fino a 4 foto interne: escludi planimetrie per caption/url.
    selectMedia: (ad, media) => urls(soleFoto(ad, media), 4),
    validate: (d) => baseValid(d) && (d.stato === null || STATI_VISION.includes(d.stato)),
    applyHint: 'Campo nuovo ad.statoVision; ad.stato del portale si riempie solo se vuoto e confidence >= 0.8 (fonteStato). Se diverge con conf >= 0.8 → statoVision.discrepanza, mai sovrascrittura.',
  },
  {
    id: 'camere',
    maxImages: 4,
    system: 'Sei un analista immobiliare. Conta le CAMERE DA LETTO visibili nella planimetria (fonte preferita) o nelle foto. Distingui le camere da letto da bagni, cucina e soggiorno: quelli NON sono camere. Una camera matrimoniale conta 1, una doppia con due letti singoli conta 1. Rispondi SOLO JSON: {"camere": <intero 0-10>|null, "fonte": "planimetria"|"foto"|null, "confidence": 0.0-1.0, "evidenza": "<max 15 parole su cosa si vede>"}. camere=null se non distinguibili; indica in fonte da dove hai contato. NON dedurre dai locali dichiarati nel testo. IMPORTANTE: le foto mostrano quasi sempre solo UNA PARTE dell\'immobile: se vedi 1 camera ma le foto non coprono tutte le stanze, il conteggio è PARZIALE — scrivilo nell\'evidenza ("1 visibile, conteggio parziale") e usa confidence <= 0.6. camere=0 SOLO se una planimetria completa mostra zero camere da letto, MAI dalle sole foto (una camera non fotografata non è una camera assente).',
    userText: (ad) => `${contesto(ad)} Quante camere da letto si contano dalla planimetria o dalle foto?`,
    // Planimetrie se presenti (max 2), altrimenti 4 foto.
    selectMedia: (ad, media) => {
      const list = mediaLista(ad, media);
      const plan = list.filter(isPlanimetria);
      return plan.length ? urls(plan, 2) : urls(list.filter((m) => !isPlanimetria(m)), 4);
    },
    validate: (d) => baseValid(d) && intOrNull(d.camere, 10)
      && (d.fonte === null || d.fonte === 'planimetria' || d.fonte === 'foto'),
    applyHint: 'Campo nuovo ad.camereVision; camerePlanimetria si riempie SOLO con fonte=planimetria, conf >= 0.8 e tutti i campi camere null. Da foto: mai camerePlanimetria (la planimetria è la fonte forte).',
  },
  {
    id: 'dotazioni',
    maxImages: 4,
    system: 'Sei un analista immobiliare. Elenca SOLO gli elementi che VEDI nelle foto. Rispondi SOLO JSON: {"balcone": true|false|null, "terrazzo": true|false|null, "cantina": true|false|null, "boxAuto": true|false|null, "cucinaAbitabile": true|false|null, "doppiVetri": true|false|null, "confidence": 0.0-1.0, "evidenza": "<max 15 parole su cosa si vede>"}. Ogni campo: true se visibile, false se la foto mostra chiaramente la sua assenza, null se non valutabile dalle immagini. cucinaAbitabile=true solo se la cucina è una stanza con spazio per un tavolo. confidence globale sul set. NON dedurre dal testo.',
    userText: (ad) => `${contesto(ad)} Quali dotazioni sono visibili nelle foto?`,
    selectMedia: (ad, media) => urls(soleFoto(ad, media), 4),
    validate: (d) => baseValid(d) && DOTAZIONI_CAMPI.every((k) => boolOrNull(d[k])),
    applyHint: 'Riempie SOLO campi schema vuoti (\'\' o null) con \'Sì\'/\'No\' a conf >= 0.7, tracciati in ad.dotazioniVision. Mai sovrascrittura; divergenze col portale a conf >= 0.8 → dotazioniVision.discrepanze. boxAuto/doppiVetri: nessun campo schema, restano in dotazioniVision.',
  },
  {
    id: 'qualita',
    maxImages: 4,
    system: 'Sei un analista immobiliare. Valuta la QUALITÀ DELL\'ANNUNCIO dal set di immagini che vedi. Rispondi SOLO JSON: {"nFoto": "poche"|"adeguate"|"molte"|null, "soloEsterni": true|false|null, "fotoBuie": true|false|null, "confidence": 0.0-1.0, "evidenza": "<max 15 parole su cosa si vede>"}. nFoto: "poche" se vedi 2 immagini o meno, "adeguate" per 3-6, "molte" per 7+; null se non valutabile. soloEsterni=true se nessuna foto mostra interni. fotoBuie=true se le foto sono sottoesposte o poco leggibili. NON giudicare l\'immobile, solo il corredo fotografico.',
    userText: (ad) => `${contesto(ad)} Com'è il corredo fotografico dell'annuncio?`,
    selectMedia: (ad, media) => urls(soleFoto(ad, media), 4),
    validate: (d) => baseValid(d)
      && (d.nFoto === null || d.nFoto === 'poche' || d.nFoto === 'adeguate' || d.nFoto === 'molte')
      && boolOrNull(d.soloEsterni) && boolOrNull(d.fotoBuie),
    applyHint: 'Campo nuovo ad.visionQualita (esito + confidence). Si applica ANCHE quando il cancello rendering è attivo.',
  },
  {
    id: 'pdf-brochure',
    maxImages: 4,
    system: 'Sei un analista immobiliare. Le immagini allegate sono pagine di una BROCHURE PDF dell\'annuncio. Estrai i dati strutturati dichiarati nel documento. Rispondi SOLO JSON: {"prezzo": <numero>|null, "mq": <numero>|null, "locali": <numero>|null, "camere": <numero>|null, "piano": "<stringa>"|null, "indirizzo": "<stringa>"|null, "confidence": 0.0-1.0, "evidenza": "<max 15 parole su cosa si legge>"}. prezzo in euro senza simboli; mq commerciali; camere = camere da letto, non locali. Ogni campo null se non leggibile o assente. NON inventare valori.',
    userText: (ad) => `${contesto(ad)} Estrai i dati dichiarati nelle pagine della brochure allegate.`,
    // Media PDF gestito dall'orchestrator (converte le pagine in immagini).
    selectMedia: () => [],
    validate: (d) => baseValid(d)
      && numOrNull(d.prezzo) && numOrNull(d.mq) && numOrNull(d.locali) && numOrNull(d.camere)
      && strOrNull(d.piano) && strOrNull(d.indirizzo),
    applyHint: 'ad.visionPdf = esito (campi null ignorati): la brochure è evidenza, i campi strutturati del portale vincono. Unica eccezione: prezzo del portale null e conf >= 0.8 → ad.prezzoVision (campo nuovo, mai ad.prezzo).',
  },
];