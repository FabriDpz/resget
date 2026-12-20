/* Verifica duplicati — nucleo condiviso browser (window.RADAR_DUP).
 *
 * PERCHÉ ESISTE. Il build fonde i duplicati in cluster (core/dedup.mjs, soglia
 * 0.75) e nel payload `global.ads` sopravvive solo il vincitore: i gemelli
 * sconfitti non sono più interrogabili. Qui si ricalcola il confronto NEL
 * BROWSER sul corpus che il sito ha davvero (global.ads = i 444 vincitori +
 * portals[].ads = i 1444 annunci grezzi), così l'operatore può chiedersi "e se
 * questo fosse lo stesso immobile di quell'altro?" su qualunque coppia.
 *
 * Il file è UMD (come core/scarti-core.js) perché il sito è vanilla senza
 * bundler. `similarity` è una REPLICA FEDELE di core/dedup.mjs:similarity;
 * ogni modifica alle regole va replicata in ENTRAMBI i file. test-dup-core.mjs
 * verifica la parità su casi reali e su annunci presi dal payload, quindi una
 * divergenza fa fallire il test invece di degradare in silenzio il sito.
 *
 * Divergenze dichiarate: nessuna. `comuneDaFrazione` (core/frazione-centri.mjs)
 * non consulta `frazione-cache.json` — la cache serve solo a `frazioneCentro`,
 * che il dedup non chiama — quindi `comuneEffettivo` coincide col build. Le
 * foto (`mediaHashes`, 154/444 annunci) sopravvivono nel payload e `samePhoto`
 * funziona; `lifullImgId` per l'identità trovit↔mitula è replicato uguale.
 */
