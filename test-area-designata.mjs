// Test del modulo "area designata" (criterio geografico a poligono).
// Stile: assert custom + conteggio pass/fail + exit code (come test-collect-crash.mjs).
//
// Uso: node test-area-designata.mjs
//
// I punti di controllo sulla cache reale (Bologna centro, Rastignano, Imola) sono
// FIXTURE di test, non dati operativi: unica eccezione ammessa alla D2. Se la
// cache non è pronta il gruppo viene SALTATO (la cache è rigenerabile e gitignored:
//   node core/verify-area-designata.mjs ).

import assert from 'node:assert';
import {
  AREA_CACHE_FILE,
  loadAreaCache,
  geometrieArea,
  ringHas,
  geomHas,
  inAreaDesignata,
  areaPronta,
} from './core/area-designata.mjs';

let n = 0, falliti = 0;
const ok = (name, fn) => {
  try {
    fn();
    n++;
    console.log(`✅ ${name}`);
  } catch (e) {
    falliti++;
    console.log(`❌ ${name}\n   ${e.message}`);
  }
};
const salta = (name, motivo) => { console.log(`⏭  ${name} — saltato: ${motivo}`); };

// Quadrato unitario nel piano (lon, lat): lon 0..1, lat 0..1, anello chiuso.
const QUADRATO = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];

// ---------------------------------------------------------------------------
// ringHas — ray casting su un anello
// ---------------------------------------------------------------------------
ok('ringHas: punto interno al quadrato → true', () => {
  assert.equal(ringHas(QUADRATO, 0.5, 0.5), true);
  assert.equal(ringHas(QUADRATO, 0.25, 0.75), true);
});

ok('ringHas: punti esterni → false', () => {
  assert.equal(ringHas(QUADRATO, 0.5, 2), false);     // a est
  assert.equal(ringHas(QUADRATO, 2, 0.5), false);     // a nord
  assert.equal(ringHas(QUADRATO, -1, 0.5), false);    // a sud
  assert.equal(ringHas(QUADRATO, 0.5, -1), false);    // a ovest
  assert.equal(ringHas(QUADRATO, 3, 3), false);       // diagonale
});

ok('ringHas: spigoli/bordi — convenzione deterministica (ovest e sud DENTRO, est e nord FUORI)', () => {
  // Il ray casting conta gli attraversamenti verso est: la convenzione risulta
  // "celle semi-aperte". Non è un caso d'uso reale (geocoding, mai vertici esatti)
  // ma è fissata e testata perché deterministica.
  assert.equal(ringHas(QUADRATO, 0.5, 0), true, 'bordo ovest → dentro');
  assert.equal(ringHas(QUADRATO, 0, 0.5), true, 'bordo sud → dentro');
  assert.equal(ringHas(QUADRATO, 0.5, 1), false, 'bordo est → fuori');
  assert.equal(ringHas(QUADRATO, 1, 0.5), false, 'bordo nord → fuori');
  assert.equal(ringHas(QUADRATO, 0, 0), true, 'vertice SO (lato sud) → dentro');
  assert.equal(ringHas(QUADRATO, 1, 1), false, 'vertice NE (lato nord) → fuori');
  assert.equal(ringHas(QUADRATO, 1, 0), false, 'vertice SE (lato est) → fuori');
  assert.equal(ringHas(QUADRATO, 0, 1), false, 'vertice NO (lato nord) → fuori');
  // Appena dentro/fuori il bordo ovest: il verdetto segue il lato, non l'epsilon.
  assert.equal(ringHas(QUADRATO, 0.5, 1e-9), true);
  assert.equal(ringHas(QUADRATO, 0.5, -1e-9), false);
});

ok('ringHas: anelli degeneri → false, nessuna eccezione', () => {
  assert.equal(ringHas([], 0, 0), false);
  assert.equal(ringHas([[0, 0], [1, 1]], 0.5, 0.5), false);
  assert.equal(ringHas(null, 0.5, 0.5), false);
  assert.equal(ringHas(undefined, 0.5, 0.5), false);
});

