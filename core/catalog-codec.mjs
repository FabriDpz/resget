// Lossless transport only: consumers keep the original schema and independent
// object identities. Repeated subtrees are stored once, never shared on decode.
export function packCatalog(data) {
  // Match the existing JSON contract (undefined, dates and non-finite numbers).
  data = JSON.parse(JSON.stringify(data));
  const counts = new Map();
  const keyOf = (v) => typeof v === 'string' && v.length >= 40 ? JSON.stringify(v)
    : v && typeof v === 'object' ? JSON.stringify(v) : null;
  const count = (v) => {
    const key = keyOf(v);
    if (key && key.length >= 80) counts.set(key, (counts.get(key) || 0) + 1);
    if (v && typeof v === 'object') Object.values(v).forEach(count);
  };
  count(data);
  const dictionary = [], indices = new Map(), shapes = [], shapeIndices = new Map();
  const object = (v) => {
    const keys = Object.keys(v), key = JSON.stringify(keys);
    if (!shapeIndices.has(key)) { shapeIndices.set(key, shapes.length); shapes.push(keys); }
    return [shapeIndices.get(key), ...keys.map((k) => encode(v[k]))];
  };
  const literal = (v) => typeof v === 'string' ? (v.startsWith('~') ? '~' + v : v)
    : Array.isArray(v) ? [-1, ...v.map(encode)]
      : v && typeof v === 'object' ? object(v) : v;
  function encode(v) {
    const key = keyOf(v);
    if ((counts.get(key) || 0) > 1) {
      if (!indices.has(key)) {
        const encoded = literal(v);
        indices.set(key, dictionary.length);
        dictionary.push(encoded);
      }
      return '~r' + indices.get(key);
    }
    return literal(v);
  }
  const root = encode(data);
  return { version: 1, shapes, dictionary, root };
}

// Self contained so the same decoder can run in a plain file:// script.
export function unpackCatalog(packed) {
  if (packed?.version !== 1 || !Array.isArray(packed.dictionary) || !Array.isArray(packed.shapes)) throw new Error('Catalogo non valido');
  const decode = (v) => {
    if (typeof v === 'string') {
      if (v.startsWith('~~')) return v.slice(1);
      if (v.startsWith('~r')) {
        const i = Number(v.slice(2));
        if (!Number.isInteger(i) || i < 0 || i >= packed.dictionary.length) throw new Error('Riferimento catalogo non valido');
        return decode(packed.dictionary[i]);
      }
      return v;
    }
    if (!Array.isArray(v)) return v;
    if (v[0] === -1) return v.slice(1).map(decode);
    const keys = packed.shapes[v[0]];
    if (!Array.isArray(keys) || keys.length !== v.length - 1) throw new Error('Struttura catalogo non valida');
    return Object.fromEntries(keys.map((k, i) => [k, decode(v[i + 1])]));
  };
  return decode(packed.root);
}
