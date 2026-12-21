/* Scala del carattere del radar (accessibilita' da smartphone).

   Il sito e' pensato per essere letto in mobilita': 14px di base vanno bene su
   desktop ma su uno schermo da 390px, con la pagina non zoomabile oltre il
   `initial-scale=1` (o con lo zoom bloccato dal browser/OS), le tabelle diventano
   illeggibili. Qui si espone una scala PERCENTUALE persistita che il CSS applica
   tramite la custom property `--fs`:

       body { font: calc(14px * var(--fs))/1.45 ... }
       ...  font-size: calc(12.5px * var(--fs))

   Scelta di design: si scala il TESTO, non il layout. `--fs` moltiplica solo le
   `font-size`, quindi celle, colonne e pannelli si adattano da soli (il testo
   cresce, i bordi no) e la pagina resta larga 100vw — niente scroll orizzontale
   nuovo, che lo zoom del browser invece introduce sempre.

   Limiti espliciti: 75%-150%. Sopra 100% passi del 10% (testo piu' grande per
   smartphone); sotto, due tacche compatte 90% e 75% per chi vuole piu' colonne
   a schermo. Oltre 150% le tabelle a 14 colonne diventano ingestibili anche
   perche' non c'e' reflow delle colonne.

   Il modulo e' caricato PRIMA del CSS (come theme.js) per applicare la scala
   senza flash: il valore vive in localStorage (radar-fs), default 100%. */
(function () {
  'use strict';
  var KEY = 'radar-fs';
  var MIN = 75, MAX = 150, DEFAULT = 100;
  // Scala non uniforme: 75/90 (compatte) + 100->150 a passi di 10.
  var LEVELS = [75, 90, 100, 110, 120, 130, 140, 150];

  // Un valore fuori scala si aggancia al livello piu' vicino; se e' assente o non
  // e' un numero (storage manomesso) torna al default. Non rompe mai il CSS.
  // Attenzione: Number(null) e Number('') valgono 0, quindi il vuoto va escluso
  // prima della conversione, altrimenti il primo avvio partirebbe dal minimo.
  function normalizza(v) {
    if (v === null || v === undefined || String(v).trim() === '') return DEFAULT;
    var n = Number(v);
    if (!isFinite(n)) return DEFAULT;
    var best = LEVELS[0], diff = Math.abs(n - best);
    for (var i = 1; i < LEVELS.length; i++) {
      var d = Math.abs(n - LEVELS[i]);
      if (d < diff) { diff = d; best = LEVELS[i]; }
    }
    return best;
  }
  function valido(v) {
    var n = normalizza(v);
    return n >= MIN && n <= MAX ? n : DEFAULT;
  }

  var saved = DEFAULT;
  try { saved = valido(localStorage.getItem(KEY)); } catch (e) { /* storage assente */ }

  function applica(v) {
    var n = valido(v);
    // --fs in forma decimale: 1, 1.1, ... Il CSS la moltiplica per i px.
    document.documentElement.style.setProperty('--fs', String(n / 100));
    document.documentElement.setAttribute('data-fs', String(n));
    try { localStorage.setItem(KEY, String(n)); } catch (e) { /* storage assente */ }
    return n;
  }

  applica(saved);

  window.RADAR_FONT = {
    LEVELS: LEVELS.slice(),
    MIN: MIN,
    MAX: MAX,
    DEFAULT: DEFAULT,
    // Valore corrente (numero intero percentuale).
    current: function () { return normalizza(document.documentElement.getAttribute('data-fs')); },
    apply: applica,
    // Etichetta leggibile per il selettore: "75% (molto piccolo)",
    // "90% (piccolo)", "100% (normale)", "120% (grande)", "150% (molto grande)".
    label: function (v) {
      var n = normalizza(v);
      if (n === 100) return '100% (normale)';
      if (n < 100) return n + '% ' + (n <= 80 ? '(molto piccolo)' : '(piccolo)');
      if (n >= 140) return n + '% (molto grande)';
      return n + '% (grande)';
    },
    // HTML delle <option>, cosi' app.js non duplica le etichette.
    options: function (sel) {
      var cur = normalizza(sel == null ? document.documentElement.getAttribute('data-fs') : sel);
      return LEVELS.map(function (n) {
        return '<option value="' + n + '"' + (n === cur ? ' selected' : '') + '>' + this.label(n) + '</option>';
      }, this).join('');
    },
  };
})();