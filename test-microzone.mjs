// Verifica core/microzone.mjs: canonizzatore slug, esclusioni di zona, matcher
// sugli slug REALI dei portali (raccolti con browser reale 09/12/2026) e negativi.
// Nessuna rete, nessun file: il modulo è puro e il test lo è altrettanto.
import {
  slugMicrozona, microzone, tutteMicrozone, MICROZONE_ESCLUSE, microzonaDaSlug,
} from './core/microzone.mjs';

let fail = 0;
function caso(nome, ottenuto, atteso) {
  const ok = ottenuto === atteso;
  if (!ok) fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${nome} → ${JSON.stringify(ottenuto)} (atteso ${JSON.stringify(atteso)})`);
}
// Per gli slug che nominano PIÙ microzone (macrozone wikicasa, es.
// "zona-mazzini-fossolo-savena") non si impone una preferenza: la proprietà da
// garantire è che il matcher ne restituisca una valida e che il suo nome sia
// davvero contenuto nello slug. `atteso` può quindi essere un array di nomi.
function casoIn(nome, ottenuto, attesi) {
  const lista = Array.isArray(attesi) ? attesi : [attesi];
  const ok = lista.includes(ottenuto);
  if (!ok) fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${nome} → ${JSON.stringify(ottenuto)} (atteso uno tra ${JSON.stringify(lista)})`);
}

// ── 1. slugMicrozona: forma usabile in URL ──
console.log('=== slugMicrozona');
caso('"Pian di Macina"', slugMicrozona('Pian di Macina'), 'pian-di-macina');
caso('"Castel de\' Britti"', slugMicrozona("Castel de' Britti"), 'castel-de-britti');
caso('"Botteghino di Zebio"', slugMicrozona('Botteghino di Zebio'), 'botteghino-di-zebio');
caso('accenti ("Pian di Venolà")', slugMicrozona('Pian di Venolà'), 'pian-di-venola');
caso('trattini/spazi multipli', slugMicrozona('  San   Lazzaro -- di  Savena '), 'san-lazzaro-di-savena');
caso('caratteri non ammessi', slugMicrozona('Quarto (Superiore)'), 'quarto-superiore');
caso('vuoto', slugMicrozona(''), '');
caso('nessun "-" iniziale/finale', slugMicrozona('-Rastignano-'), 'rastignano');

// ── 2. microzone per comune (insensibile a maiuscole/accenti) ──
console.log('\n=== microzone(comune)');
const tutte = tutteMicrozone();
// D16 (area designata a poligono in unione col raggio): il poligono ammette le
// località fuori raggio. MA Livergnano è esclusa per CONTENUTO dall'utente
// (11/12: "effettivamente fuori mano", ZONE_ESCLUSE) → 42 microzone, 7 esclusioni.
caso('totale microzone interrogabili', tutte.length, 42);
caso('Bologna', microzone('Bologna').length, 29);
caso('bologna minuscolo', microzone('bologna').length, 29);
caso('San Lazzaro di Savena', microzone('San Lazzaro di Savena').length, 6);
caso('san lazzaro di savena (minuscolo)', microzone('san lazzaro di savena').length, 6);
caso('Pianoro', microzone('Pianoro').length, 7);
caso('comune non ammesso', microzone('Ozzano dell\'Emilia').length, 0);
caso('comune vuoto', microzone('').length, 0);
caso('campi esposti', Object.keys(microzone('Pianoro')[0]).sort().join(','), 'comune,fonte,nome,slug');
caso('nessun duplicato di slug', new Set(tutte.map((m) => `${m.comune}|${m.slug}`)).size, tutte.length);
caso('fonte sempre FRAZIONI_NOTE', tutte.every((m) => m.fonte === 'FRAZIONI_NOTE'), true);

// ── 3. esclusioni: zone escluse dall'utente mai interrogabili ──
console.log('\n=== MICROZONE_ESCLUSE');
caso('numero esclusioni', MICROZONE_ESCLUSE.length, 7);
caso('tutte motivate', MICROZONE_ESCLUSE.every((e) => e.motivo && e.motivo.length > 10), true);
const escluseNomi = MICROZONE_ESCLUSE.map((e) => e.nome).sort().join('|');
caso('nomi esclusi', escluseNomi,
  'Botteghino di Zebio|Colli|Crocione|Gorgognano|Livergnano|Tazzola|Zebio');
