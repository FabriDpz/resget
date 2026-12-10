// ---------------------------------------------------------------------------
// Configurazione V3-Zone — importata da Radar_Flip_Zone_2026-12.json (10/12/2026).
// Modello economico per il flip MIC/SMA/BIG dentro RENO: basi €/m² per zona,
// fattori di taglia, tetti d'offerta completi/parziali, stress test.
// Decisioni utente 10/12/2026:
// - Le zone fuori radar (Colli, valle dello Zena…) RESTANO escluse: qui sono
//   importate ma marcate `attiva: false` (nessun annuncio vi viene instradato).
// - I tetti di prezzo richiesto dei profili (BIG 160k / SMA 150k / MIC 130k)
//   restano quelli di core/filters.mjs: i cap_feed qui sono SOLO finestre di
//   scansione/calcolo dinamico, non sostituiscono i tetti.
// - base_modello vince come stima iniziale; i comparabili omogenei verificati
//   (≥3) la SOSTITUISCONO (vedi core/flip.mjs). Gli override manuali di
//   flip-config.mjs restano per la sola vecchia stima netta RENO.
// ---------------------------------------------------------------------------

export const ZONE_CONFIG_VERSIONE = '2026-12-10';

// Parametri economici del JSON (parametri + calcolo.cap_offerta).
export const VZONE_PARAMS = {
  roiObiettivo: 0.12,          // ante imposte, su costo totale
  scontoUscita: 0.05,          // applicato UNA volta ai prezzi richiesti
  agenziaVendita: 0.0366,      // commissione di vendita sul prezzo di rivendita (IVA incl.)
  acquistoProxy: 0.08,         // accantonamento imposte + mediazione d'acquisto
  costiFissi: 3000 + 3000 + 2500, // notaio + tecnico + possesso 6 mesi = 8500
  possessoSeiMesi: 2500,
  lavoriMqCompleti: 950,
  lavoriMqParziali: 550,
  imprevistiLavori: 0.10,
  scontoIngressoScansione: 0.06, // solo per ampliare la ricerca, non per offrire
  stress: { exit: -0.10, lavori: 0.20, mesiPossessoExtra: 6 },
};

// Taglie: MIC = monolocale (0 camere), SMA = 1 camera, BIG = 2 camere.
// mq_tipici sono riferimento per la scansione: il calcolo usa i mq REALI.
export const VZONE_TAGLI = {
  MIC: { camere: 0, mqRif: 35, mqTipici: [28, 45], fattoreTaglia: 1.12 },
  SMA: { camere: 1, mqRif: 55, mqTipici: [42, 70], fattoreTaglia: 1.06 },
  BIG: { camere: 2, mqRif: 80, mqTipici: [60, 100], fattoreTaglia: 1.0 },
};