(function (root, factory) {
  var api = factory();
  var common = typeof module === 'object' && module;
  if (common && common.exports) common.exports = api;
  if (root) root.RADAR_DUP = api;
}(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Soglie del sito. Il build fonde a 0.75: sotto quella quota due annunci
  // restano due righe distinte, ed è esattamente la zona in cui l'operatore
  // vuole poter dire "guardate che è lo stesso immobile".
  var SOGLIA_BUILD = 0.75;     // core/dedup.mjs: deduplicate({ threshold })
  var SOGLIA_SOSPETTO = 0.65;  // il sito segnala da qui in su (scelta PO 13/12)
  var SOGLIA_BADGE = 0.70;     // badge ⚠ in tabella: match solo per prezzo+mq

  // ---------------------------------------------------------------- normalizzazione
  var norm = function (s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\b(via|viale|piazza|piazzale|vicolo|largo|strada|corso)\b/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  };

  // Deve restare identico a STOPWORDS di core/dedup.mjs.
  var STOPWORDS = {};
  ('in vendita appartamento bilocale trilocale quadrilocale monolocale casa di a da con il la lo le i gli un una '
    + 'mq m2 bologna pianoro san lazzaro savena zona centro locali locale camera camere bagno bagni '
    + 'borgo panigale casteldebole santa viola lame noce pescarola barca scala costa saragozza massarenti mazzini '
    + 'corticella navile reno bolognina toscano colli murri fieristico aeroporto chiesanuova quarto superiore '
    + 'inferiore cavedone ponente levante porta andrea marconi saffi zanardi')
    .split(/\s+/).forEach(function (w) { if (w) STOPWORDS[w] = 1; });
  // La STOPWORDS originale contiene anche voci MULTI-PAROLA ('san vitale',
  // 'san ruffillo', 'centro storico', 'santo stefano', 'saragozza porta').
  // `titleTokens` spezza il titolo sugli spazi, quindi quelle voci non
  // matchano MAI un token: sono inerti nel build, e qui restano inerti. Non
  // vanno "corrette" in singole parole, altrimenti i punteggi divergono dal
  // build (misurato: 3 coppie su 98346 cambiavano, es. idealista 37462600 ↔
  // 37600959 passava da 0.60 a 0.65). Siccome `similarity` decide anche le
  // fusioni del build, ogni cambio di STOPWORDS va fatto in ENTRAMBI i file.

  function titleTokens(t) {
    var out = {};
    var parts = norm(t).split(' ');
    for (var i = 0; i < parts.length; i++) {
      var w = parts[i];
      if (w.length > 2 && !STOPWORDS[w]) out[w] = 1;
    }
    return out;
  }
  function size(o) { var n = 0; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) n++; return n; }

  function tokenOverlap(a, b) {
    var ta = titleTokens(a); var tb = titleTokens(b);
    var na = size(ta); var nb = size(tb);
    if (!na || !nb) return 0;
    var inter = 0;
    for (var k in ta) if (Object.prototype.hasOwnProperty.call(ta, k) && tb[k]) inter++;
    return inter / Math.min(na, nb);
  }

  // ---------------------------------------------------------------- comuni condivisi
  var SHARED_DB_GROUPS = [['tecnocasa', 'tecnorete']];
  function sameSharedDbId(a, b) {
    if (!a.id || !b.id || String(a.id) !== String(b.id)) return false;
    if (!/^\d+$/.test(String(a.id))) return false;
    for (var i = 0; i < SHARED_DB_GROUPS.length; i++) {
      var g = SHARED_DB_GROUPS[i];
      if (g.indexOf(a.portale) >= 0 && g.indexOf(b.portale) >= 0 && a.portale !== b.portale) return true;
    }
    return false;
  }

  // Deve restare allineato a ORIGIN_ALIASES di core/dedup.mjs.
  var ORIGIN_ALIASES = {
    'immobiliare.it': 'immobiliare', immobiliare: 'immobiliare',
    'idealista.it': 'idealista', idealista: 'idealista',
    'casa.it': 'casait', casait: 'casait',
    'subito.it': 'subito', subito: 'subito',
    'attico.it': 'attico', attico: 'attico',
    'wikicasa.it': 'wikicasa', wikicasa: 'wikicasa',
    'bakeca.it': 'bakeca', bakeca: 'bakeca',
    'tecnocasa.it': 'tecnocasa', tecnocasa: 'tecnocasa',
    'tecnorete.it': 'tecnorete', tecnorete: 'tecnorete',
    'tempocasa.it': 'tempocasa', tempocasa: 'tempocasa',
    'remax.it': 'remax', 're/max': 'remax', remax: 'remax',
    caasa: 'caasa', 'caasa.it': 'caasa',
    trovacasa: 'trovacasa', 'trovacasa.it': 'trovacasa',
    casadaprivato: 'casadaprivato', 'casadaprivato.it': 'casadaprivato',
    'gabetti.it': 'gabetti', gabetti: 'gabetti',
    'toscano.it': 'toscano', toscano: 'toscano',
    'professionecasa.it': 'professionecasa', professionecasa: 'professionecasa',
    'grimaldifranchising.it': 'grimaldi', grimaldi: 'grimaldi',
    'living-in.it': 'livingin', livingin: 'livingin',
    'mondore.it': 'mondore', mondore: 'mondore',
    'immobiliaresanlazzaro.it': 'immobiliaresanlazzaro',
    'grandicasebologna.it': 'grandicase',
    'vivacasaimmobiliare.it': 'vivacasa',
    'reportimmobiliare.it': 'reportimmobiliare',
    'arsimmobiliare.com': 'ars',
    'immobiliarekapitalre.it': 'kapitalre', kapitalre: 'kapitalre',
    'limmobiliarebologna.it': 'limmobiliare',
    'paologiacopini.it': 'giacopini',
    'abitarebologna.it': 'abitarebologna',
    '1000case.it': 'millecase', millecase: 'millecase',
    'immobiliarecavallo.it': 'cavallo',
    'progettocasadialfaeomega.it': 'alfaeomega',
  };

  function originKeyFromUrl(url) {
  var parsed = String(url || '').match(/^https?:\/\/([^/?#]+)(\/[^?#]*)?/i);
  if (!parsed) return '';
  var host = parsed[1].toLowerCase().replace(/:\d+$/, '');
  var pathname = parsed[2] || '/';
  var rules = [
    ['wikicasa.it', /^\/annuncio\/(\d+)(?:\/|$)/i, 'wikicasa'],
    ['immobiliare.it', /^\/annunci\/(\d+)(?:\/|$)/i, 'immobiliare'],
    ['idealista.it', /^\/(?:[a-z]{2}\/)?immobile\/(\d+)(?:\/|$)/i, 'idealista'],
    ['casa.it', /^\/immobili\/(?:idl\/)?(\d+)(?:\/|$)/i, 'casait'],
    ['subito.it', /^\/.*?-(\d{6,})\.htm$/i, 'subito'],
    ['trovacasa.it', /^\/(?:(?:annunci|annuncio)\/)?(bo-tc-[\d-]+)(?:\/|$)/i, 'trovacasa'],
  ];
  for (var i = 0; i < rules.length; i++) {
    var rule = rules[i];
    if (host !== rule[0] && !host.endsWith('.' + rule[0])) continue;
    var match = pathname.match(rule[1]);
    if (match) return rule[2] + ':' + match[1];
  }
  return '';
}

  function originKeys(ad) {
    var out = [];
    var i;
    if (Array.isArray(ad.idsOrigine)) {
      for (i = 0; i < ad.idsOrigine.length; i++) {
        var o = ad.idsOrigine[i] || {};
        var pid = ORIGIN_ALIASES[String(o.portale || '').toLowerCase().trim()];
        var oid = String(o.id || '').trim();
        var key = pid && oid ? pid + ':' + oid : '';
        if (key && out.indexOf(key) < 0) out.push(key);
      }
    }
    var k = originKeyFromUrl(ad.urlOrigine);
    if (k && out.indexOf(k) < 0) out.push(k);
    var direct = originKeyFromUrl(ad.url);
    if (direct && out.indexOf(direct) < 0) out.push(direct);
    return out;
  }

  function sameOriginId(a, b) {
    if (!a.id || !b.id) return false;
    var ka = originKeys(a); var kb = originKeys(b);
    if (!ka.length && !kb.length) return false;
    var selfA = a.portale + ':' + a.id;
    var selfB = b.portale + ':' + b.id;
    if (ka.indexOf(selfB) >= 0 || kb.indexOf(selfA) >= 0) return true;
    for (var i = 0; i < ka.length; i++) if (kb.indexOf(ka[i]) >= 0) return true;
    return false;
  }

  // Foto trovit: l'URL è base64url di un JSON con la chiave del file, e
  // l'idIMG (ultimo numero prima di .jpg) È l'id dell'annuncio su mitula.
  function trovitKeyOf(u) {
    if (typeof u !== 'string' || !/images\.trovit\.com\/v1\//i.test(u)) return null;
    var b64 = (u.split('/v1/')[1] || '').split(/[?#]/)[0];
    try {
      if (typeof Buffer !== 'undefined') {
        return JSON.parse(Buffer.from(b64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).key || null;
      }
      // Browser: atob restituisce una stringa binaria, i nomi file sono ASCII.
      var json = decodeURIComponent(escape(atob(b64.replace(/-/g, '+').replace(/_/g, '/'))));
      return JSON.parse(json).key || null;
    } catch (e) { return null; }
  }
  function lifullImgId(urls) {
    for (var i = 0; i < (Array.isArray(urls) ? urls.length : 0); i++) {
      var key = trovitKeyOf(urls[i]);
      var id = key && key.match(/_(\d{10,})(?:i\d+)?\.jpe?g$/i);
      if (id) return id[1];
    }
    return '';
  }

  function sameLifullId(a, b) {
    if (!((a.portale === 'trovit' || a.portale === 'mitula')
      && (b.portale === 'trovit' || b.portale === 'mitula')) || a.portale === b.portale) return false;
    var idNum = function (ad) {
      var m = String(ad.id || '').match(/(\d{10,})$/);
      return m ? m[1] : '';
    };
    var ia = idNum(a); var ib = idNum(b);
    if (!ia || !ib) return false;
    if (ia === ib) return true;
    var ka = lifullImgId([a.foto, ...(Array.isArray(a.fotoLista) ? a.fotoLista : [])]);
    var kb = lifullImgId([b.foto, ...(Array.isArray(b.fotoLista) ? b.fotoLista : [])]);
    if ((ka && ka === ib) || (kb && kb === ia)) return true;
    if (ia.length >= 12 && ib.length >= 12 && ia.slice(0, 12) === ib.slice(0, 12)) {
      var prezzoOk = a.prezzo != null && b.prezzo != null
        && Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) <= 0.20;
      var mqOk = a.superficieMq != null && b.superficieMq != null
        && Math.abs(a.superficieMq - b.superficieMq) <= 4;
      if (prezzoOk && mqOk) return true;
    }
    return false;
  }

  function hamming(hexA, hexB) {
    if (typeof BigInt !== 'function') return 64;
    try {
      var x = BigInt('0x' + hexA) ^ BigInt('0x' + hexB);
      var n = 0;
      while (x) { n += Number(x & BigInt(1)); x >>= BigInt(1); }
      return n;
    } catch (e) { return 64; }
  }

  function samePhoto(a, b) {
    var ha = a.mediaHashes; var hb = b.mediaHashes;
    if (!ha || !hb) return false;
    var shaB = {};
    (hb.sha || []).forEach(function (h) { shaB[h] = 1; });
    var i; var j;
    for (i = 0; i < (ha.sha || []).length; i++) if (shaB[ha.sha[i]]) return true;
    var mqFar = a.superficieMq != null && b.superficieMq != null && Math.abs(a.superficieMq - b.superficieMq) > 3;
    var priceFar = a.prezzo != null && b.prezzo != null && a.prezzo > 0 && b.prezzo > 0
      && Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) > 0.05;
    var za = norm(a.zona); var zb = norm(b.zona);
    var zoneFar = za.length >= 4 && zb.length >= 4 && za !== zb && za.indexOf(zb) < 0 && zb.indexOf(za) < 0;
    var physicalConflict = mqFar || priceFar || zoneFar;
    if (physicalConflict) return false;
    var da = ha.d || []; var db = hb.d || [];
    for (i = 0; i < da.length; i++) for (j = 0; j < db.length; j++) if (hamming(da[i], db[j]) <= 6) return true;
    return false;
  }

  // ---------------------------------------------------------------- coordinate
  function coordDistanceM(a, b) {
    var ok = function (v) { return typeof v === 'number' && isFinite(v); };
    var lonA = a.lon != null ? a.lon : a.lng;
    var lonB = b.lon != null ? b.lon : b.lng;
    var latA = a.lat; var latB = b.lat;
    if (!ok(latA) || !ok(lonA) || !ok(latB) || !ok(lonB)) return null;
    if (!latA || !latB) return null;
    var dx = (lonA - lonB) * 111320 * Math.cos(((latA + latB) / 2) * Math.PI / 180);
    var dy = (latA - latB) * 110540;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function nearCoords(a, b, maxM) {
    var d = coordDistanceM(a, b);
    return d != null && d <= maxM;
  }

  // ---------------------------------------------------------------- comuni / frazioni
  // Nomi delle frazioni dei 3 comuni target (core/frazione-centri.mjs).
  // Il gemello NON legge frazione-cache.json: senza cache una frazione resta
  // sotto il comune dichiarato, quindi `comuneEffettivo` può divergere dal
  // build per gli annunci geocodificati male dagli aggregatori. La verifica
  // duplicati è un suggerimento, non una fusione: l'errore resta ininfluente.
  var FRAZIONI_NOTE = {
    Bologna: ['Bolognina', 'Navile', 'San Donato', 'San Vitale', 'Savena', 'Porto',
      'Saragozza', 'Santo Stefano', 'Murri', 'Mazzini', 'Fossolo', 'Borgo Panigale',
      'Santa Viola', 'Corticella', 'San Ruffillo', 'Centro', 'Centro Storico',
      'Pescarola', 'Noce', 'Lame', 'Barca', 'Battindarno', 'Pilastro', 'Roveri',
      'Quarto Superiore', 'Quarto Inferiore', 'Casteldebole', 'Caserme Rosse',
      'Costa', 'Colli'],
    'San Lazzaro di Savena': ['Idice', 'Cicogna', 'Ponticella', 'Colunga', 'Borgatella', 'Castel de Britti'],
    Pianoro: ['Rastignano', 'Pianoro Vecchio', 'Pianoro Nuovo', 'Pian di Macina',
      'Carteria di Sesto', 'Livergnano', 'Botteghino di Zebio', 'Musiano',
      'Pian di Venola', 'Zebio', 'Gorgognano', 'Crocione', 'Tazzola'],
  };

  function comuneDaFrazione(zona, comuneDichiarato) {
    var raw = String(zona || '').split('/').pop().trim().toLowerCase()
      .replace(/^zona\s+/, '').replace(/\s+/g, ' ');
    if (!raw) return '';
    var c = String(comuneDichiarato || '').trim().toLowerCase();
    var owners = [];
    for (var comune in FRAZIONI_NOTE) {
      if (!Object.prototype.hasOwnProperty.call(FRAZIONI_NOTE, comune)) continue;
      var nomi = FRAZIONI_NOTE[comune];
      for (var i = 0; i < nomi.length; i++) {
        if (nomi[i].toLowerCase() === raw) { owners.push(comune); break; }
      }
    }
    if (owners.length !== 1) return '';
    if (owners[0].toLowerCase() === c) return '';
    return owners[0];
  }

  function comuneEffettivo(ad) {
    return comuneDaFrazione(ad.zona || ad.zonaQuartiere, ad.comune) || ad.comune || '';
  }

  // ---------------------------------------------------------------- indirizzi / piani
  var PORTAL_NAMES = {};
  ['attico it', 'immobiliare it', 'casa it', 'idealista it', 'subito it', 'wikicasa it',
    'bakeca it', 'trovit', 'mitula', 'caasa', 'scheda agenzia', ''].forEach(function (n) { PORTAL_NAMES[n] = 1; });

  var stripCityTail = function (s) {
    return String(s || '')
      .replace(/\s+(emilia romagna|wikicasa it|immobiliare it|idealista it|casa it|attico it)\s*$/, '')
      .replace(/\s+(bologna|pianoro|san lazzaro di savena|bo)\s*$/, '')
      .replace(/\s+(emilia romagna|wikicasa it)\s*$/, '')
      .replace(/\s+(bologna|pianoro|san lazzaro di savena|bo)\s*$/, '')
      .replace(/\s+/g, ' ').trim();
  };
  var streetNameOf = function (s) { return stripCityTail(s).replace(/\s+\d+[a-z]?(?:\s*\d+)?$/, '').trim(); };

  function addrConflictOf(a, b) {
    var ia = stripCityTail(norm(a.indirizzo));
    var ib = stripCityTail(norm(b.indirizzo));
    if (!(ia.length >= 5 && ib.length >= 5) || ia === ib) return false;
    var sa = streetNameOf(ia); var sb = streetNameOf(ib);
    return !(sa.length >= 5 && sa === sb);
  }

  function pianoNum(ad) {
    var p = String(ad.piano || '').toLowerCase();
    if (!p) return null;
    if (/terra|rialzato|seminterr|interrato/.test(p)) return 0;
    var m = p.match(/\d+/);
    return m ? Number(m[0]) : null;
  }
  function pianoConflictOf(a, b) {
    var pa = pianoNum(a); var pb = pianoNum(b);
    return pa != null && pb != null && pa !== pb;
  }

  function civicoTesto(ad) {
    var t = String(ad.descrizione || '').toLowerCase();
    var m = t.match(/\b(?:via|viale|piazza|vicolo|corso|strada)\s+[a-zàèéìòù' ]{3,40}?(?:\s+n\.?\s*|\s*,\s*)(\d{1,4})\b/);
    return m ? m[1] : '';
  }
  function civicoCampo(ad) {
    var m = String(ad.indirizzo || '').match(/(\d{1,4})[a-z]?(?:\s*\/\s*\d+)?\s*(?:,|$)/i);
    return m ? m[1] : '';
  }
  function civicoConflictOf(a, b) {
    var va = civicoCampo(a) || civicoTesto(a);
    var vb = civicoCampo(b) || civicoTesto(b);
    return Boolean(va && vb && va !== vb);
  }

  // ---------------------------------------------------------------- descrizioni
  // I 3-grammi sono costosi (descrizione fino a 2000 caratteri → 2000 slice a
  // ogni confronto) e un annuncio partecipa a decine di confronti: la cache per
  // identità dell'oggetto porta il calcolo da ~1,7 s a ~0,5 s sul corpus dei
  // vincitori. Cache su WeakMap quando disponibile, così il corpus viene
  // rilasciato insieme agli annunci.
  var SHINGLES_CACHE = (typeof WeakMap === 'function') ? new WeakMap() : null;
  var SHINGLES_FALLBACK = [];
  function descShingles(ad) {
    if (SHINGLES_CACHE && ad && typeof ad === 'object') {
      var hit = SHINGLES_CACHE.get(ad);
      if (hit) return hit;
    }
    var t = norm(ad.descrizione)
      .replace(/italiano\s*english\s*(deutsch)?/g, ' ')
      .replace(/mostra tutto/g, ' ')
      .replace(/aggiornato il \d{1,2} \w+ \d{4}/g, ' ')
      .replace(/visualizza foto|molto richiesta|\d+ foto/g, ' ')
      .replace(/\d+ local[ei]\b|\d+ bagn[oi]\b/g, ' ')
      .replace(/\d+ (?:giorni?|settimane?|mesi?|ore?)(?: \d+ (?:giorni?|settimane?|mesi?|ore?))* fa/g, ' ')
      .replace(/\b(?:in|su) (?:casa it|immobiliare it|idealista it|subito it|wikicasa it|bakeca it)\b/g, ' ')
      .replace(/\s+/g, ' ');
    var set = {};
    for (var i = 0; i + 3 <= t.length; i++) set[t.slice(i, i + 3)] = 1;
    if (SHINGLES_CACHE && ad && typeof ad === 'object') SHINGLES_CACHE.set(ad, set);
    else SHINGLES_FALLBACK.push(set);
    return set;
  }
  function descOverlap(a, b, minShort) {
    var m = minShort == null ? 90 : minShort;
    var sa = descShingles(a); var sb = descShingles(b);
    var na = size(sa); var nb = size(sb);
    if (na < 40 || nb < 40) return 0;
    var mn = Math.min(na, nb);
    if (mn < m) return 0;
    if (mn / Math.max(na, nb) < 0.24) return 0;
    var inter = 0;
    for (var k in sa) if (Object.prototype.hasOwnProperty.call(sa, k) && sb[k]) inter++;
    return inter / mn;
  }
  function descJaccard(a, b) {
    var sa = descShingles(a); var sb = descShingles(b);
    var na = size(sa); var nb = size(sb);
    if (na < 40 || nb < 40) return 0;
    var inter = 0;
    for (var k in sa) if (Object.prototype.hasOwnProperty.call(sa, k) && sb[k]) inter++;
    return inter / (na + nb - inter);
  }
  function descContainment(a, b) {
    var sa = descShingles(a); var sb = descShingles(b);
    var na = size(sa); var nb = size(sb);
    if (!na || !nb) return { inter: 0, min: 0 };
    var inter = 0;
    for (var k in sa) if (Object.prototype.hasOwnProperty.call(sa, k) && sb[k]) inter++;
    return { inter: inter, min: Math.min(na, nb) };
  }

  function agencyCompatible(a, b) {
    var x = norm(a.agenzia); var y = norm(b.agenzia);
    if (x && y) return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
    var known = x || y;
    return !PORTAL_NAMES[known];
  }

  var TIPOLOGIA_TITOLO = [
    [/\bmonolocale\b/, 0], [/\bbilocale\b/, 1], [/\btrilocale\b/, 2],
    [/\bquadrilocale\b/, 3], [/\bpentalocale\b/, 4],
  ];
  function tipologiaTitolo(ad) {
    var t = String(ad.titolo || '').trim();
    if (/^descrizione\b/i.test(t)) return null;
    var x = t.toLowerCase();
    for (var i = 0; i < TIPOLOGIA_TITOLO.length; i++) {
      if (TIPOLOGIA_TITOLO[i][0].test(x)) return TIPOLOGIA_TITOLO[i][1];
    }
    return null;
  }

  // ---------------------------------------------------------------- somiglianza
  // REPLICA di core/dedup.mjs:similarity. Ritorna un punteggio 0..1.
  function similarity(a, b) {
    if (!a || !b) return 0;
    if (a.portale === b.portale && a.id === b.id) return 1;
    var tipA = tipologiaTitolo(a); var tipB = tipologiaTitolo(b);
    if (tipA != null && tipB != null && tipA !== tipB) return 0;
    if (sameSharedDbId(a, b)) return 1;
    if (sameOriginId(a, b)) return 1;
    if (sameLifullId(a, b)) return 1;

    var ca = norm(comuneEffettivo(a));
    var cb = norm(comuneEffettivo(b));
    if (ca && cb && ca !== cb) return 0;

    var za = norm(a.zona); var zb = norm(b.zona);
    var zoneConflict = za.length >= 4 && zb.length >= 4 && za !== zb
      && za.indexOf(zb) < 0 && zb.indexOf(za) < 0;

    var priceDiff01 = a.prezzo > 0 && b.prezzo > 0
      ? Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) : null;
    var pianoConflict = pianoConflictOf(a, b);
    var civicoConflict = civicoConflictOf(a, b);

    if (samePhoto(a, b)) return 1;

    var mqNear3 = a.superficieMq != null && b.superficieMq != null
      && Math.abs(a.superficieMq - b.superficieMq) <= 3;
    var textCopy = a.prezzo != null && b.prezzo != null && a.prezzo === b.prezzo
      && (mqNear3 || agencyCompatible(a, b)) && descOverlap(a, b, 70) >= 0.85;
    if (textCopy) return 1;

    if (mqNear3 && !zoneConflict && !pianoConflict && !civicoConflict && nearCoords(a, b, 500)
      && priceDiff01 != null && priceDiff01 <= 0.15) {
      var c1 = descContainment(a, b);
      if (c1.min >= 200) {
        if (c1.inter / c1.min >= 0.75) {
          var sa1 = size(descShingles(a)); var sb1 = size(descShingles(b));
          var jacc1 = c1.inter / (sa1 + sb1 - c1.inter);
          var longText = c1.min > 350;
          if (jacc1 >= (longText ? 0.50 : 0.45)) return 1;
        }
      }
    }

    var priceUnknown = (a.prezzo == null) !== (b.prezzo == null);
    if (priceUnknown && !zoneConflict) {
      var c2 = descContainment(a, b);
      var na2 = size(descShingles(a)); var nb2 = size(descShingles(b));
      var maxS = Math.max(na2, nb2);
      if (c2.min >= 150) {
        var containment = c2.inter / c2.min;
        var jacc2 = c2.inter / (na2 + nb2 - c2.inter);
        if ((containment >= 0.9 && c2.min / maxS >= 0.35) || jacc2 >= 0.5) return 1;
      }
    }

    var pa = a.prezzo; var pb = b.prezzo;
    if (pa == null || pb == null || pa <= 0 || pb <= 0) return 0;
    var priceDiff = Math.abs(pa - pb) / Math.max(pa, pb);

    var ma = a.superficieMq; var mb = b.superficieMq;
    var mqClose = ma != null && mb != null && Math.abs(ma - mb) <= 2;

    var ia = stripCityTail(norm(a.indirizzo));
    var ib = stripCityTail(norm(b.indirizzo));
    var sa = streetNameOf(ia); var sb = streetNameOf(ib);
    var sameAddress = ia.length >= 5 && ia === ib;
    if (addrConflictOf(a, b)) return 0;

    // R1: stesso indirizzo CON civico + mq ±3 + coordinate ≤150 m.
    if (sameAddress && /\d/.test(ia) && mqNear3 && !pianoConflict
      && priceDiff01 != null && priceDiff01 <= 0.15 && nearCoords(a, b, 150)) return 1;
    // R2: copia quasi identica su coordinate ≤200 m (scavalca il veto di zona).
    if (!pianoConflict && !civicoConflict && mqNear3
      && priceDiff01 != null && priceDiff01 <= 0.15 && nearCoords(a, b, 200)) {
      var saT = descShingles(a); var sbT = descShingles(b);
      var minT = Math.min(size(saT), size(sbT));
      if (minT >= 150) {
        var interT = 0;
        for (var k in saT) if (Object.prototype.hasOwnProperty.call(saT, k) && sbT[k]) interT++;
        if (interT / (size(saT) + size(sbT) - interT) >= 0.55) return 1;
      }
    }

    var sameStreet = sa.length >= 5 && sa === sb && (!/\d/.test(ia) || !/\d/.test(ib));
    if (zoneConflict && !sameAddress && !sameStreet) return 0;

    var gateMq = priceDiff <= 0.01 && mqClose;
    var mqFar = ma != null && mb != null && Math.abs(ma - mb) > 3;
    var gateAddr = sameAddress && priceDiff <= 0.02 && !mqFar;
    var gatePrice = priceDiff === 0 && ma != null && mb != null && Math.abs(ma - mb) <= 3;
    if (!gateMq && !gateAddr && !gatePrice) return 0;

    var score = 0.5;
    if (priceDiff === 0) score += 0.15;
    else if (priceDiff <= 0.01) score += 0.1;
    if (mqClose) score += 0.1;
    if (sameAddress) score += 0.15;

    var aa = norm(a.agenzia); var ab = norm(b.agenzia);
    var sameAgency = false;
    if (aa && ab) {
      sameAgency = aa === ab || aa.indexOf(ab) >= 0 || ab.indexOf(aa) >= 0;
      if (sameAgency) score += 0.15; else score -= 0.2;
    }
    if (a.camere != null && b.camere != null) score += a.camere === b.camere ? 0.05 : -0.15;
    if (a.locali != null && b.locali != null) score += a.locali === b.locali ? 0.05 : -0.1;
    var overlap = tokenOverlap(a.titolo, b.titolo);
    score += overlap >= 0.6 ? 0.1 : overlap >= 0.3 ? 0.05 : -0.05;

    var realAgency = sameAgency && !PORTAL_NAMES[aa] && !PORTAL_NAMES[ab];
    var strong = sameAddress || realAgency || overlap >= 0.6 || descJaccard(a, b) >= 0.5;
    if (!strong) score = Math.min(score, 0.7);

    return Math.max(0, Math.min(1, score));
  }

  // ---------------------------------------------------------------- spiegazione
  // Elenco leggibile dei segnali che hanno prodotto il punteggio. Serve a
  // rendere il check "spiegabile": l'operatore vede perché il sistema pensa
  // che due annunci siano lo stesso immobile, non solo un numero.
  function motivi(a, b) {
    var out = [];
    if (sameOriginId(a, b)) out.push({ t: 'stesso ID dichiarato dall\'aggregatore', forte: true });
    if (sameLifullId(a, b)) out.push({ t: 'stesso ID nel database Lifull (trovit↔mitula)', forte: true });
    if (sameSharedDbId(a, b)) out.push({ t: 'stesso ID su database condiviso (tecnocasa↔tecnorete)', forte: true });
    if (samePhoto(a, b)) out.push({ t: 'stessa foto (hash immagine)', forte: true });

    var ia = stripCityTail(norm(a.indirizzo));
    var ib = stripCityTail(norm(b.indirizzo));
    var sameAddress = ia.length >= 5 && ia === ib;
    var sameStreet = !sameAddress && streetNameOf(ia).length >= 5 && streetNameOf(ia) === streetNameOf(ib);
    if (sameAddress) out.push({ t: 'stesso indirizzo', forte: true });
    else if (sameStreet && ia && ib) out.push({ t: 'stessa via (civico diverso o assente)', forte: false });
    else if (ia && ib) out.push({ t: 'indirizzi diversi', forte: false, contro: true });

    if (a.prezzo != null && b.prezzo != null && a.prezzo > 0 && b.prezzo > 0) {
      var dp = Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo);
      if (dp === 0) out.push({ t: 'prezzo identico', forte: false });
      else if (dp <= 0.02) out.push({ t: 'prezzo a ' + (dp * 100).toFixed(1) + '%', forte: false });
      else out.push({ t: 'prezzo diverso del ' + (dp * 100).toFixed(0) + '%', forte: false, contro: true });
    } else {
      out.push({ t: 'prezzo mancante su un lato', forte: false, contro: true });
    }

    if (a.superficieMq != null && b.superficieMq != null) {
      var dm = a.superficieMq - b.superficieMq;
      if (dm === 0) out.push({ t: 'stessa superficie (' + a.superficieMq + ' m²)', forte: false });
      else out.push({ t: 'm² ' + a.superficieMq + ' vs ' + b.superficieMq + (Math.abs(dm) <= 3 ? '' : ' (distanti)'), forte: false, contro: Math.abs(dm) > 3 });
    }

    var za = norm(a.zona); var zb = norm(b.zona);
    if (za && zb) {
      if (za === zb) out.push({ t: 'stessa zona', forte: false });
      else if (za.indexOf(zb) >= 0 || zb.indexOf(za) >= 0) out.push({ t: 'zone compatibili', forte: false });
      else out.push({ t: 'zone diverse', forte: false, contro: true });
    }

    var aa = norm(a.agenzia); var ab = norm(b.agenzia);
    if (aa && ab) {
      if (aa === ab || aa.indexOf(ab) >= 0 || ab.indexOf(aa) >= 0) out.push({ t: 'stessa agenzia', forte: false });
      else out.push({ t: 'agenzie diverse', forte: false, contro: true });
    }

    var ov = tokenOverlap(a.titolo, b.titolo);
    if (ov >= 0.6) out.push({ t: 'titoli quasi identici', forte: true });
    else if (ov >= 0.3) out.push({ t: 'titoli simili', forte: false });

    var jac = descJaccard(a, b);
    if (jac >= 0.5) out.push({ t: 'descrizione copiata', forte: true });
    else if (jac >= 0.3) out.push({ t: 'descrizioni simili', forte: false });

    if (pianoConflictOf(a, b)) out.push({ t: 'piani diversi', forte: false, contro: true });
    if (civicoConflictOf(a, b)) out.push({ t: 'civici diversi', forte: false, contro: true });
    var tipA = tipologiaTitolo(a); var tipB = tipologiaTitolo(b);
    if (tipA != null && tipB != null && tipA !== tipB) out.push({ t: 'tipologie diverse (mono/bilocale…)', forte: false, contro: true });

    return out;
  }

  // ---------------------------------------------------------------- corpus
  // Normalizza un annuncio del corpus nel formato minimo che serve al motore.
  // `fonte` dice da dove arriva: 'global' (vincitore di dedup) o 'portale'
  // (riga grezza di portals[].ads, che il dedup può aver scartato).
  function normalizzaAd(ad, fonte, portale) {
    return {
      id: String(ad.id == null ? '' : ad.id),
      portale: ad.portale || portale || '',
      titolo: ad.titolo || '',
      comune: ad.comune || '',
      zona: ad.zona || '',
      indirizzo: ad.indirizzo || '',
      prezzo: ad.prezzo != null ? Number(ad.prezzo) : null,
      superficieMq: ad.superficieMq != null ? Number(ad.superficieMq) : null,
      locali: ad.locali != null ? Number(ad.locali) : null,
      camere: ad.camere != null ? Number(ad.camere) : null,
      piano: ad.piano != null ? String(ad.piano) : '',
      agenzia: ad.agenzia || '',
      descrizione: ad.descrizione || '',
      lat: ad.lat, lon: ad.lon,
      url: ad.url || '',
      urlOrigine: ad.urlOrigine || '',
      foto: ad.foto, fotoLista: ad.fotoLista,
      mediaHashes: ad.mediaHashes,
      idsOrigine: ad.idsOrigine,
      // Gemelli che il build ha GIÀ fuso in questo annuncio (payload.fonti):
      // servono a non ri-segnalare come "possibile duplicato" ciò che il build
      // ha già deciso. Elenco di chiavi "portale:id".
      fontiChiavi: Array.isArray(ad.fonti)
        ? ad.fonti.map(function (f) { return (f && f.portale && f.id) ? String(f.portale) + ':' + String(f.id) : ''; }).filter(Boolean)
        : [],
      // URL delle fonti gemelle: servono alla ricerca LIKE sugli annunci
      // originali (oltre a url e urlOrigine).
      fontiUrls: Array.isArray(ad.fonti)
        ? ad.fonti.map(function (f) { return (f && f.url) ? String(f.url) : ''; }).filter(Boolean)
        : [],
      _fonte: fonte,
      _portale: ad.portale || portale || '',
      _raw: ad,
    };
  }
  function chiave(ad) { return (ad._portale || ad.portale) + ':' + ad.id; }

  // Costruisce il corpus completo dai dati del sito.
  // payload.global.ads = vincitori del dedup; payload.portals[].ads = TUTTI gli
  // annunci raccolti (compresi i gemelli che il build ha fuso e non espone più).
  function corpus(payload, opts) {
    var o = opts || {};
    var out = [];
    var visti = {};
    var i; var j;
    if (!o.soloPortali && payload && payload.global && Array.isArray(payload.global.ads)) {
      for (i = 0; i < payload.global.ads.length; i++) {
        var g = normalizzaAd(payload.global.ads[i], 'global');
        var kg = chiave(g);
        if (visti[kg]) continue;
        visti[kg] = 1;
        out.push(g);
      }
    }
    var portals = (payload && Array.isArray(payload.portals)) ? payload.portals : [];
    for (i = 0; i < portals.length; i++) {
      var p = portals[i] || {};
      var ads = Array.isArray(p.ads) ? p.ads : [];
      for (j = 0; j < ads.length; j++) {
        var a = normalizzaAd(ads[j], 'portale', p.id);
        var k = chiave(a);
        if (visti[k]) continue;
        visti[k] = 1;
        out.push(a);
      }
    }
    // Every member knows the already decided group, including raw portal rows.
    var groups = {};
    out.filter(function (ad) { return ad._fonte === 'global'; }).forEach(function (ad) {
      var keys = [chiave(ad)].concat(ad.fontiChiavi).filter(function (k, i, all) { return all.indexOf(k) === i; });
      keys.forEach(function (key) { groups[key] = keys; });
    });
    out.forEach(function (ad) { if (groups[chiave(ad)]) ad.fontiChiavi = groups[chiave(ad)].slice(); });
    return out;
  }

  // ---------------------------------------------------------------- candidati
  // Indice per trovare in O(1) le chiavi "definitive" (ID d'origine, Lifull,
  // DB condiviso) senza confrontare tutte le coppie.
  function indiceChiavi(pool) {
    var idx = {};
    function add(k, i) { if (!k) return; if (!idx[k]) idx[k] = []; idx[k].push(i); }
    for (var i = 0; i < pool.length; i++) {
      var ad = pool[i];
      if (ad.id) add(ad.portale + ':' + ad.id, i);
      var ok = originKeys(ad);
      for (var j = 0; j < ok.length; j++) add('o|' + ok[j], i);
      if (ad.portale === 'trovit' || ad.portale === 'mitula') {
        var m = String(ad.id || '').match(/(\d{10,})$/);
        if (m) {
          add('l|' + m[1], i);
          if (m[1].length >= 12) add('lp|' + m[1].slice(0, 12), i);
        }
        var img = lifullImgId([ad.foto, ...(Array.isArray(ad.fotoLista) ? ad.fotoLista : [])]);
        if (img) add('l|' + img, i);
      }
    }
    return idx;
  }

  // Coppie candidate: blocking per comune effettivo + bucket di prezzo (2k, con
  // i ±1 bucket del build) più le coppie a identità dichiarata. Non è il
  // prodotto cartesiano: su 444 annunci confronta ~11k coppie invece di 98k,
  // e il costo resta ~0.5 s a freddo, poi in cache.
  function coppieCandidate(pool) {
    var pairs = [];
    var seen = {};
    function push(i, j) {
      if (i === j) return;
      var k = i < j ? i + ':' + j : j + ':' + i;
      if (seen[k]) return;
      seen[k] = 1;
      pairs.push(i < j ? [i, j] : [j, i]);
    }
    var i; var j;
    // 1) identità dichiarata
    var idx = indiceChiavi(pool);
    for (var key in idx) {
      if (!Object.prototype.hasOwnProperty.call(idx, key)) continue;
      var list = idx[key];
      if (list.length < 2) continue;
      for (i = 0; i < list.length; i++) for (j = i + 1; j < list.length; j++) push(list[i], list[j]);
    }
    // 2) bucket comune + prezzo
    var buckets = {};
    for (i = 0; i < pool.length; i++) {
      var ad = pool[i];
      if (ad.prezzo == null || !(ad.prezzo > 0)) continue;
      var ck = norm(comuneEffettivo(ad));
      var base = Math.round(ad.prezzo / 2000);
      for (var off = -1; off <= 1; off++) {
        var bk = ck + '|' + (base + off);
        if (!buckets[bk]) buckets[bk] = [];
        buckets[bk].push(i);
      }
    }
    for (var b in buckets) {
      if (!Object.prototype.hasOwnProperty.call(buckets, b)) continue;
      var l2 = buckets[b];
      for (i = 0; i < l2.length; i++) for (j = i + 1; j < l2.length; j++) push(l2[i], l2[j]);
    }
    return pairs;
  }

  // Mappa chiave → [{ chiave, punteggio, motivi }] per i duplicati sospetti.
  // `soglia` default SOGLIA_SOSPETTO (0.65): sopra si segnala, sotto è rumore.
  // Un candidato è "nuovo" se il build non lo ha già fuso dentro l'annuncio
  // (o viceversa): quelli stanno in `payload.fonti` e il dedup li ha già
  // valutati. Senza questo filtro il badge segnalerebbe 1241 annunci su 1444,
  // di cui 1125 con punteggio 1.00 — cioè esattamente i cluster già decisi.
  function giaFuso(ad, altro) {
    var ka = chiave(ad); var kb = chiave(altro);
    var fa = ad.fontiChiavi || []; var fb = altro.fontiChiavi || [];
    return fa.indexOf(kb) >= 0 || fb.indexOf(ka) >= 0;
  }

  // Filtra i candidati già decisi dal build. `filtra` default true: il pannello
  // deve mostrare solo le coppie ancora aperte.
  function soloNuovi(candidati, target, opts) {
    var o = opts || {};
    if (o.includiFusi) return candidati;
    var out = [];
    for (var i = 0; i < candidati.length; i++) {
      if (!giaFuso(target, candidati[i].ad)) out.push(candidati[i]);
    }
    return out;
  }

  function sospetti(pool, opts) {
    var o = opts || {};
    var soglia = o.soglia == null ? SOGLIA_SOSPETTO : o.soglia;
    var pairs = coppieCandidate(pool);
    var map = {};
    function add(i, j, s) {
      var A = pool[i]; var B = pool[j];
      var ka = chiave(A); var kb = chiave(B);
      var det = motivi(A, B);
      if (!map[ka]) map[ka] = [];
      map[ka].push({ chiave: kb, ad: B, punteggio: s, motivi: det });
      if (!map[kb]) map[kb] = [];
      map[kb].push({ chiave: ka, ad: A, punteggio: s, motivi: det });
    }
    for (var p = 0; p < pairs.length; p++) {
      var i = pairs[p][0]; var j = pairs[p][1];
      var A = pool[i]; var B = pool[j];
      var s = similarity(A, B);
      if (s >= soglia && !giaFuso(A, B)) add(i, j, s);
    }
    for (var k in map) {
      if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
      map[k].sort(function (x, y) { return y.punteggio - x.punteggio; });
    }
    return map;
  }

  // Candidati di UN annuncio su tutto il corpus. Ritorna la stessa forma di
  // `sospetti()[chiave]`. Usa lo stesso blocking, quindi non perde le coppie
  // fuori bucket solo se hanno un'identità dichiarata (che è il caso forte).
  function candidatiDi(target, pool, opts) {
    var o = opts || {};
    var soglia = o.soglia == null ? SOGLIA_SOSPETTO : o.soglia;
    var kt = chiave(target);
    var out = [];
    var idx = indiceChiavi(pool);
    var vicini = {};
    function marca(i) { vicini[i] = 1; }
    // identità dichiarata: stesso ID, stesso origin, stesso Lifull
    if (target.id) (idx[target.portale + ':' + target.id] || []).forEach(marca);
    originKeys(target).forEach(function (k) { (idx['o|' + k] || []).forEach(marca); });
    if (target.portale === 'trovit' || target.portale === 'mitula') {
      var m = String(target.id || '').match(/(\d{10,})$/);
      if (m) {
        (idx['l|' + m[1]] || []).forEach(marca);
        if (m[1].length >= 12) (idx['lp|' + m[1].slice(0, 12)] || []).forEach(marca);
      }
      var img = lifullImgId([target.foto, ...(Array.isArray(target.fotoLista) ? target.fotoLista : [])]);
      if (img) (idx['l|' + img] || []).forEach(marca);
    }
    // stessi bucket comune+prezzo del target
    var ck = norm(comuneEffettivo(target));
    var ma = target.superficieMq;
    for (var i = 0; i < pool.length; i++) {
      var ad = pool[i];
      if (ad === target || chiave(ad) === kt) continue;
      if (ad.prezzo != null && target.prezzo != null && target.prezzo > 0) {
        var base = Math.round(target.prezzo / 2000);
        var b = Math.round(ad.prezzo / 2000);
        if (Math.abs(b - base) <= 1 && norm(comuneEffettivo(ad)) === ck) {
          // gate morbido sui mq: oltre 8 m² di scarto non è lo stesso immobile
          if (ma == null || ad.superficieMq == null || Math.abs(ma - ad.superficieMq) <= 8) marca(i);
          else continue;
        }
      }
      if (vicini[i]) continue;
      // comune diverso e nessuna identità dichiarata: niente confronto
      if (norm(comuneEffettivo(ad)) !== ck && !vicini[i]) continue;
      if (ma != null && ad.superficieMq != null && Math.abs(ma - ad.superficieMq) > 8) continue;
      // stesso comune ma prezzo lontano: confronta solo se il prezzo manca
      if (ad.prezzo != null && target.prezzo != null && target.prezzo > 0) {
        var dp = Math.abs(ad.prezzo - target.prezzo) / Math.max(ad.prezzo, target.prezzo);
        if (dp > 0.25) continue;
      }
      marca(i);
    }
    for (var key in vicini) {
      if (!Object.prototype.hasOwnProperty.call(vicini, key)) continue;
      var other = pool[Number(key)];
      if (!other || chiave(other) === kt) continue;
      var s = similarity(target, other);
      if (s < soglia) continue;
      // i gemelli già decisi dal build non sono "sospetti": a meno che
      // l'operatore non voglia vederli (includiFusi).
      if (!o.includiFusi && giaFuso(target, other)) continue;
      out.push({ chiave: chiave(other), ad: other, punteggio: s, motivi: motivi(target, other) });
    }
    out.sort(function (x, y) { return y.punteggio - x.punteggio; });
    return out;
  }

  // ---------------------------------------------------------------- ricerca titoli
  // Ricerca libera su TUTTO il corpus (non solo la vista corrente): serve a
  // rispondere a "questo titolo esiste già da qualche altra parte?" anche per
  // gli annunci che il dedup ha già fuso o che sono stati scartati.
  // Search preserves house numbers and ignores generic street words.
  function paroleRicerca(text) {
    var stop = /^(di|del|della|delle|dei|degli|dello|da|dal|dalla|dalle|a|al|alla|alle|in|su|il|la|lo|le|i|gli|un|una)$/;
    return norm(text).split(/\s+/).filter(function (w) { return w && !stop.test(w); });
  }
  // LIKE sugli URL: sottostringa case-insensitive, non parole intere (gli URL
  // contengono punteggiatura, numeri e protocolli che `norm()` distruggerebbe).
  function normUrl(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function paroleUrl(query) {
    return normUrl(query).split(/\s+/).filter(Boolean);
  }
  // Tutti gli URL dell'annuncio: link corrente, URL originario e URL delle
  // fonti gemelle (globali e portali grezzi).
  function urlAnnuncio(ad) {
    var urls = [];
    function add(u) { if (u && urls.indexOf(String(u)) < 0) urls.push(String(u)); }
    add(ad.url);
    add(ad.urlOrigine);
    (Array.isArray(ad.fontiUrls) ? ad.fontiUrls : []).forEach(add);
    (Array.isArray(ad.fonti) ? ad.fonti : []).forEach(function (f) { if (f) add(f.url); });
    return urls;
  }
  function cercaTitoli(pool, query, opts) {
    var o = opts || {}, tokens = paroleRicerca(query);
    if (!tokens.length) return [];
    var urlTokens = paroleUrl(query);
    var queryUrl = normUrl(query).trim();
    var out = [];
    pool.forEach(function (ad) {
      var fields = ['titolo', 'indirizzo', 'zona'];
      var matchTesto = false;
      for (var i = 0; i < fields.length; i++) {
        var words = paroleRicerca(ad[fields[i]]);
        if (tokens.every(function (t) { return words.indexOf(t) >= 0; })) {
          out.push({ ad: ad, punteggio: norm(ad[fields[i]]) === norm(query) ? 1 : 0.95 - i * 0.05,
            campo: fields[i], chiave: chiave(ad) });
          matchTesto = true;
          break;
        }
      }
      if (matchTesto || !urlTokens.length) return;
      var urls = urlAnnuncio(ad);
      for (var u = 0; u < urls.length; u++) {
        var nurl = normUrl(urls[u]);
        if (urlTokens.every(function (t) { return nurl.indexOf(t) >= 0; })) {
          out.push({ ad: ad, punteggio: nurl === queryUrl ? 0.9 : 0.85,
            campo: 'url', url: urls[u], chiave: chiave(ad) });
          break;
        }
      }
    });
    out.sort(function (a, b) { return b.punteggio - a.punteggio || String(a.ad.titolo).localeCompare(String(b.ad.titolo), 'it'); });
    return out.slice(0, o.limite == null ? 400 : o.limite);
  }

  function indirizzoVerifica(ad) {
    var text = String(ad.indirizzo || '').trim();
    if (!text) {
      var match = String(ad.titolo || '').match(/\b(?:via|viale|piazza|piazzale|vicolo|largo|strada|corso)\s+[^,;]+?(?:,\s*|\s+)(\d{1,4}[a-z]?(?:\/[a-z0-9]+)?)\b/i);
      if (match) text = match[0];
    }
    var normalized = stripCityTail(norm(text));
    var civic = normalized.match(/\s(\d{1,4}[a-z]?(?:\s[a-z])?)$/);
    return { text: text, street: civic ? normalized.slice(0, -civic[0].length) : normalized, civic: civic ? civic[1] : '', normalized: normalized };
  }

  // Stricter than similarity: a title or a shared building never proves identity.
  function pianoVerifica(ad) {
    var p = String(ad.piano ?? '').toLowerCase();
    if (/seminterr/.test(p)) return -1;
    if (/interrato/.test(p)) return -2;
    if (/rialzato/.test(p)) return 0.5;
    if (/terra/.test(p)) return 0;
    var match = p.match(/-?\d+/);
    return match ? Number(match[0]) : null;
  }
  function verificaIdentita(a, b) {
    var conflicts = [], evidence = [], aa = indirizzoVerifica(a), ab = indirizzoVerifica(b);
    var ca = norm(comuneEffettivo(a)), cb = norm(comuneEffettivo(b));
    if (ca && cb && ca !== cb) conflicts.push('comuni diversi');
    if (aa.street && ab.street && aa.street !== ab.street) conflicts.push('vie diverse');
    if (aa.civic && ab.civic && aa.civic !== ab.civic) conflicts.push('civici diversi');
    var pa = pianoVerifica(a), pb = pianoVerifica(b);
    if (pa != null && pb != null && pa !== pb) conflicts.push('piani diversi');
    var ta = tipologiaTitolo(a), tb = tipologiaTitolo(b);
    if (ta != null && tb != null && ta !== tb) conflicts.push('tipologie diverse');
    if (a.camere != null && b.camere != null && a.camere !== b.camere) conflicts.push('camere discordanti');
    var mqNear = a.superficieMq > 0 && b.superficieMq > 0 && Math.abs(a.superficieMq - b.superficieMq) <= 3;
    if (a.superficieMq > 0 && b.superficieMq > 0 && !mqNear) conflicts.push('superfici discordanti');
    var distance = coordDistanceM(a, b);
    if (distance != null && distance > 1000) conflicts.push('coordinate distanti oltre 1 km');
    if (sameOriginId(a, b)) evidence.push('stesso annuncio di origine');
    if (sameSharedDbId(a, b)) evidence.push('stesso ID nel database condiviso');
    var na = String(a.id || '').match(/(\d{10,})$/), nb = String(b.id || '').match(/(\d{10,})$/);
    if (sameLifullId(a, b) && na && nb && na[1] === nb[1]) evidence.push('stesso ID Lifull completo');
    var priceNear = a.prezzo > 0 && b.prezzo > 0 && Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) <= 0.15;
    var hashes = {};
    (a.mediaHashes?.sha || []).forEach(function (h) { if ((b.mediaHashes?.sha || []).indexOf(h) >= 0) hashes[h] = 1; });
    if (size(hashes) >= 2 && mqNear && priceNear) evidence.push('almeno due foto identiche e dati fisici compatibili');
    var copied = descContainment(a, b), jaccard = descJaccard(a, b);
    var location = aa.civic && aa.normalized === ab.normalized || distance != null && distance <= 200;
    if (mqNear && priceNear && copied.min >= 150 && jaccard >= 0.8 && copied.inter / copied.min >= 0.9
      && (location || copied.min >= 300 && jaccard >= 0.9)) evidence.push('descrizione quasi identica e dati fisici compatibili');
    return { comprovata: evidence.length > 0 && conflicts.length === 0, prove: evidence, conflitti: conflicts,
      stessoIndirizzo: Boolean(aa.street && aa.street === ab.street && aa.civic && aa.civic === ab.civic),
      stessaVia: Boolean(aa.street && aa.street === ab.street) };
  }

  function verificaDi(target, pool) {
    var known = [], proven = [], suspects = [], address = [], candidates = {};
    var at = indirizzoVerifica(target);
    candidatiDi(target, pool, { includiFusi: true }).forEach(function (r) { candidates[r.chiave] = r; });
    pool.forEach(function (ad) {
      var key = chiave(ad);
      if (key === chiave(target)) return;
      var fused = giaFuso(target, ad), match = candidates[key], other = indirizzoVerifica(ad);
      var identity = sameOriginId(target, ad) || sameSharedDbId(target, ad) || sameLifullId(target, ad) || samePhoto(target, ad);
      var physical = target.superficieMq > 0 && ad.superficieMq > 0 && Math.abs(target.superficieMq - ad.superficieMq) <= 3
        && target.prezzo > 0 && ad.prezzo > 0 && Math.abs(target.prezzo - ad.prezzo) / Math.max(target.prezzo, ad.prezzo) <= 0.15
        && nearCoords(target, ad, 200);
      if (!fused && !match && !identity && !physical && !(at.street && at.street === other.street)) return;
      var proof = verificaIdentita(target, ad);
      var row = { ad: ad, chiave: key, punteggio: match ? match.punteggio : similarity(target, ad),
        motivi: match ? match.motivi : motivi(target, ad), verifica: proof };
      if (fused) known.push(row);
      else if (proof.comprovata) proven.push(row);
      else if (match || !proof.stessaVia) suspects.push(row);
      else address.push(row);
    });
    return { target: target, raggruppati: known, comprovati: proven, sospetti: suspects, indirizzo: address };
  }

  return {
    // soglie
    SOGLIA_BUILD: SOGLIA_BUILD,
    SOGLIA_SOSPETTO: SOGLIA_SOSPETTO,
    SOGLIA_BADGE: SOGLIA_BADGE,
    // primitive
    norm: norm,
    titleTokens: titleTokens,
    tokenOverlap: tokenOverlap,
    comuneEffettivo: comuneEffettivo,
    coordDistanceM: coordDistanceM,
    originKeys: originKeys,
    originKeyFromUrl: originKeyFromUrl,
    lifullImgId: lifullImgId,
    chiave: chiave,
    // motore
    similarity: similarity,
    motivi: motivi,
    // corpus
    corpus: corpus,
    normalizzaAd: normalizzaAd,
    coppieCandidate: coppieCandidate,
    sospetti: sospetti,
    candidatiDi: candidatiDi,
    verificaDi: verificaDi,
    verificaIdentita: verificaIdentita,
    indirizzoVerifica: indirizzoVerifica,
    giaFuso: giaFuso,
    cercaTitoli: cercaTitoli,
  };
}));