// Nessuna frazione esclusa deve rientrare tra le interrogabili.
caso('nessuna sovrapposzione valide/escluse',
  tutte.some((m) => MICROZONE_ESCLUSE.some((e) => e.nome === m.nome && e.comune === m.comune)), false);
// La regex di ZONE_ESCLUSE (core/geo.mjs) non è duplicata: Tazzola/Crocione/
// Gorgognano/Colli escono da lì, Zebio/Botteghino dalle esclusioni extra.
caso('Tazzola esclusa dalla regex di geo', MICROZONE_ESCLUSE.find((e) => e.nome === 'Tazzola').motivo.includes('Valle dello Zena'), true);
caso('Zebio escluso con motivazione extra', /valle dello Zena/i.test(MICROZONE_ESCLUSE.find((e) => e.nome === 'Zebio').motivo), true);

// ── 4. matcher sugli slug REALI dei portali (browser reale 09/12) ──
console.log('\n=== microzonaDaSlug — slug accettati');
const ACCETTATI = [
  // idealista (quartieri di Bologna, pagina filtrata con-prezzo_160000,dimensione_40)
  ['barca', 'Bologna', 'Barca'],
  ['borgo-panigale-aeroporto', 'Bologna', 'Borgo Panigale'],
  ['centro', 'Bologna', 'Centro'],
  ['costa-saragozza', 'Bologna', ['Saragozza', 'Costa']],
  ['mazzini-fossolo', 'Bologna', ['Mazzini', 'Fossolo']],
  ['murri', 'Bologna', 'Murri'],
  ['navile', 'Bologna', 'Navile'],
  ['pilastro', 'Bologna', 'Pilastro'],
  ['roveri', 'Bologna', 'Roveri'],
  ['san-donato-fiera', 'Bologna', 'San Donato'],
  ['san-ruffillo-zona-toscana', 'Bologna', 'San Ruffillo'],
  ['san-vitale-massarenti', 'Bologna', 'San Vitale'],
  ['santa-viola', 'Bologna', 'Santa Viola'],
  ['savena', 'Bologna', 'Savena'],
  // wikicasa (macrozone "zona-*", pagina NON filtrata)
  ['zona-barca', 'Bologna', 'Barca'],
  ['zona-battindarno-santa-viola', 'Bologna', ['Santa Viola', 'Battindarno']],
  ['zona-bolognina-arcoveggio-navile', 'Bologna', ['Bolognina', 'Navile']],
  ['zona-borgo-panigale-aeroporto-casteldebole', 'Bologna', ['Borgo Panigale', 'Casteldebole']],
  ['zona-centro-storico', 'Bologna', ['Centro Storico', 'Centro']],
  ['zona-corticella-dozza', 'Bologna', 'Corticella'],
  ['zona-lame-zanardi-pescarola', 'Bologna', ['Pescarola', 'Lame']],
  ['zona-mazzini-fossolo-savena', 'Bologna', ['Mazzini', 'Fossolo', 'Savena']],
  ['zona-murri-cirenaica-sant-orsola-malpighi', 'Bologna', 'Murri'],
  ['zona-san-donato-pilastro-fiera', 'Bologna', ['San Donato', 'Pilastro']],
  ['zona-san-vitale-massarenti', 'Bologna', 'San Vitale'],
  ['zona-toscana-san-ruffillo', 'Bologna', 'San Ruffillo'],
  // caasa (zone "bologna-zona-*")
  ['bologna-zona-centro-storico', 'Bologna', ['Centro Storico', 'Centro']],
  ['bologna-zona-pilastro', 'Bologna', 'Pilastro'],
  ['bologna-zona-v-mazzini', 'Bologna', 'Mazzini'],
  ['bologna-zona-bolognina', 'Bologna', 'Bolognina'],
  ['bologna-zona-savena', 'Bologna', 'Savena'],
  // frazioni degli altri due comuni
  ['zona-idice', 'San Lazzaro di Savena', 'Idice'],
  ['zona-ponticella', 'San Lazzaro di Savena', 'Ponticella'],
  ['castel-de-britti', 'San Lazzaro di Savena', 'Castel de Britti'],
  ['pianoro-nuovo', 'Pianoro', 'Pianoro Nuovo'],
  ['rastignano', 'Pianoro', 'Rastignano'],
  ['pian-di-macina', 'Pianoro', 'Pian di Macina'],
];
for (const [slug, comune, nomeAtteso] of ACCETTATI) {
  const mz = microzonaDaSlug(slug, comune);
  casoIn(`${slug} @ ${comune}`, mz ? mz.nome : null, nomeAtteso);
}

