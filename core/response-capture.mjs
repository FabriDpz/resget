// Cattura PASSIVA delle response JSON che la pagina già riceve (XHR/fetch).
// Policy D4: nessuna richiesta extra, solo ascolto di page.on('response').
// Additivo: se non cattura nulla, il chiamante usa il percorso DOM esistente.
//
// Uso:
//   const cap = attachResponseCapture(page, { urlPattern: /api|graphql|search/i });
//   ... navigazione normale ...
//   cap.entries  // [{ url, at, body }] bounded (maxEntries, scarta i più vecchi)
//   cap.stop()   // rimuove il listener
//
// No-op sicuro: response.json() in try/catch (mai throw), pagina che naviga o
// chiude non rompe nulla, stop() idempotente.

export function attachResponseCapture(page, { urlPattern, maxEntries = 50, log = () => {} } = {}) {
  const entries = [];
  let stopped = false;
  // Clona il pattern senza flag 'g' (test con lastIndex sarebbe stateful).
  const re = urlPattern instanceof RegExp
    ? new RegExp(urlPattern.source, urlPattern.flags.replace(/g/g, ''))
    : new RegExp(String(urlPattern || ''), 'i');
  const cap = Math.max(1, maxEntries || 50);

  const onResponse = async (response) => {
    if (stopped) return;
    try {
      const url = response.url();
      if (!re.test(url)) return;
      const headers = typeof response.headers === 'function' ? response.headers() : (response.headers || {});
      const ct = String(headers['content-type'] || '');
      if (!/json/i.test(ct)) return;
      const body = await response.json(); // può throw (body consumato/non-JSON): assorbito
      if (stopped) return;
      entries.push({ url, at: Date.now(), body });
      while (entries.length > cap) entries.shift();
    } catch {
      // mai propagare: il capture è puramente additivo
    }
  };

  try { page.on('response', onResponse); } catch { /* pagina già chiusa */ }

  const stop = () => {
    if (stopped) return;
    stopped = true;
    try {
      if (typeof page.off === 'function') page.off('response', onResponse);
      else if (typeof page.removeListener === 'function') page.removeListener('response', onResponse);
    } catch { /* no-op */ }
  };

  return { entries, stop };
}