// ---------------------------------------------------------------------------
// geomHas — Polygon con buchi e MultiPolygon
// ---------------------------------------------------------------------------
// "Ciambella": quadrato 0..10 con buco 4..6.
const CIAMBELLA = {
  type: 'Polygon',
  coordinates: [
    [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
    [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
  ],
};

ok('geomHas: Polygon con buco — fuori dal buco true, dentro il buco false', () => {
  assert.equal(geomHas(CIAMBELLA, 1, 1), true, 'nell\'anello esterno, fuori dal buco');
  assert.equal(geomHas(CIAMBELLA, 5, 5), false, 'DENTRO il buco → fuori dall\'area');
  assert.equal(geomHas(CIAMBELLA, 4.5, 5), false, 'dentro il buco (punto intermedio)');
  assert.equal(geomHas(CIAMBELLA, 9, 9), true);
  assert.equal(geomHas(CIAMBELLA, 12, 12), false, 'fuori da tutto');
});

const MULTI = {
  type: 'MultiPolygon',
  coordinates: [
    [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
    [[[5, 5], [6, 5], [6, 6], [5, 6], [5, 5]]],
  ],
};

ok('geomHas: MultiPolygon — dentro se dentro almeno uno dei poligoni', () => {
  assert.equal(geomHas(MULTI, 0.5, 0.5), true, 'nel primo poligono');
  assert.equal(geomHas(MULTI, 5.5, 5.5), true, 'nel secondo poligono');
  assert.equal(geomHas(MULTI, 3, 3), false, 'nel vuoto tra i due');
  assert.equal(geomHas(MULTI, 20, 20), false, 'fuori da tutto');
});

ok('geomHas: MultiPolygon con buco in una componente — il buco esclude solo quella componente', () => {
  const multiConBuco = {
    type: 'MultiPolygon',
    coordinates: [
      [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]],
      [[[20, 20], [21, 20], [21, 21], [20, 21], [20, 20]]],
    ],
  };
  assert.equal(geomHas(multiConBuco, 5, 5), false, 'nel buco della prima componente');
  assert.equal(geomHas(multiConBuco, 20.5, 20.5), true, 'nella seconda componente');
});

ok('geomHas: tipi non supportati e input invalidi → false, mai eccezione', () => {
  assert.equal(geomHas({ type: 'Point', coordinates: [11, 44] }, 44, 11), false);
  assert.equal(geomHas({ type: 'LineString', coordinates: QUADRATO }, 0.5, 0.5), false);
  assert.equal(geomHas(null, 0.5, 0.5), false);
  assert.equal(geomHas(undefined, 0.5, 0.5), false);
  assert.equal(geomHas({}, 0.5, 0.5), false);
  assert.equal(geomHas(QUADRATO, 0.5, 0.5), false, 'un anello nudo non è una geometria');
  assert.equal(geomHas({ type: 'Polygon', coordinates: [QUADRATO] }, NaN, 0.5), false);
  assert.equal(geomHas({ type: 'Polygon', coordinates: [QUADRATO] }, 0.5, Infinity), false);
  assert.equal(geomHas({ type: 'Polygon', coordinates: [QUADRATO] }, null, undefined), false);
});

// ---------------------------------------------------------------------------
// Purezza: stesso input → stesso output, argomenti mai mutati
// ---------------------------------------------------------------------------
ok('ringHas/geomHas sono pure: output stabile e nessuna mutazione degli argomenti', () => {
  const quadratoCopy = structuredClone(QUADRATO);
  const ciambellaCopy = structuredClone(CIAMBELLA);
  const multiCopy = structuredClone(MULTI);

  for (let i = 0; i < 3; i++) {
    assert.equal(ringHas(QUADRATO, 0.5, 0.5), true, `ringHas run ${i}`);
    assert.equal(ringHas(QUADRATO, 2, 2), false, `ringHas run ${i}`);
    assert.equal(geomHas(CIAMBELLA, 5, 5), false, `geomHas buco run ${i}`);
    assert.equal(geomHas(CIAMBELLA, 1, 1), true, `geomHas esterno run ${i}`);
    assert.equal(geomHas(MULTI, 5.5, 5.5), true, `geomHas multi run ${i}`);
  }

  assert.deepEqual(QUADRATO, quadratoCopy, 'anello non mutato');
  assert.deepEqual(CIAMBELLA, ciambellaCopy, 'Polygon non mutato');
  assert.deepEqual(MULTI, multiCopy, 'MultiPolygon non mutato');
});

// ---------------------------------------------------------------------------
// inAreaDesignata / areaPronta / API
// ---------------------------------------------------------------------------
ok('inAreaDesignata: coordinate non finite → null o false, MAI true', () => {
  const v1 = inAreaDesignata(NaN, 5);
  assert.notEqual(v1, true, 'NaN lat non può essere dentro');
  assert.ok(v1 === null || v1 === false, `atteso null|false, ottenuto ${v1}`);

  const v2 = inAreaDesignata(5, NaN);
  assert.ok(v2 === null || v2 === false, `atteso null|false, ottenuto ${v2}`);

  const v3 = inAreaDesignata(Infinity, Infinity);
  assert.ok(v3 === null || v3 === false, `atteso null|false, ottenuto ${v3}`);
});

ok('inAreaDesignata() senza argomenti non lancia eccezione', () => {
  let v;
  assert.doesNotThrow(() => { v = inAreaDesignata(); });
  assert.ok(v === null || v === false, `atteso null|false, ottenuto ${v}`);
  assert.doesNotThrow(() => inAreaDesignata(undefined, undefined));
  assert.doesNotThrow(() => inAreaDesignata('44.49', '11.34'), 'stringhe non finite → non lancia');
});

ok('API: loadAreaCache ritorna un oggetto, geometrieArea un array, areaPronta un booleano', () => {
  const c = loadAreaCache();
  assert.equal(typeof c, 'object');
  assert.ok(!Array.isArray(c), 'la cache è un oggetto chiave/valore');
  assert.ok(Array.isArray(geometrieArea()));
  assert.equal(typeof areaPronta(), 'boolean');
  assert.ok(typeof AREA_CACHE_FILE === 'string' && AREA_CACHE_FILE.endsWith('area-cache.json'),
    `AREA_CACHE_FILE punta alla cache: ${AREA_CACHE_FILE}`);
});

ok('coerenza: areaPronta() false ⇒ inAreaDesignata() ritorna null; true ⇒ mai null', () => {
  const pronta = areaPronta();
  const v = inAreaDesignata(44.49, 11.34);
  if (!pronta) {
    assert.equal(v, null, 'cache non pronta → null (fail-open: il chiamante ripiega sul raggio)');
    assert.equal(geometrieArea().length >= 0, true);
  } else {
    assert.notEqual(v, null, 'cache pronta → verdetto netto true/false');
    assert.equal(typeof v, 'boolean');
    assert.ok(geometrieArea().length >= 1, 'area pronta ⇒ almeno una geometria valida');
  }
});

// ---------------------------------------------------------------------------
// Test sulla cache REALE (solo se presente: è rigenerabile e gitignored)
// ---------------------------------------------------------------------------
if (!areaPronta()) {
  salta('cache reale: punti di controllo Bologna/Rastignano/Imola',
    `core/area-cache.json non pronta (rigenera con: node core/verify-area-designata.mjs)`);
} else {
  ok('cache reale: geometrie valide ≥ 1 e solo Polygon/MultiPolygon', () => {
    const geoms = geometrieArea();
    assert.ok(geoms.length >= 1, `attese ≥1 geometrie, trovate ${geoms.length}`);
    for (const g of geoms) {
      assert.ok(g.type === 'Polygon' || g.type === 'MultiPolygon', `tipo inatteso ${g.type}`);
      for (const ring of (g.type === 'Polygon' ? g.coordinates : g.coordinates.flat())) {
        for (const p of ring) {
          assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]), 'vertice non finito in cache');
        }
      }
    }
  });

  ok('cache reale: Bologna centro (44.4938203, 11.3426327) → DENTRO', () => {
    assert.equal(inAreaDesignata(44.4938203, 11.3426327), true);
  });

  ok('cache reale: Rastignano (44.4429957, 11.3561198) → DENTRO', () => {
    assert.equal(inAreaDesignata(44.4429957, 11.3561198), true);
  });

  ok('cache reale: Imola centro (44.3559, 11.7178) → FUORI', () => {
    assert.equal(inAreaDesignata(44.3559, 11.7178), false);
  });
}

console.log(`\n${n} test OK${falliti ? `, ${falliti} FALLITI` : ''}`);
process.exit(falliti === 0 ? 0 : 1);