// Zone del JSON. `attiva: false` = fuori perimetro radar (esclusioni storiche
// di core/geo.mjs: Colli bolognesi). `affidabilita` dal JSON (media/bassa).
// Le fasce tabellari del JSON sono scenari su mq convenzionali: qui si conserva
// solo base_modello, il calcolo è dinamico sui mq reali (VZONE_PARAMS).
export const VZONE_ZONE = [
  { id: 'BO_castiglione_tribunale', comune: 'Bologna', zona: 'Castiglione - Tribunale', baseMq: 5195, affidabilita: 'media', attiva: true },
  { id: 'BO_centro_storico', comune: 'Bologna', zona: 'Centro Storico', baseMq: 4896, affidabilita: 'media', attiva: true },
  { id: 'BO_irnerio', comune: 'Bologna', zona: 'Irnerio', baseMq: 4167, affidabilita: 'media', attiva: true },
  { id: 'BO_marconi', comune: 'Bologna', zona: 'Marconi', baseMq: 3933, affidabilita: 'media', attiva: true },
  { id: 'BO_san_felice', comune: 'Bologna', zona: 'San Felice', baseMq: 4360, affidabilita: 'media', attiva: true },
  { id: 'BO_san_vitale_dentro_porta', comune: 'Bologna', zona: 'San Vitale dentro porta', baseMq: 4035, affidabilita: 'bassa', attiva: true },
  { id: 'BO_santo_stefano_dentro_porta', comune: 'Bologna', zona: 'Santo Stefano dentro porta', baseMq: 5010, affidabilita: 'bassa', attiva: true },
  { id: 'BO_saragozza_dentro_porta', comune: 'Bologna', zona: 'Saragozza dentro porta', baseMq: 4454, affidabilita: 'media', attiva: true },
  { id: 'BO_fiera', comune: 'Bologna', zona: 'Fiera', baseMq: 3092, affidabilita: 'bassa', attiva: true },
  { id: 'BO_pilastro', comune: 'Bologna', zona: 'Pilastro', baseMq: 2438, affidabilita: 'media', attiva: true },
  { id: 'BO_san_donato', comune: 'Bologna', zona: 'San Donato', baseMq: 3215, affidabilita: 'media', attiva: true },
  { id: 'BO_mazzini_fossolo', comune: 'Bologna', zona: 'Mazzini - Fossolo', baseMq: 3350, affidabilita: 'media', attiva: true },
  { id: 'BO_san_vitale_roveri', comune: 'Bologna', zona: 'San Vitale - Roveri', baseMq: 3100, affidabilita: 'media', attiva: true },
  { id: 'BO_massarenti', comune: 'Bologna', zona: 'Massarenti', baseMq: 3894, affidabilita: 'media', attiva: true },
  { id: 'BO_murri', comune: 'Bologna', zona: 'Murri', baseMq: 3812, affidabilita: 'media', attiva: true },
  { id: 'BO_san_ruffillo', comune: 'Bologna', zona: 'San Ruffillo', baseMq: 3288, affidabilita: 'bassa', attiva: true },
  { id: 'BO_savena', comune: 'Bologna', zona: 'Savena', baseMq: 3094, affidabilita: 'media', attiva: true },
  { id: 'BO_rastignano_solo_lato_bologna', comune: 'Bologna', zona: 'Rastignano - solo lato Bologna', baseMq: 3121, affidabilita: 'bassa', attiva: true },
  { id: 'BO_colli_castiglione', comune: 'Bologna', zona: 'Colli Castiglione', baseMq: 4794, affidabilita: 'bassa', attiva: false },
  { id: 'BO_colli_murri', comune: 'Bologna', zona: 'Colli Murri', baseMq: 4017, affidabilita: 'bassa', attiva: false },
  { id: 'BO_colli_san_mamolo', comune: 'Bologna', zona: 'Colli San Mamolo', baseMq: 4451, affidabilita: 'bassa', attiva: false },
  { id: 'BO_colli_saragozza', comune: 'Bologna', zona: 'Colli Saragozza', baseMq: 4263, affidabilita: 'bassa', attiva: false },
  { id: 'BO_collinare', comune: 'Bologna', zona: 'Collinare', baseMq: 3130, affidabilita: 'bassa', attiva: false },
  { id: 'BO_bolognina', comune: 'Bologna', zona: 'Bolognina', baseMq: 3476, affidabilita: 'media', attiva: true },
  { id: 'BO_corticella', comune: 'Bologna', zona: 'Corticella', baseMq: 2922, affidabilita: 'media', attiva: true },
  { id: 'BO_noce_pescarola', comune: 'Bologna', zona: 'Noce - Pescarola', baseMq: 3623, affidabilita: 'media', attiva: true },
  { id: 'BO_costa', comune: 'Bologna', zona: 'Costa', baseMq: 3732, affidabilita: 'media', attiva: true },
  { id: 'BO_saffi', comune: 'Bologna', zona: 'Saffi', baseMq: 3178, affidabilita: 'bassa', attiva: true },
  { id: 'BO_saragozza_fuori_porta', comune: 'Bologna', zona: 'Saragozza fuori porta', baseMq: 3803, affidabilita: 'media', attiva: true },
  { id: 'BO_barca', comune: 'Bologna', zona: 'Barca', baseMq: 2920, affidabilita: 'media', attiva: true },
  { id: 'BO_santa_viola', comune: 'Bologna', zona: 'Santa Viola', baseMq: 3466, affidabilita: 'media', attiva: true },
  { id: 'BO_aeroporto', comune: 'Bologna', zona: 'Aeroporto', baseMq: 2491, affidabilita: 'bassa', attiva: true },
  { id: 'BO_borgo_panigale', comune: 'Bologna', zona: 'Borgo Panigale', baseMq: 3020, affidabilita: 'media', attiva: true },
  { id: 'BO_casteldebole', comune: 'Bologna', zona: 'Casteldebole', baseMq: 2790, affidabilita: 'bassa', attiva: true },
  { id: 'SL_capoluogo_centro', comune: 'San Lazzaro di Savena', zona: 'Capoluogo - Centro', baseMq: 3800, affidabilita: 'media', attiva: true },
  { id: 'SL_cicogna_via_emilia', comune: 'San Lazzaro di Savena', zona: 'Cicogna - via Emilia', baseMq: 3000, affidabilita: 'media', attiva: true },
  { id: 'SL_cicogna_nord_via_emilia', comune: 'San Lazzaro di Savena', zona: 'Cicogna nord via Emilia', baseMq: 2750, affidabilita: 'bassa', attiva: true },
  { id: 'SL_la_pulce_la_mura', comune: 'San Lazzaro di Savena', zona: 'La Pulce - La Mura', baseMq: 3200, affidabilita: 'bassa', attiva: true },
  { id: 'SL_ponticella_centro', comune: 'San Lazzaro di Savena', zona: 'Ponticella centro', baseMq: 2850, affidabilita: 'bassa', attiva: true },
  { id: 'SL_ponticella_alta_croara_villaggio_martino', comune: 'San Lazzaro di Savena', zona: 'Ponticella alta - Croara - Villaggio Martino', baseMq: 2950, affidabilita: 'bassa', attiva: true },
  { id: 'SL_idice', comune: 'San Lazzaro di Savena', zona: 'Idice', baseMq: 3000, affidabilita: 'media', attiva: true },
  { id: 'SL_colunga_borgatella_commenda_campana_nord', comune: 'San Lazzaro di Savena', zona: 'Colunga - Borgatella - Commenda - Campana nord', baseMq: 2750, affidabilita: 'bassa', attiva: true },
  { id: 'SL_castel_de_britti_farneto', comune: 'San Lazzaro di Savena', zona: 'Castel de’ Britti - Farneto', baseMq: 2300, affidabilita: 'bassa', attiva: true },
  { id: 'PI_rastignano', comune: 'Pianoro', zona: 'Rastignano', baseMq: 2700, affidabilita: 'bassa', attiva: true },
  { id: 'PI_carteria_di_sesto', comune: 'Pianoro', zona: 'Carteria di Sesto', baseMq: 2550, affidabilita: 'bassa', attiva: true },
  { id: 'PI_pianoro_nuovo', comune: 'Pianoro', zona: 'Pianoro Nuovo', baseMq: 2650, affidabilita: 'bassa', attiva: true },
  { id: 'PI_pianoro_vecchio', comune: 'Pianoro', zona: 'Pianoro Vecchio', baseMq: 2450, affidabilita: 'bassa', attiva: true },
  { id: 'PI_pian_di_macina', comune: 'Pianoro', zona: 'Pian di Macina', baseMq: 2250, affidabilita: 'bassa', attiva: true },
];

