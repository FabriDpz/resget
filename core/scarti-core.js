/* Scarti manuali — nucleo condiviso browser (window.RADAR_SCARTI).
 * STESSA logica di core/scarti.mjs (testata con node test-scarti.mjs):
 * il sito è vanilla senza bundler, quindi il browser usa questo gemello UMD.
 * Ogni modifica alle regole va replicata in ENTRAMBI i file. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (root) root.RADAR_SCARTI = factory();
}(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function scartoKey(x) {
    var p = String((x && x.portale) || '').trim();
    var id = String((x && x.id) != null ? x.id : '').trim();
    return p && id ? p + ':' + id : '';
  }

  function normUrl(u) {
    return String(u || '').split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
  }

  function chiaviAd(a) {
    var out = [];
    var k = scartoKey(a);
    if (k) out.push(k);
    var fonti = (a && a.fonti) || [];
    for (var i = 0; i < fonti.length; i++) {
      var fk = scartoKey(fonti[i]);
      if (fk && out.indexOf(fk) < 0) out.push(fk);
    }
    return out;
  }

  function isScartato(a, scarti) {
    if (!a || !scarti || typeof scarti !== 'object') return false;
    var chiavi = chiaviAd(a);
    for (var i = 0; i < chiavi.length; i++) if (scarti[chiavi[i]]) return true;
    var urls = [a.url, a.urlOrigine].concat(((a.fonti || []).map(function (f) { return f.url; })))
      .map(normUrl).filter(Boolean);
    if (!urls.length) return false;
    return Object.keys(scarti).some(function (k) {
      var s = scarti[k];
      return s && s.url && urls.indexOf(normUrl(s.url)) >= 0;
    });
  }

  // Nome neutro della stessa regola: usato dai registri che condividono le
  // chiavi degli scarti senza condividerne il significato (★ preferiti, 🏠 visitati).
  function isMarcato(a, registro) {
    return isScartato(a, registro);
  }

  function normalizeScarti(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      var v = raw[k];
      if (!/^[a-z0-9._-]+:.+$/i.test(k) || !v || typeof v !== 'object') return;
      out[k] = {
        motivo: String(v.motivo || '').slice(0, 200),
        data: String(v.data || '').slice(0, 10),
        url: String(v.url || '').slice(0, 500),
        titolo: String(v.titolo || '').slice(0, 200),
      };
    });
    return out;
  }

  return { scartoKey: scartoKey, normUrl: normUrl, chiaviAd: chiaviAd, isScartato: isScartato, isMarcato: isMarcato, normalizeScarti: normalizeScarti };
}));