// Invariante su TUTTI gli slug accettati: il matcher non inventa mai un nome.
// Il nome restituito deve (a) stare in FRAZIONI_NOTE per quel comune e (b) essere
// contenuto come sequenza di token nello slug del portale.
console.log('\n=== microzonaDaSlug — invariante di contenimento');
let violazioni = 0;
for (const [slug, comune] of ACCETTATI) {
  const mz = microzonaDaSlug(slug, comune);
  const inTabella = microzone(comune).some((m) => m.nome === mz.nome && m.slug === mz.slug);
  const sSlug = slugMicrozona(slug).split('-');
  const contenuto = sSlug.join('-').includes(slugMicrozona(mz.nome));
  if (!inTabella || !contenuto) {
    violazioni++;
    console.log(`FAIL ${slug} @ ${comune} → ${mz.nome} (tabella=${inTabella}, contenuto=${contenuto})`);
  }
}
caso('nessuna violazione (nome in tabella e contenuto nello slug)', violazioni, 0);

console.log('\n=== microzonaDaSlug — slug rifiutati (atteso null)');
const RIFIUTATI = [
  // zone collinari / valle dello Zena: l'utente le esclude, non si interrogano
  ['zona-colli', 'Bologna'],
  ['zona-colli-murri-barbiano-monte-donato', 'Bologna'],
  ['zona-colli-san-mamolo-saragozza-san-luca', 'Bologna'],
  ['zona-tazzola', 'Pianoro'],
  // Livergnano: esclusa per contenuto dall'utente (11/12, "fuori mano")
  ['zona-livergnano', 'Pianoro'],
  ['livergnano', 'Pianoro'],
  // macro-aree di provincia e comuni limitrofi: link "allarga la ricerca"
  ['bologna-provincia', 'Bologna'],
  ['appennino-bolognese', 'Bologna'],
  ['circondario-imolese', 'Bologna'],
  ['lavino-samoggia', 'Bologna'],
  ['reno-galliera', 'Bologna'],
  ['terra-d-acqua', 'Bologna'],
  ['terre-di-pianura', 'Bologna'],
  ['valle-del-reno', 'Bologna'],
  ['valle-dell-idice', 'San Lazzaro di Savena'],
  ['ozzano-dell-emilia', 'Bologna'],
  ['casalecchio-di-reno', 'Bologna'],
  // zona di un ALTRO comune: il pool è quello del comune interrogato
  ['bologna-zona-san-donato', 'San Lazzaro di Savena'],
  ['zona-ponticella', 'Bologna'],
  ['rastignano', 'Bologna'],
  // slug non presenti in tabella (nessun nome inventato)
  ['zona-aeroporto', 'Bologna'],
  ['zona-saffi', 'Bologna'],
  ['bologna-zona-s-vitale', 'Bologna'],
  ['bologna-zona-v-giuseppe-massarenti', 'Bologna'],
  // link SEO/agenzia/paginazione, non luoghi
  ['santo-stefano-immobiliare-bologna', 'Bologna'],
  ['agenzia-murri-bologna', 'Bologna'],
  ['vendita-case-bologna', 'Bologna'],
  ['appartamenti-mappa-barca', 'Bologna'],
  ['bologna-bologna', 'Bologna'],
  ['bologna', 'Bologna'],
  ['', 'Bologna'],
  [null, 'Bologna'],
];
for (const [slug, comune] of RIFIUTATI) {
  caso(`${String(slug)} @ ${comune}`, microzonaDaSlug(slug, comune), null);
}

// ── 5. invarianza: il matcher non altera le tabelle esportate ──
console.log('\n=== invarianza');
microzonaDaSlug('zona-barca', 'Bologna');
caso('tutteMicrozone stabile', tutteMicrozone().length, tutte.length);
caso('microzone() ritorna copie', microzone('Bologna')[0] === microzone('Bologna')[0], false);

console.log(fail === 0 ? '\nTUTTI I CASI OK' : `\n${fail} CASI FALLITI`);
process.exit(fail === 0 ? 0 : 1);