const norm = (s) => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/['’ʼ`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const BY_ID = new Map(VZONE_ZONE.map((z) => [z.id, z]));
export function zonaById(id) { return BY_ID.get(id) || null; }

// ---------------------------------------------------------------------------
// Mapping zona del portale → id zona JSON. Chiave: `comune|sottozona` norm.
// La sottozona è la parte dopo " / " del campo zona (convenzione subzonaKey),
// altrimenti la zona stessa. Le voci AMBIGUE (più zone plausibili) non sono
// mappate qui: il chiamante le tratta come DA VERIFICARE (regola utente 10/12:
// cautela, minore dei tetti solo per pre-screening).
// ---------------------------------------------------------------------------
const MAP = {
  'bologna|castiglione': 'BO_castiglione_tribunale',
  'bologna|tribunale': 'BO_castiglione_tribunale',
  'bologna|centro storico': 'BO_centro_storico',
  'bologna|centro': 'BO_centro_storico',
  'bologna|irnerio': 'BO_irnerio',
  'bologna|marconi': 'BO_marconi',
  'bologna|san felice': 'BO_san_felice',
  'bologna|san vitale dentro porta': 'BO_san_vitale_dentro_porta',
  'bologna|santo stefano': 'BO_santo_stefano_dentro_porta',
  'bologna|santo stefano dentro porta': 'BO_santo_stefano_dentro_porta',
  'bologna|saragozza dentro le mura': 'BO_saragozza_dentro_porta',
  'bologna|saragozza dentro porta': 'BO_saragozza_dentro_porta',
  'bologna|fiera': 'BO_fiera',
  'bologna|pilastro': 'BO_pilastro',
  'bologna|san donato': 'BO_san_donato',
  'bologna|mazzini': 'BO_mazzini_fossolo',
  'bologna|fossolo': 'BO_mazzini_fossolo',
  'bologna|mazzini fossolo': 'BO_mazzini_fossolo',
  'bologna|roveri': 'BO_san_vitale_roveri',
  'bologna|san vitale roveri': 'BO_san_vitale_roveri',
  'bologna|massarenti': 'BO_massarenti',
  'bologna|murri': 'BO_murri',
  'bologna|murri alta': 'BO_murri',
  'bologna|san ruffillo': 'BO_san_ruffillo',
  'bologna|savena': 'BO_savena',
  'bologna|rastignano': 'BO_rastignano_solo_lato_bologna',
  'bologna|bolognina': 'BO_bolognina',
  'bologna|arcoveggio': 'BO_bolognina',
  'bologna|corticella': 'BO_corticella',
  'bologna|noce': 'BO_noce_pescarola',
  'bologna|pescarola': 'BO_noce_pescarola',
  'bologna|noce pescarola': 'BO_noce_pescarola',
  // "Lame" e "Navile": quartieri amministrativi SENZA zona OMI propria nel
  // JSON. Il JSON vieta l'abbinamento per solo nome amministrativo → nessuna
  // mappatura: restano DA VERIFICARE (zona incerta), non ereditano valori.
  'bologna|costa': 'BO_costa',
  'bologna|costa saragozza': 'BO_costa',
  // Zone collinari: mappate per poterle riconoscere come INATTIVE (fuori radar).
  'bologna|colli murri': 'BO_colli_murri',
  'bologna|colli castiglione': 'BO_colli_castiglione',
  'bologna|colli san mamolo': 'BO_colli_san_mamolo',
  'bologna|colli saragozza': 'BO_colli_saragozza',
  'bologna|colli': 'BO_collinare',
  'bologna|collinare': 'BO_collinare',
  'bologna|saffi': 'BO_saffi',
  'bologna|saragozza fuori porta': 'BO_saragozza_fuori_porta',
  'bologna|barca': 'BO_barca',
  'bologna|santa viola': 'BO_santa_viola',
  'bologna|aeroporto': 'BO_aeroporto',
  'bologna|borgo panigale': 'BO_borgo_panigale',
  'bologna|casteldebole': 'BO_casteldebole',
  'san lazzaro di savena|san lazzaro': 'SL_capoluogo_centro',
  'san lazzaro di savena|capoluogo': 'SL_capoluogo_centro',
  'san lazzaro di savena|centro': 'SL_capoluogo_centro',
  'san lazzaro di savena|cicogna': 'SL_cicogna_via_emilia',
  'san lazzaro di savena|la pulce': 'SL_la_pulce_la_mura',
  'san lazzaro di savena|la mura': 'SL_la_pulce_la_mura',
  'san lazzaro di savena|ponticella': 'SL_ponticella_centro',
  'san lazzaro di savena|ponticella centro': 'SL_ponticella_centro',
  'san lazzaro di savena|croara': 'SL_ponticella_alta_croara_villaggio_martino',
  'san lazzaro di savena|idice': 'SL_idice',
  'san lazzaro di savena|colunga': 'SL_colunga_borgatella_commenda_campana_nord',
  'san lazzaro di savena|borgatella': 'SL_colunga_borgatella_commenda_campana_nord',
  'san lazzaro di savena|castel de britti': 'SL_castel_de_britti_farneto',
  'san lazzaro di savena|castel dei britti': 'SL_castel_de_britti_farneto',
  'san lazzaro di savena|farneto': 'SL_castel_de_britti_farneto',
  'pianoro|rastignano': 'PI_rastignano',
  'pianoro|carteria': 'PI_carteria_di_sesto',
  'pianoro|carteria di sesto': 'PI_carteria_di_sesto',
  'pianoro|pianoro nuovo': 'PI_pianoro_nuovo',
  'pianoro|pianoro': 'PI_pianoro_nuovo',
  'pianoro|pianoro vecchio': 'PI_pianoro_vecchio',
  'pianoro|pian di macina': 'PI_pian_di_macina',
};

// Coppie di confine note: senza civico risolto il Comune è incerto (regole.geo
// del JSON: "Per Rastignano è indispensabile il Comune"). Il chiamante usa
// questi candidati per il DA VERIFICARE e il minore dei tetti in pre-screening.
export const CONFINI_NOTI = [
  { re: /\brastignano\b/i, candidati: ['PI_rastignano', 'BO_rastignano_solo_lato_bologna'] },
  { re: /\bcarteria\b/i, candidati: ['PI_carteria_di_sesto', 'BO_rastignano_solo_lato_bologna'] },
];

// sottozona grezza: parte dopo " / " (stessa convenzione di flip.subzonaKey).
function sottozona(zona) {
  const z = String(zona || '').trim();
  const i = z.lastIndexOf('/');
  return i >= 0 ? z.slice(i + 1) : z;
}

// Risolve la zona JSON da comune+zona del portale.
// Ritorna { zona: <riga|null>, candidati: [<righe>], motivo: ''|'ambigua'|'sconosciuta'|'inattiva'|'confine' }.
// `comuneRisolto`: se il geocoding ha già fissato il Comune (civico), i confini
// si sciolgono; altrimenti un nome di confine produce candidati multipli.
export function resolveZona(comune, zonaPortale, { comuneRisolto = false } = {}) {
  // Il Comune risolto dal geocoding del civico VINCE su quello dichiarato
  // dall'adapter (gli aggregatori sbagliano Comune: Rastignano listato Bologna).
  const ck = norm(typeof comuneRisolto === 'string' && comuneRisolto ? comuneRisolto : comune);
  const sz = sottozona(zonaPortale);
  const szN = norm(sz);
  if (!comuneRisolto) {
    for (const c of CONFINI_NOTI) {
      if (c.re.test(szN) || c.re.test(norm(zonaPortale))) {
        const cand = c.candidati.map(zonaById).filter(Boolean);
        return { zona: null, candidati: cand, motivo: 'confine' };
      }
    }
  }
  const id = MAP[`${ck}|${szN}`];
  if (id) {
    const z = zonaById(id);
    if (z && !z.attiva) return { zona: null, candidati: [z], motivo: 'inattiva' };
    return { zona: z, candidati: z ? [z] : [], motivo: '' };
  }
  // Zona multipla ("Colli / Colli Murri"): se un token mappa una zona INATTIVA
  // l'esito è 'inattiva', non 'ambigua' (il fuori radar vince sul dubbio).
  {
    const tokens0 = szN.split(/\s+|,/).map((t) => t.trim()).filter(Boolean);
    for (let i = 0; i < tokens0.length; i++) {
      for (let len = Math.min(3, tokens0.length - i); len >= 1; len--) {
        const z = zonaById(MAP[`${ck}|${tokens0.slice(i, i + len).join(' ')}`]);
        if (z && !z.attiva) return { zona: null, candidati: [z], motivo: 'inattiva' };
      }
    }
  }
  // Zona multipla senza " / " ("Mazzini, Fossolo, Savena"): prova i token.
  // Se i token puntano a zone DIVERSE → ambigua (niente assegnazione automatica).
  const tokens = szN.split(/\s+|,/).map((t) => t.trim()).filter(Boolean);
  const hits = new Set();
  for (let i = 0; i < tokens.length; i++) {
    for (let len = Math.min(3, tokens.length - i); len >= 1; len--) {
      const key = `${ck}|${tokens.slice(i, i + len).join(' ')}`;
      if (MAP[key]) { hits.add(MAP[key]); break; }
    }
  }
  const zoneHits = [...hits].map(zonaById).filter((z) => z && z.attiva);
  if (zoneHits.length === 1) return { zona: zoneHits[0], candidati: zoneHits, motivo: '' };
  if (zoneHits.length > 1) return { zona: null, candidati: zoneHits, motivo: 'ambigua' };
  return { zona: null, candidati: [], motivo: 'sconosciuta' };
}