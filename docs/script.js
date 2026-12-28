/* =========================================================
   Calculatrice de Durée — logique complète (JS vanilla)
   Aucune dépendance. Tout tourne en local dans le navigateur.
   ========================================================= */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var DAY_MS = 86400000;

  /** Abonne un élément s'il existe. Les pages spécialisées — la journée coupée,
      par exemple — ne portent pas le calculateur principal : sans cette
      précaution, un seul abonnement sur un élément absent interromprait tout
      le script, menus et thème compris. */
  function on(cible, ev, fn, capture) {
    var el = typeof cible === 'string' ? $(cible) : cible;
    if (el) el.addEventListener(ev, fn, capture);
  }

  /** Le calculateur à quatre onglets n'est pas sur toutes les pages. */
  var A_CALC = !!document.querySelector('#calculatrice');

  /* Un nombre sans unité vaut des heures — sauf sur la page qui sert à
     convertir des minutes, où taper « 45 » pour obtenir 45 heures est
     exactement le contraire de ce qu'on venait chercher. La page le déclare
     par un attribut plutôt que par son adresse. */
  var UNITE_NUE = document.body && document.body.dataset.unite === 'min' ? 60 : 3600;

  /* ---------------------------------------------------------
     1. Formatage
     --------------------------------------------------------- */
  function nf(n, dec) {
    return n.toLocaleString('fr-FR', { minimumFractionDigits: dec || 0, maximumFractionDigits: dec === undefined ? 0 : dec });
  }

  /** Secondes → "4h 15min" / "−1h 05min 30s" / "12min"
      Avec `avecMs`, la partie décimale de la seconde est rendue : "1min 30s 250ms". */
  function fmtHMS(sec, avecMs) {
    var neg = sec < 0, abs = Math.abs(sec), ms = 0;
    if (avecMs) {
      ms = Math.round((abs - Math.floor(abs)) * 1000);
      abs = Math.floor(abs);
      if (ms === 1000) { ms = 0; abs += 1; } // arrondi qui déborde
    } else {
      abs = Math.round(abs);
    }
    var h = Math.floor(abs / 3600), m = Math.floor((abs % 3600) / 60), r = abs % 60;
    var out = '';
    if (h) out = nf(h) + 'h ' + String(m).padStart(2, '0') + 'min';
    else if (m) out = m + 'min';
    if (r) out += out ? ' ' + String(r).padStart(2, '0') + 's' : r + 's';
    if (ms) out += out ? ' ' + ms + 'ms' : ms + 'ms';
    if (!out) out = '0min';
    return (neg ? '−' : '') + out;
  }

  /** Secondes → minutes totales ("255 min") */
  function fmtMinutes(sec) {
    var m = sec / 60;
    var isInt = Math.abs(m - Math.round(m)) < 1e-9;
    return nf(isInt ? Math.round(m) : m, isInt ? 0 : 2) + ' min';
  }

  /* ---------------------------------------------------------
     2. Analyse d'une expression de durée ("2h30 + 1h45 − 20min")
     --------------------------------------------------------- */
  function unitToSeconds(u) {
    if (/^(j|d|jours?|days?)$/.test(u)) return 86400;
    if (/^(h|hr|hrs|heures?|hours?)$/.test(u)) return 3600;
    if (/^(m|mn|min|mins|minutes?)$/.test(u)) return 60;
    return 1;
  }

  /** Un terme isolé → secondes (null si illisible) */
  /* Levé par parseTerm quand une valeur dépasse 59 dans un format « h:mm » ;
     lu, puis remis à zéro, par parseExpression. */
  var deborde = false;

  function parseTerm(raw) {
    var t = String(raw).toLowerCase().replace(/\s+/g, '').replace(/[’']/g, '');
    if (!t) return null;

    // Format 2:30 ou 2:30:15
    if (t.indexOf(':') > -1) {
      var p = t.split(':');
      if (p.length > 3) return null;
      var tot = 0, mult = [3600, 60, 1];
      for (var i = 0; i < p.length; i++) {
        if (p[i] === '') { p[i] = '0'; }
        if (!/^\d+([.,]\d+)?$/.test(p[i])) return null;
        // « 1:75 » vaut 2h15, ce qui est juste mais rarement voulu : le plus
        // souvent c'est une durée décimale écrite avec deux-points.
        if (i > 0 && parseFloat(p[i].replace(',', '.')) > 59) deborde = true;
        tot += parseFloat(p[i].replace(',', '.')) * mult[i];
      }
      return tot;
    }

    var re = /(\d+(?:[.,]\d+)?)\s*(jours?|days?|heures?|hours?|minutes?|secondes?|seconds?|hrs?|mins?|mn|[hjmsd])?/g;
    var mm, total = 0, found = false, lastMult = 0, consumed = 0;
    while ((mm = re.exec(t)) !== null) {
      found = true;
      consumed += mm[0].length;
      var val = parseFloat(mm[1].replace(',', '.'));
      var unit = mm[2];
      var mult;
      if (unit) {
        mult = unitToSeconds(unit);
      } else {
        // Nombre sans unité : héritage du contexte (2h30 → 30 = minutes)
        if (lastMult === 3600) mult = 60;
        else if (lastMult === 60) mult = 1;
        else if (lastMult === 86400) mult = 3600;
        else mult = UNITE_NUE; // nombre seul : heures, ou minutes selon la page
      }
      total += val * mult;
      lastMult = mult;
    }
    if (!found || consumed !== t.length) return null; // caractères parasites
    return total;
  }

  /** Expression complète → { seconds } ou { error } */
  function parseExpression(expr) {
    var s = String(expr).replace(/[−–—]/g, '-').replace(/\bplus\b/gi, '+').replace(/\bmoins\b/gi, '-').trim();
    deborde = false;
    if (!s) return { empty: true };

    /* Multiplication et division simples : « 2h30 x 3 », « 10h / 4 ».
       Un seul opérateur, aucun mélange avec + et − : gérer les priorités dans
       une saisie libre est le genre de raffinement qui produit des résultats
       faux, et un résultat faux coûte ici plus cher que la commodité gagnée.
       L'onglet « Multiplier / diviser » reste là pour les cas composés. */
    var op = /^([^+\-]+?)\s*([x*×\/÷])\s*([\d]+(?:[.,][\d]+)?)$/i.exec(s);
    if (op) {
      var base = parseTerm(op[1].trim());
      var n = parseFloat(op[3].replace(',', '.'));
      if (base === null) return { error: '« ' + op[1].trim() + ' » n\'est pas une durée valide.' };
      if (/[x*×]/i.test(op[2])) return { seconds: base * n, deborde: deborde };
      if (!n) return { error: 'Division par zéro impossible.' };
      return { seconds: base / n, deborde: deborde };
    }

    if (/^[+-]/.test(s) === false) s = '+' + s;

    var tokens = s.match(/[+-][^+-]*/g);
    if (!tokens) return { error: 'Expression illisible.' };

    var total = 0;
    for (var i = 0; i < tokens.length; i++) {
      var sign = tokens[i][0] === '-' ? -1 : 1;
      var body = tokens[i].slice(1).trim();
      if (!body) return { error: 'Il manque une durée après « ' + tokens[i][0] +' ».' };
      var v = parseTerm(body);
      if (v === null) return { error: '« ' + body + ' » n\'est pas une durée valide.' };
      total += sign * v;
    }
    return { seconds: total, deborde: deborde };
  }

  /* ---------------------------------------------------------
     3. Jours fériés de la francophonie
        France · Belgique · Suisse · Luxembourg · Québec
     --------------------------------------------------------- */
  var holidayCache = {};

  function easterUTC(y) { // algorithme de Meeus/Jones/Butcher
    var a = y % 19, b = Math.floor(y / 100), c = y % 100,
        d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
        g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
        i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7,
        m = Math.floor((a + 11 * h + 22 * l) / 451),
        month = Math.floor((h + l - 7 * m + 114) / 31),
        day = ((h + l - 7 * m + 114) % 31) + 1;
    return Date.UTC(y, month - 1, day);
  }

  /** n-ième jour de semaine d'un mois. nthWeekday(2026, 8, 1, 1) = 1er lundi de septembre. */
  function nthWeekday(y, month, weekday, n) {
    var first = new Date(Date.UTC(y, month, 1)).getUTCDay();
    return Date.UTC(y, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
  }

  /** Dernier `weekday` STRICTEMENT avant le `day` du mois (fête des Patriotes). */
  function weekdayBefore(y, month, day, weekday) {
    var ts = Date.UTC(y, month, day);
    var back = (new Date(ts).getUTCDay() - weekday + 7) % 7 || 7;
    return ts - back * DAY_MS;
  }

  // fixes  : [mois (0-11), jour, nom]
  // mobiles: [décalage par rapport à Pâques, nom]  (-2 = Vendredi saint)
  var PAYS = {
    fr: {
      nom: 'France', gentile: 'français',
      fixes: [[0, 1, 'Jour de l\'an'], [4, 1, 'Fête du Travail'], [4, 8, 'Victoire 1945'],
              [6, 14, 'Fête nationale'], [7, 15, 'Assomption'], [10, 1, 'Toussaint'],
              [10, 11, 'Armistice 1918'], [11, 25, 'Noël']],
      mobiles: [[1, 'Lundi de Pâques'], [39, 'Ascension'], [50, 'Lundi de Pentecôte']]
    },
    be: {
      nom: 'Belgique', gentile: 'belges',
      fixes: [[0, 1, 'Nouvel An'], [4, 1, 'Fête du Travail'], [6, 21, 'Fête nationale'],
              [7, 15, 'Assomption'], [10, 1, 'Toussaint'], [10, 11, 'Armistice'],
              [11, 25, 'Noël']],
      mobiles: [[1, 'Lundi de Pâques'], [39, 'Ascension'], [50, 'Lundi de Pentecôte']]
    },
    ch: {
      // Seul le 1er août est fédéral : les autres relèvent des cantons.
      // On retient le socle observé dans toute la Suisse romande.
      nom: 'Suisse', gentile: 'suisses',
      fixes: [[0, 1, 'Nouvel An'], [7, 1, 'Fête nationale'], [11, 25, 'Noël']],
      mobiles: [[-2, 'Vendredi saint'], [1, 'Lundi de Pâques'],
                [39, 'Ascension'], [50, 'Lundi de Pentecôte']]
    },
    lu: {
      nom: 'Luxembourg', gentile: 'luxembourgeois',
      fixes: [[0, 1, 'Nouvel An'], [4, 1, 'Fête du Travail'],
              [4, 9, 'Journée de l\'Europe', 2019], // fériée seulement depuis 2019
              [5, 23, 'Fête nationale'], [7, 15, 'Assomption'], [10, 1, 'Toussaint'],
              [11, 25, 'Noël'], [11, 26, 'Saint-Étienne']],
      mobiles: [[1, 'Lundi de Pâques'], [39, 'Ascension'], [50, 'Lundi de Pentecôte']]
    },
    qc: {
      nom: 'Québec', gentile: 'québécois',
      fixes: [[0, 1, 'Jour de l\'An'], [5, 24, 'Fête nationale du Québec'],
              [6, 1, 'Fête du Canada'], [11, 25, 'Noël']],
      mobiles: [[-2, 'Vendredi saint']],
      calcules: function (y) {
        return [
          [weekdayBefore(y, 4, 25, 1), 'Journée nationale des patriotes'], // lundi avant le 25 mai
          [nthWeekday(y, 8, 1, 1), 'Fête du Travail'],                     // 1er lundi de septembre
          [nthWeekday(y, 9, 1, 2), 'Action de grâce']                      // 2e lundi d'octobre
        ];
      }
    }
  };

  function codePays(code) { return PAYS[code] ? code : 'fr'; }

  /** Deux fêtes peuvent tomber le même jour — au Luxembourg, l'Ascension et
      la Journée de l'Europe coïncidaient le 9 mai 2024. C'est une seule
      journée chômée, mais les deux noms doivent être dits : écraser l'un par
      l'autre ferait disparaître une fête de la liste. */
  function poser(set, ts, nom) {
    set[ts] = set[ts] ? set[ts] + ' et ' + nom : nom;
  }

  /** { timestamp UTC → nom du jour férié } pour une année et un pays. */
  function holidaysOf(year, code) {
    code = codePays(code);
    var key = code + ':' + year;
    if (holidayCache[key]) return holidayCache[key];

    var p = PAYS[code], set = Object.create(null), i;
    for (i = 0; i < p.fixes.length; i++) {
      // Quatrième élément optionnel : l'année d'entrée en vigueur. Les lois
      // changent — la Journée de l'Europe n'est fériée au Luxembourg que
      // depuis 2019 —, et appliquer les règles d'aujourd'hui à une année
      // ancienne produirait une liste fausse.
      if (p.fixes[i][3] && year < p.fixes[i][3]) continue;
      poser(set, Date.UTC(year, p.fixes[i][0], p.fixes[i][1]), p.fixes[i][2]);
    }
    var e = easterUTC(year);
    for (i = 0; i < p.mobiles.length; i++) {
      poser(set, e + p.mobiles[i][0] * DAY_MS, p.mobiles[i][1]);
    }
    if (p.calcules) {
      var sup = p.calcules(year);
      for (i = 0; i < sup.length; i++) poser(set, sup[i][0], sup[i][1]);
    }
    holidayCache[key] = set;
    return set;
  }

  function isHoliday(ts, code) {
    return !!holidaysOf(new Date(ts).getUTCFullYear(), code)[ts];
  }

  /* ---------------------------------------------------------
     4. Affichage du résultat
     --------------------------------------------------------- */
  var elValue = $('#res-value'), elLabel = $('#res-label'),
      elGrid = $('#res-grid'), elErr = $('#res-err'), elNote = $('#res-note');
  var lastResult = { text: '', input: '', summary: '' };

  function render(o) {
    if (!A_CALC) return;
    elLabel.textContent = o.label || 'Résultat';
    elValue.textContent = o.value;
    var html = '';
    (o.cells || []).forEach(function (c) {
      html += '<div class="res-cell"><b>' + c.v + '</b><span>' + c.l + '</span></div>';
    });
    elGrid.innerHTML = html;
    if (o.error) { elErr.textContent = o.error; elErr.classList.remove('is-hidden'); }
    else elErr.classList.add('is-hidden');
    if (o.note) { elNote.textContent = o.note; elNote.classList.remove('is-hidden'); }
    else elNote.classList.add('is-hidden');

    lastResult = {
      text: o.copy || o.value,
      input: o.input || '',
      summary: o.value,
      valid: !o.error && !o.idle
    };
    if (lastResult.valid) queueHistory();
  }

  /* ---------------------------------------------------------
     5. Onglet 1 — Addition / soustraction
     --------------------------------------------------------- */
  var rowsBox = $('#rows'), quick = $('#quick');
  var MSKEY = 'cd-ms', optMs = $('#opt-ms');
  var tab1Secondes = 0; // dernier total de l'onglet 1, pour le report

  /** Les millisecondes sont une option : la colonne existe toujours dans le
      DOM, seule sa visibilité change. Ajouter ou retirer des champs au clic
      ferait bouger la mise en page. */
  function msActif() { return optMs.checked; }

  // Le marqueur est posé sur <html>, comme pour le thème : le script d'en-tête
  // le pose avant le premier rendu, donc la colonne ne surgit pas après coup.
  function appliquerMs() {
    if (msActif()) document.documentElement.setAttribute('data-ms', '1');
    else document.documentElement.removeAttribute('data-ms');
    try { localStorage.setItem(MSKEY, msActif() ? '1' : '0'); } catch (e) {}
  }

  function rowTemplate(h, m, s, sign, ms) {
    var minus = sign === '-';
    var d = document.createElement('div');
    d.className = 'row';
    d.innerHTML =
      '<div class="sign-group" role="group" aria-label="Ajouter ou soustraire cette durée">' +
        '<button type="button" class="sg-btn sg-plus' + (minus ? '' : ' is-on') + '" data-sign="+"' +
        ' aria-pressed="' + (minus ? 'false' : 'true') + '" title="Additionner cette durée">+</button>' +
        '<button type="button" class="sg-btn sg-minus' + (minus ? ' is-on' : '') + '" data-sign="-"' +
        ' aria-pressed="' + (minus ? 'true' : 'false') + '" title="Soustraire cette durée">−</button>' +
      '</div>' +
      '<input class="inp r-h" type="number" min="0" step="1" inputmode="numeric" placeholder="0" aria-label="Heures" value="' + (h === undefined ? '' : h) + '">' +
      '<input class="inp r-m" type="number" min="0" step="1" inputmode="numeric" placeholder="0" aria-label="Minutes" value="' + (m === undefined ? '' : m) + '">' +
      '<input class="inp r-s" type="number" min="0" step="1" inputmode="numeric" placeholder="0" aria-label="Secondes" value="' + (s === undefined ? '' : s) + '">' +
      '<input class="inp r-ms" type="number" min="0" step="1" inputmode="numeric" placeholder="0" aria-label="Millisecondes" value="' + (ms === undefined ? '' : ms) + '">' +
      '<button class="row-del" type="button" aria-label="Supprimer cette ligne">×</button>';
    return d;
  }

  function buildRows(list) {
    rowsBox.innerHTML = '<div class="row-units" aria-hidden="true"><span>Ajouter / Retirer</span>' +
      '<span>Heures</span><span>Minutes</span><span>Sec.</span><span class="u-ms">Ms.</span><span></span></div>';
    (list || [[2, 30, ''], [1, 45, '']]).forEach(function (r) {
      rowsBox.appendChild(rowTemplate(r[0], r[1], r[2], r[3], r[4]));
    });
    appliquerMs();
  }

  /** Signe actif d'une ligne : '+' ou '-' */
  function rowSign(row) {
    var on = $('.sg-btn.is-on', row);
    return on && on.dataset.sign === '-' ? '-' : '+';
  }

  function sumRows() {
    var total = 0, filled = false, ms = msActif();
    $$('.row', rowsBox).forEach(function (row) {
      var sign = rowSign(row) === '-' ? -1 : 1;
      var h = parseFloat($('.r-h', row).value) || 0;
      var m = parseFloat($('.r-m', row).value) || 0;
      var s = parseFloat($('.r-s', row).value) || 0;
      var q = ms ? (parseFloat($('.r-ms', row).value) || 0) : 0;
      if ($('.r-h', row).value || $('.r-m', row).value || $('.r-s', row).value ||
          (ms && $('.r-ms', row).value)) filled = true;
      total += sign * (h * 3600 + m * 60 + s + q / 1000);
    });
    return { seconds: total, filled: filled };
  }

  function calcTab1() {
    var q = quick.value.trim(), sec, input, note1 = '';

    if (q) {
      var r = parseExpression(q);
      if (r.error) {
        return render({ label: 'Addition de durées', value: '—', error: r.error, idle: true });
      }
      sec = r.seconds; input = q;
      if (r.deborde) {
        note1 = 'Attention : au-delà de 59 minutes, « 1:75 » vaut 1 h 75 min, ' +
                'soit 2h 15min. Pour une durée décimale, écrivez « 1,75 ».';
      }
    } else {
      var rows = sumRows();
      if (!rows.filled) {
        return render({ label: 'Addition de durées', value: '0h 00min', idle: true,
          cells: [{ v: '0,00 h', l: 'Décimal' }, { v: '0 min', l: 'Minutes totales' }, { v: '0 s', l: 'Secondes' }] });
      }
      sec = rows.seconds;
      input = $$('.row', rowsBox).map(function (row) {
        var h = $('.r-h', row).value || 0, m = $('.r-m', row).value || 0,
            s = $('.r-s', row).value || 0, q = msActif() ? ($('.r-ms', row).value || 0) : 0;
        if (!+h && !+m && !+s && !+q) return '';
        return rowSign(row) + ' ' + h + 'h' + String(m).padStart(2, '0') +
               (+s || +q ? ':' + s : '') + (+q ? '.' + String(q).padStart(3, '0') : '');
      }).filter(Boolean).join(' ').replace(/^\+\s/, '');
    }

    tab1Secondes = sec;
    var ms = msActif();

    render({
      label: 'Total des durées',
      value: fmtHMS(sec, ms),
      input: input,
      cells: [
        { v: nf(sec / 3600, 2), l: 'Heures décimales' },
        { v: fmtMinutes(sec), l: 'Minutes totales' },
        { v: (ms ? nf(sec, 3) : nf(Math.round(sec))) + ' s', l: 'Secondes totales' }
      ],
      note: note1,
      copy: fmtHMS(sec, ms) + '  (' + nf(sec / 3600, 2) + ' h décimales · ' + fmtMinutes(sec) + ')'
    });
  }

  /* ---------------------------------------------------------
     6. Onglet 2 — Durée entre deux heures
     --------------------------------------------------------- */
  var hStart = $('#h-start'), hEnd = $('#h-end'), hPause = $('#h-pause'),
      hJours = $('#h-jours'), hNote = $('#h-note');

  function timeToSec(v) {
    var p = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(v || '');
    if (!p) return null;
    return (+p[1]) * 3600 + (+p[2]) * 60 + (p[3] ? +p[3] : 0);
  }

  function calcTab2() {
    var a = timeToSec(hStart.value), b = timeToSec(hEnd.value);
    var pause = Math.max(0, parseFloat(hPause.value) || 0) * 60;

    if (a === null || b === null) {
      hNote.classList.add('is-hidden');
      return render({ label: 'Durée entre 2 heures', value: '—', idle: true,
        error: 'Renseignez une heure de début et une heure de fin.' });
    }

    var overnight = b < a; // heures identiques = durée nulle, pas 24 h
    hNote.classList.toggle('is-hidden', !overnight);
    var gross = overnight ? b + 86400 - a : b - a;
    var net = gross - pause;

    // Répétition sur plusieurs jours : « 8h30 → 17h, pause 45 min, × 5 »
    // répond en une fois à « ça fait combien d'heures par semaine ? ».
    var jours = Math.min(31, Math.max(1, parseInt(hJours.value, 10) || 1));
    var total = net * jours;
    var suffixe = (pause ? ' (pause ' + (pause / 60) + ' min)' : '') +
                  (jours > 1 ? ' × ' + jours + ' jours' : '');

    // Au-delà d'un jour, la question posée porte sur le total : c'est donc lui
    // qui prend la grande ligne, et la journée passe en détail.
    var cells = jours > 1
      ? [{ v: nf(total / 3600, 2), l: 'Heures décimales' },
         { v: fmtHMS(net), l: 'Par jour' },
         { v: nf(net / 3600, 2), l: 'Décimales par jour' },
         { v: fmtMinutes(total), l: 'Minutes totales' },
         { v: fmtHMS(pause * jours), l: 'Pause déduite' }]
      : [{ v: nf(net / 3600, 2), l: 'Heures décimales' },
         { v: fmtMinutes(net), l: 'Minutes totales' },
         { v: fmtHMS(gross), l: 'Amplitude brute' },
         { v: fmtHMS(pause), l: 'Pause déduite' }];

    render({
      label: jours > 1 ? 'Total sur ' + jours + ' jours'
                       : (overnight ? 'Temps net (service de nuit)' : 'Temps net travaillé'),
      value: fmtHMS(jours > 1 ? total : net),
      input: hStart.value + ' → ' + hEnd.value +
             (pause ? ' − ' + (pause / 60) + ' min' : '') +
             (jours > 1 ? ' × ' + jours : ''),
      cells: cells,
      error: net < 0 ? 'La pause est plus longue que la période sélectionnée.' : '',
      copy: 'De ' + hStart.value + ' à ' + hEnd.value + suffixe +
            ' = ' + fmtHMS(jours > 1 ? total : net) +
            '  (' + nf((jours > 1 ? total : net) / 3600, 2) + ' h décimales' +
            (jours > 1 ? ' · ' + fmtHMS(net) + ' par jour' : ' · ' + fmtMinutes(net)) + ')'
    });
  }

  /* ---------------------------------------------------------
     7. Onglet 3 — Durée entre deux dates
     --------------------------------------------------------- */
  var dStart = $('#d-start'), dEnd = $('#d-end'),
      dWe = $('#d-weekend'), dHol = $('#d-holidays'), dPays = $('#d-pays');

  var PKEY = 'cd-pays';

  /** Pays retenu pour les jours fériés. */
  function paysActif() { return codePays(dPays && dPays.value); }

  function dateToUTC(v) {
    var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
    return p ? Date.UTC(+p[1], +p[2] - 1, +p[3]) : null;
  }
  function toFR(ts) {
    var d = new Date(ts);
    return String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + d.getUTCFullYear();
  }

  function calcTab3() {
    var a = dateToUTC(dStart.value), b = dateToUTC(dEnd.value);
    if (a === null || b === null) {
      return render({ label: 'Durée entre 2 dates', value: '—', idle: true,
        error: 'Sélectionnez une date de début et une date de fin.' });
    }

    var from = Math.min(a, b), to = Math.max(a, b);
    var days = Math.round((to - from) / DAY_MS);

    if (days > 200000) {
      return render({ label: 'Durée entre 2 dates', value: '—', idle: true, error: 'Plage trop large (max. ~500 ans).' });
    }

    // Décomposition calendaire années / mois / jours
    var d1 = new Date(from), d2 = new Date(to);
    var y = d2.getUTCFullYear() - d1.getUTCFullYear();
    var mo = d2.getUTCMonth() - d1.getUTCMonth();
    var dd = d2.getUTCDate() - d1.getUTCDate();
    if (dd < 0) {
      mo--;
      dd += new Date(Date.UTC(d2.getUTCFullYear(), d2.getUTCMonth(), 0)).getUTCDate();
    }
    if (mo < 0) { mo += 12; y--; }

    // Jours ouvrés (bornes incluses)
    var work = 0, feriesDeduits = 0,
        skipWe = dWe.checked, skipHol = dHol.checked, pays = paysActif();
    for (var ts = from; ts <= to; ts += DAY_MS) {
      var wd = new Date(ts).getUTCDay();
      if (skipWe && (wd === 0 || wd === 6)) continue;
      if (skipHol && isHoliday(ts, pays)) { feriesDeduits++; continue; }
      work++;
    }

    var weeks = Math.floor(days / 7), remDays = days % 7;
    var breakdown = (y ? y + ' an' + (y > 1 ? 's' : '') + ' ' : '') + (mo ? mo + ' mois ' : '') + dd + ' j';
    var un = work === 1;
    var workLabel = skipWe ? (skipHol ? (un ? 'Jour ouvré' : 'Jours ouvrés')
                                      : (un ? 'Jour hors week-end' : 'Jours hors week-end'))
                           : (skipHol ? (un ? 'Jour hors férié' : 'Jours hors fériés')
                                      : (un ? 'Jour compté' : 'Jours comptés'));
    // Note volontairement constante à pays donné : y glisser le nombre de fériés
    // la ferait passer sur deux lignes selon la période, donc décaler la page (CLS).
    var note = skipHol
      ? '* bornes incluses. Jours fériés : ' + PAYS[pays].nom + '.'
      : '* bornes incluses (la date de début et la date de fin sont comptées).';

    render({
      // Libellé volontairement constant : y insérer les dates le ferait passer
      // sur deux lignes selon la largeur, ce qui décale la page (CLS).
      label: 'Écart entre deux dates',
      value: nf(days) + (days > 1 ? ' jours' : ' jour'),
      input: toFR(from) + ' → ' + toFR(to),
      cells: [
        { v: nf(work), l: workLabel + ' *' },
        { v: weeks + ' sem. ' + remDays + ' j', l: 'Semaines' },
        { v: breakdown.trim(), l: 'Détail calendaire' },
        { v: nf(days + 1), l: 'Jours inclus *' },
        // Le nombre de fériés retirés était calculé mais n'apparaissait que dans
        // le texte copié. Il occupe une cellule fixe, affichée même quand la
        // déduction est désactivée : un nombre variable de cellules décalerait
        // la page à chaque changement d'option.
        { v: skipHol ? nf(feriesDeduits) : '—', l: 'Fériés déduits' },
        { v: nf(days * 24), l: 'Heures' }
      ],
      note: note,
      copy: 'Du ' + toFR(from) + ' au ' + toFR(to) + ' : ' + nf(days) + ' jours d\'écart · ' +
            nf(days + 1) + ' jours bornes incluses · ' + nf(work) + ' ' + workLabel.toLowerCase() +
            (skipHol ? ' (' + feriesDeduits + ' férié' + (feriesDeduits > 1 ? 's' : '') +
                       ' ' + PAYS[pays].gentile + ' déduit' + (feriesDeduits > 1 ? 's' : '') + ')' : '') +
            ' · ' + breakdown.trim()
    });
  }

  /* ---------------------------------------------------------
     7 bis. Onglet 4 — Multiplier / diviser une durée
     --------------------------------------------------------- */
  var mH = $('#m-h'), mM = $('#m-m'), mS = $('#m-s'), mN = $('#m-n');

  /** Opération active : 'x' ou '/' */
  function opActif() {
    var on = $('.sign-group-op .sg-btn.is-on');
    return on && on.dataset.op === '/' ? '/' : 'x';
  }

  function calcTab4() {
    var h = parseFloat(mH.value) || 0,
        m = parseFloat(mM.value) || 0,
        sec0 = parseFloat(mS.value) || 0;
    var base = h * 3600 + m * 60 + sec0;
    var op = opActif();
    var n = parseFloat(String(mN.value).replace(',', '.'));
    var signe = op === 'x' ? '×' : '÷';

    if (!isFinite(n)) {
      return render({ label: 'Multiplier ou diviser', value: '—', idle: true,
        error: 'Indiquez par combien multiplier ou diviser.' });
    }
    if (op === '/' && n === 0) {
      return render({ label: 'Division impossible', value: '—', idle: true,
        error: 'On ne peut pas diviser par zéro.' });
    }

    var sec = op === 'x' ? base * n : base / n;
    var nAff = nf(n, Math.abs(n % 1) < 1e-9 ? 0 : 2);
    var operation = fmtHMS(base) + ' ' + signe + ' ' + nAff;

    render({
      label: op === 'x' ? 'Durée multipliée' : 'Durée divisée',
      value: fmtHMS(sec),
      input: fmtHMS(base) + ' ' + signe + ' ' + nAff,
      cells: [
        { v: nf(sec / 3600, 2), l: 'Heures décimales' },
        { v: fmtMinutes(sec), l: 'Minutes totales' },
        { v: operation, l: 'Opération' }
      ],
      copy: operation + ' = ' + fmtHMS(sec) + '  (' + nf(sec / 3600, 2) + ' h décimales)'
    });
  }

  /* ---------------------------------------------------------
     8. Onglets
     --------------------------------------------------------- */
  var current = 1;
  function compute() {
    if (current === 1) calcTab1();
    else if (current === 2) calcTab2();
    else if (current === 3) calcTab3();
    else calcTab4();
  }

  function activate(n) {
    current = n;
    $$('.tab').forEach(function (t, i) {
      var on = i + 1 === n;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    $$('.panel').forEach(function (p, i) {
      var on = i + 1 === n;
      p.classList.toggle('is-hidden', !on);
      if (on) p.removeAttribute('hidden'); else p.setAttribute('hidden', '');
    });
    compute();
  }

  $$('.tab').forEach(function (t, i) {
    t.addEventListener('click', function () { activate(i + 1); });
    t.addEventListener('keydown', function (e) {
      var k = e.key, n = null, nb = $$('.tab').length;
      if (k === 'ArrowRight') n = (i + 1) % nb + 1;
      if (k === 'ArrowLeft') n = (i + nb - 1) % nb + 1;
      if (n) { e.preventDefault(); activate(n); $('#tab-' + n).focus(); }
    });
  });

  /* ---------------------------------------------------------
     9. Relevé local : historique, export CSV, impression
     --------------------------------------------------------- */
  // 50 lignes : de quoi couvrir un mois de saisies quotidiennes, ce qui rend
  // l'export utile. Au-delà, la liste devient illisible à l'écran.
  var HKEY = 'cd-hist', MAX_HIST = 50;
  var histBox = $('#history-box'), histList = $('#history-list'), histTimer;
  var NOM_ONGLET = { 1: 'Addition / Soustraction', 2: 'Entre 2 heures',
                     3: 'Entre 2 dates', 4: 'Multiplier / Diviser' };

  function readHist() {
    try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch (e) { return []; }
  }
  function writeHist(a) {
    try { localStorage.setItem(HKEY, JSON.stringify(a)); } catch (e) {}
  }

  function deuxChiffres(n) { return String(n).padStart(2, '0'); }

  /** « 29/08/2026 14:32 » en heure locale. Chaîne vide si la ligne est
      antérieure à l'ajout de l'horodatage. */
  function horodatage(ms) {
    if (!ms) return '';
    var d = new Date(ms);
    return deuxChiffres(d.getDate()) + '/' + deuxChiffres(d.getMonth() + 1) + '/' + d.getFullYear() +
           ' ' + deuxChiffres(d.getHours()) + ':' + deuxChiffres(d.getMinutes());
  }
  function jourISO() {
    var d = new Date();
    return d.getFullYear() + '-' + deuxChiffres(d.getMonth() + 1) + '-' + deuxChiffres(d.getDate());
  }

  function drawHist() {
    if (!histBox) return;
    var h = readHist();
    histBox.hidden = h.length === 0;
    histList.innerHTML = h.map(function (it) {
      return '<li>' +
        '<span class="h-date">' + esc(horodatage(it.d)) + '</span>' +
        '<span class="h-in">' + esc(it.i) + '</span>' +
        '<span class="h-out">' + esc(it.o) + '</span></li>';
    }).join('');
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function queueHistory() {
    if (!userTouched) return; // pas d'enregistrement pour l'exemple affiché au chargement
    clearTimeout(histTimer);
    var snap = { d: Date.now(), t: NOM_ONGLET[current] || '',
                 i: lastResult.input || '—', o: lastResult.summary };
    histTimer = setTimeout(function () {
      if (!snap.i || snap.i === '—') return;
      var h = readHist();
      if (h.length && h[0].i === snap.i && h[0].o === snap.o) return;
      h.unshift(snap);
      writeHist(h.slice(0, MAX_HIST));
      drawHist();
    }, 1600);
  }
  on('#btn-clear-hist', 'click', function () { writeHist([]); drawHist(); });

  /* ---------- Export CSV ---------- */

  /** Une valeur n'est mise entre guillemets que si elle en a besoin ; à
      l'intérieur, un guillemet se double. C'est la convention RFC 4180. */
  function csvCell(v) {
    v = String(v == null ? '' : v);
    return /[";\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }

  function telecharger(texte, type, nom) {
    var url = URL.createObjectURL(new Blob([texte], { type: type }));
    var a = document.createElement('a');
    a.href = url;
    a.download = nom;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Libérer trop tôt annule le téléchargement sur certains navigateurs.
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function exporterCSV() {
    var h = readHist();
    if (!h.length) return showToast('Aucun calcul à exporter');

    var lignes = [['Date', 'Type de calcul', 'Opération', 'Résultat']];
    // Ordre chronologique : un relevé se lit du plus ancien au plus récent.
    h.slice().reverse().forEach(function (it) {
      lignes.push([horodatage(it.d), it.t || '', it.i || '', it.o || '']);
    });

    // Point-virgule et BOM : sans eux, Excel en français empile tout dans une
    // seule colonne et affiche les accents en charabia. Le BOM lui signale
    // l'UTF-8, le point-virgule est son séparateur par défaut en locale FR.
    var csv = '\uFEFF' + lignes.map(function (l) {
      return l.map(csvCell).join(';');
    }).join('\r\n');

    telecharger(csv, 'text/csv;charset=utf-8', 'releve-durees-' + jourISO() + '.csv');
    showToast(h.length + (h.length > 1 ? ' lignes exportées' : ' ligne exportée'));
  }

  on('#btn-csv', 'click', exporterCSV);

  /* ---------- Emporter les jours fériés (pages pays) ----------
     Les tableaux de ces pages sont écrits en dur dans le HTML, mais les
     fichiers téléchargés sont recalculés par le moteur de la section 3 :
     une seule source de vérité pour les dates, et n'importe quelle année
     reste exportable sans toucher au HTML. */

  var JOURS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

  /** Les fériés d'une année, triés par date : [{ ts, nom }, …] */
  function listeFeries(annee, code) {
    var set = holidaysOf(annee, code);
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; })
      .map(function (ts) { return { ts: ts, nom: set[ts] }; });
  }

  function dateFR(ts) {
    var d = new Date(ts);
    return deuxChiffres(d.getUTCDate()) + '/' + deuxChiffres(d.getUTCMonth() + 1) +
           '/' + d.getUTCFullYear();
  }

  /** « 20260101 » : le format de date des fichiers .ics. */
  function dateCompacte(ts) {
    var d = new Date(ts);
    return '' + d.getUTCFullYear() + deuxChiffres(d.getUTCMonth() + 1) + deuxChiffres(d.getUTCDate());
  }

  function slugPays(code) {
    return PAYS[code].nom.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  // Mêmes précautions que pour le relevé : BOM, point-virgule et CRLF, sans
  // quoi Excel en français empile tout dans une colonne et casse les accents.
  function feriesCSV(annee, code) {
    var lignes = [['Jour férié', 'Date', 'Jour de la semaine']];
    listeFeries(annee, code).forEach(function (f) {
      lignes.push([f.nom, dateFR(f.ts), JOURS_FR[new Date(f.ts).getUTCDay()]]);
    });
    return '\uFEFF' + lignes.map(function (l) {
      return l.map(csvCell).join(';');
    }).join('\r\n');
  }

  /** Dans un .ics, une valeur texte échappe \ ; , et les retours à la ligne. */
  function echapICS(v) {
    return String(v).replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
  }

  /** La norme iCalendar limite une ligne à 75 octets ; au-delà on la coupe et
      la suite commence par une espace. Sans ce repli, certains agendas
      refusent le fichier — et « Fête nationale du Québec » compte des
      caractères à deux octets. */
  function plierICS(ligne) {
    var enc = new TextEncoder(), morceaux = [], buf = '', n = 0;
    for (var i = 0; i < ligne.length; i++) {
      var b = enc.encode(ligne[i]).length;
      if (n + b > 75) { morceaux.push(buf); buf = ''; n = 1; } // 1 = l'espace de repli
      buf += ligne[i];
      n += b;
    }
    morceaux.push(buf);
    return morceaux.join('\r\n ');
  }

  function feriesICS(annee, code, adresse) {
    var estampille = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    var l = ['BEGIN:VCALENDAR', 'VERSION:2.0',
             'PRODID:-//calculatrice-duree.fr//Jours feries//FR',
             'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
             'X-WR-CALNAME:' + echapICS('Jours fériés — ' + PAYS[code].nom + ' ' + annee)];

    listeFeries(annee, code).forEach(function (f) {
      var debut = dateCompacte(f.ts);
      l.push('BEGIN:VEVENT',
             'UID:' + debut + '-' + code + '@calculatrice-duree.fr',
             'DTSTAMP:' + estampille,
             // Un férié occupe la journée entière : DTEND est le lendemain.
             'DTSTART;VALUE=DATE:' + debut,
             'DTEND;VALUE=DATE:' + dateCompacte(f.ts + DAY_MS),
             'SUMMARY:' + echapICS(f.nom),
             'DESCRIPTION:' + echapICS('Jour férié — ' + PAYS[code].nom +
                                       '. Source : calculatrice-duree.fr'),
             // Un férié ne doit pas marquer la journée « occupée ».
             'TRANSP:TRANSPARENT');
      if (adresse) l.push('URL:' + adresse);
      l.push('END:VEVENT');
    });
    l.push('END:VCALENDAR');
    return l.map(plierICS).join('\r\n') + '\r\n';
  }

  // Absent des pages calculatrice : la boucle ne fait alors simplement rien.
  Array.prototype.forEach.call(document.querySelectorAll('.dl-feries'), function (bloc) {
    var code = codePays(bloc.getAttribute('data-pays'));
    var annee = parseInt(bloc.getAttribute('data-annee'), 10);
    if (!annee) return;
    var can = $('link[rel="canonical"]');
    var adresse = can ? can.href : '';

    bloc.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-dl]');
      if (!b) return;
      var nom = 'jours-feries-' + slugPays(code) + '-' + annee;
      if (b.getAttribute('data-dl') === 'csv') {
        telecharger(feriesCSV(annee, code), 'text/csv;charset=utf-8', nom + '.csv');
        showToast('Fichier Excel téléchargé');
      } else {
        telecharger(feriesICS(annee, code, adresse), 'text/calendar;charset=utf-8', nom + '.ics');
        showToast('Fichier agenda téléchargé');
      }
    });
  });

  /* ---------- La page sait quel jour on est (pages pays) ----------
     Deux affichages dépendent de la date du jour : le prochain jour férié,
     et le marquage des dates déjà passées. Les deux sont calculés par le
     moteur de la section 3 — jamais écrits en dur, sinon ils seraient faux
     dès le lendemain. La hauteur de l'encart est réservée en CSS pour que
     rien ne bouge quand le texte s'y écrit. */

  var MOIS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin',
                 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  /** Minuit aujourd'hui, exprimé en UTC : les fériés le sont aussi. */
  function aujourdHuiUTC() {
    var d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  }

  /** Le premier férié à venir, cette année ou la suivante. */
  function prochainFerie(code, depuis) {
    var an = new Date(depuis).getUTCFullYear();
    for (var i = 0; i < 2; i++) {
      var l = listeFeries(an + i, code);
      for (var j = 0; j < l.length; j++) if (l[j].ts >= depuis) return l[j];
    }
    return null;
  }

  /** « lundi 12 octobre 2026 » */
  /** « jeudi 9 septembre 2027 », ou « 9 septembre 2027 » si sansJour. */
  function dateLongue(ts, sansJour) {
    var d = new Date(ts), jour = d.getUTCDate();
    return (sansJour ? '' : JOURS_FR[d.getUTCDay()] + ' ') +
           (jour === 1 ? '1er' : jour) + ' ' +
           MOIS_FR[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  }

  (function annoncerProchainFerie() {
    var box = $('#prochain');
    if (!box) return;
    var f = prochainFerie(codePays(box.getAttribute('data-pays')), aujourdHuiUTC());
    if (!f) return;
    var jours = Math.round((f.ts - aujourdHuiUTC()) / DAY_MS);
    var quand = jours === 0 ? "c'est aujourd'hui"
              : jours === 1 ? "c'est demain"
              : 'dans ' + jours + ' jours';
    $('.prochain-val', box).textContent =
      f.nom + ' — ' + dateLongue(f.ts) + ', ' + quand + '.';
  })();

  // Les lignes des tableaux suivent exactement l'ordre du moteur : c'est ce
  // que vérifie test-feries.js, ligne à ligne. On peut donc apparier par
  // index plutôt que de relire les dates affichées, ce qui serait fragile.
  (function marquerDatesPassees() {
    var auj = aujourdHuiUTC();
    $$('.dl-feries').forEach(function (bloc) {
      var code = codePays(bloc.getAttribute('data-pays'));
      var annee = parseInt(bloc.getAttribute('data-annee'), 10);
      var tw = bloc.previousElementSibling;
      var table = tw && tw.querySelector('table');
      if (!annee || !table) return;

      var feries = listeFeries(annee, code);
      $$('tbody tr', table).forEach(function (tr, i) {
        if (!feries[i] || feries[i].ts >= auj) return;
        tr.classList.add('passe');
        // Le barré et le gris ne disent rien à qui ne les perçoit pas :
        // la mention est aussi portée par le texte, hors écran.
        var note = document.createElement('span');
        note.className = 'hors-ecran';
        note.textContent = ' (date passée)';
        tr.cells[0].appendChild(note);
      });
    });
  })();

  /* ---------- Impression / PDF ----------
     Pas de bibliothèque PDF : jsPDF pèse plus de 300 Ko, ce qui ruinerait le
     score de performance et la promesse « aucune requête externe ». La boîte
     d'impression du navigateur propose « Enregistrer au format PDF » sur tous
     les systèmes récents, et rend un document plus propre. */
  function majEnteteImpression() {
    var e = $('#print-entete');
    if (!e) return;
    var n = readHist().length;
    e.textContent =
      'Relevé de durées — ' + n + (n > 1 ? ' calculs' : ' calcul') +
      ' — édité le ' + horodatage(Date.now()) + ' — calculatrice-duree.fr';
  }

  // Beaucoup de gens impriment par Ctrl+P sans passer par le bouton :
  // l'en-tête doit être juste dans les deux cas.
  window.addEventListener('beforeprint', majEnteteImpression);

  /* Une réponse repliée à l'écran est une réponse perdue sur papier. On ouvre
     donc les questions fréquentes le temps d'imprimer, et on ne referme
     ensuite que celles que le visiteur n'avait pas ouvertes lui-même. */
  var depliees = [];
  window.addEventListener('beforeprint', function () {
    depliees = $$('.faq details').filter(function (d) { return !d.open; });
    depliees.forEach(function (d) { d.open = true; });
  });
  window.addEventListener('afterprint', function () {
    depliees.forEach(function (d) { d.open = false; });
    depliees = [];
  });

  /* Le relevé de durées masque tout le reste de la page — c'est voulu pour
     lui, et c'était un défaut pour tout le monde : un Ctrl+P sur une page de
     jours fériés sortait une feuille sans le moindre tableau de dates. Les
     règles d'impression réduites sont désormais attachées à cette classe, que
     seul le bouton ci-dessous pose. */
  function imprimerReleve() {
    var h = document.documentElement;
    h.classList.add('imprime-releve');
    var rendre = function () { h.classList.remove('imprime-releve'); };
    window.addEventListener('afterprint', rendre, { once: true });
    // Filet : certains navigateurs n'émettent pas « afterprint ».
    setTimeout(rendre, 1500);
    window.print();
  }

  on('#btn-print', 'click', function () {
    if (!readHist().length) return showToast('Aucun calcul à imprimer');
    majEnteteImpression();
    imprimerReleve();
  });

  /* ---------------------------------------------------------
     10. Actions : copier / effacer / thème / toast
     --------------------------------------------------------- */
  var toast = $('#toast'), toastTimer;

  /** Un message, et parfois un bouton pour revenir en arrière. Une remise à
      zéro déclenchée par erreur — la touche « M » suffisait — effaçait un
      calcul sans recours : le retour en arrière est proposé le temps du
      message. */
  function showToast(msg, annuler) {
    if (!toast) return;
    toast.textContent = msg;
    if (annuler) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-annuler';
      b.textContent = 'Annuler';
      b.addEventListener('click', function () {
        annuler();
        toast.classList.remove('is-on');
      });
      toast.appendChild(b);
    }
    toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.classList.remove('is-on'); },
                            annuler ? 6000 : 2000);
  }

  on('#btn-copy', 'click', function () {
    var txt = lastResult.text || '';
    if (!txt || txt === '—') { showToast('Rien à copier pour l\'instant'); return; }
    var done = function () { showToast('Résultat copié ✓'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done, function () { fallbackCopy(txt, done); });
    } else fallbackCopy(txt, done);
  });

  function fallbackCopy(txt, cb) {
    var ta = document.createElement('textarea');
    ta.value = txt; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); cb(); } catch (e) { showToast('Copie impossible'); }
    document.body.removeChild(ta);
  }

  on('#btn-reset', 'click', function () {
    var avant = etatEnParametres();
    if (current === 1) { quick.value = ''; buildRows([['', '', ''], ['', '', '']]); }
    else if (current === 2) { hStart.value = ''; hEnd.value = ''; hPause.value = 0;
                              hJours.value = 1; syncChips(); }
    else if (current === 3) { setDefaultDates(); dWe.checked = true; dHol.checked = true; }
    else { mH.value = ''; mM.value = ''; mS.value = ''; mN.value = '2'; }
    compute();
    showToast('Champs réinitialisés', function () {
      appliquerParametres(avant);
      syncChips();
      compute();
      showToast('Calcul rétabli');
    });
  });

  on('#theme-toggle', 'click', function () {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('cd-theme', next); } catch (e) {}
  });

  /* ---------- Journée coupée (page restauration) ----------
     Un service peut finir après minuit, et la journée entière peut déborder :
     on reconstruit donc une chronologie absolue, où toute heure inférieure à
     la précédente passe au lendemain. Sans cela, « 19h → 01h » donnerait une
     durée négative, et l'amplitude serait fausse dès qu'un service traverse
     minuit. */
  /* Les cinq pays francophones que le site couvre n'ont pas les mêmes règles
     sur la journée coupée, et ce sont elles qui font l'intérêt de chaque page.
     Le calcul ne change pas d'un pays à l'autre — seules les bornes changent,
     et elles sont réunies ici plutôt que dispersées dans le code.

     • ampl     plafond d'amplitude, en secondes, ou null s'il n'y en a pas ;
     • borne    comment le dire, la phrase citant le texte qui l'impose ;
     • mini     durée minimale d'une prestation (Belgique, article 21 de la loi
                du 16 mars 1971) ;
     • maxJour  plafond de travail effectif par jour (Luxembourg, L.211-12) ;
     • coupureUnique  la journée ne peut être coupée qu'une fois (Luxembourg,
                L.211-16 : « l'horaire de travail journalier ne peut être
                entrecoupé que d'une seule période de repos non rémunérée ») ;
     • paye     seuil en deçà duquel une présence est payée forfaitairement
                (Québec, article 58 de la Loi sur les normes du travail). */
  var JC_PAYS = {
    fr: { ampl: 13 * 3600,
          borne: 'la limite de 13 heures qu\'implique le repos quotidien de 11 heures' },
    be: { ampl: 13 * 3600,
          borne: 'la limite de 13 heures qu\'implique le repos journalier de 11 heures',
          mini: 3 * 3600 },
    ch: { ampl: 14 * 3600,
          borne: 'l\'espace de 14 heures dans lequel l\'article 10 LTr enferme la journée' },
    lu: { ampl: 13 * 3600,
          borne: 'la limite de 13 heures qu\'implique le repos journalier de 11 heures',
          maxJour: 10 * 3600, coupureUnique: true },
    qc: { ampl: null, paye: 3 * 3600 }
  };

  (function journeeCoupee() {
    var box = $('#services');
    if (!box) return;

    var jcJours = $('#jc-jours');
    var PAIRES = [['#jc1d', '#jc1f'], ['#jc2d', '#jc2f'], ['#jc3d', '#jc3f']];
    var REGLES = JC_PAYS[box.dataset.pays] || JC_PAYS.fr;
    var LIMITE = REGLES.ampl;

    function plages() {
      var out = [], base = 0, prec = -1;
      PAIRES.forEach(function (p) {
        var d = timeToSec($(p[0]).value), f = timeToSec($(p[1]).value);
        if (d === null || f === null) return;
        if (prec >= 0 && d + base < prec) base += 86400;
        var deb = d + base;
        if (f + base < deb) base += 86400;   // le service traverse minuit
        var fin = f + base;
        prec = fin;
        out.push([deb, fin]);
      });
      return out;
    }

    function calculer() {
      var p = plages();
      var jours = Math.min(31, Math.max(1, parseInt(jcJours.value, 10) || 1));
      var travail = 0;
      p.forEach(function (x) { travail += x[1] - x[0]; });
      var amplitude = p.length ? p[p.length - 1][1] - p[0][0] : 0;
      var coupure = amplitude - travail;

      $('#jc-travail').textContent = fmtHMS(travail * jours);
      $('#jc-dec').textContent = nf(travail * jours / 3600, 2);
      $('#jc-ampl').textContent = fmtHMS(amplitude);
      $('#jc-coup').textContent = coupure > 0 ? fmtHMS(coupure) : '—';
      $('#jc-sem').textContent = jours > 1 ? fmtHMS(travail) + ' / jour' : '—';
      // Le Québec dit « temps travaillé », et l'a écrit dans son balisage :
      // le réécrire en dur ici l'effacerait au premier calcul.
      var intitule = box.dataset.label || 'Temps de travail effectif';
      $('.jc-label', box).textContent = jours > 1
        ? intitule + ' sur ' + jours + ' jours' : intitule;

      // Québec : une présence de moins de trois heures est payée trois heures.
      var paye = travail;
      if (REGLES.paye) {
        paye = 0;
        p.forEach(function (x) { paye += Math.max(x[1] - x[0], REGLES.paye); });
        var cellPaye = $('#jc-paye');
        if (cellPaye) cellPaye.textContent = fmtHMS(paye * jours);
      }

      var courts = REGLES.mini ? p.filter(function (x) {
        return x[1] - x[0] < REGLES.mini;
      }).length : 0;
      var tropLong = !!REGLES.maxJour && travail > REGLES.maxJour;
      var tropLarge = LIMITE !== null && amplitude > LIMITE;
      // Trois services, c'est deux coupures : une de trop au Luxembourg.
      var tropCoupe = !!REGLES.coupureUnique && p.length > 2;

      $('#jc-note').textContent =
        verdict(p.length, amplitude, travail, paye, courts, tropLong, tropLarge, tropCoupe);
      box.classList.toggle('jc-alerte', tropLarge || courts > 0 || tropLong || tropCoupe);
    }

    /** Une seule phrase sous le résultat, et c'est la plus utile qui gagne :
        un dépassement passe avant un simple constat d'amplitude. */
    function verdict(n, amplitude, travail, paye, courts, tropLong, tropLarge, tropCoupe) {
      if (!n) return 'Renseignez au moins un service pour obtenir un résultat.';

      if (tropCoupe) {
        return n + ' services, donc ' + (n - 1) + ' coupures — l\'article L.211-16 ' +
               'n\'autorise qu\'une seule période de repos non rémunérée par journée.';
      }
      if (tropLarge) {
        return 'Amplitude de ' + fmtHMS(amplitude) + ' — au-delà de ' + REGLES.borne + '.';
      }
      if (tropLong) {
        return fmtHMS(travail) + ' de travail effectif — au-delà des 10 heures par jour ' +
               'que fixe l\'article L.211-12 du Code du travail.';
      }
      if (courts) {
        return courts + (courts > 1 ? ' services durent' : ' service dure') +
               ' moins de trois heures — c\'est la durée minimale d\'une prestation ' +
               'que fixe l\'article 21 de la loi du 16 mars 1971, sauf dérogation.';
      }
      if (REGLES.paye) {
        return paye > travail
          ? fmtHMS(travail) + ' travaillées mais ' + fmtHMS(paye) + ' payées — toute présence ' +
            'de moins de trois heures est indemnisée trois heures (article 58 LNT).'
          : 'Chaque présence atteint trois heures — l\'indemnité de l\'article 58 LNT ' +
            'ne s\'applique pas ici.';
      }
      if (amplitude === LIMITE) {
        return 'Amplitude de ' + fmtHMS(amplitude) + ' — c\'est exactement ' + REGLES.borne + '.';
      }
      return 'Amplitude de ' + fmtHMS(amplitude) + ' — sous ' + REGLES.borne + '.';
    }

    function syncJc() {
      var v = String(parseInt(jcJours.value, 10) || 1);
      $$('.chip[data-jc]').forEach(function (c) { c.classList.toggle('is-on', c.dataset.jc === v); });
    }

    PAIRES.forEach(function (p) {
      $(p[0]).addEventListener('input', calculer);
      $(p[1]).addEventListener('input', calculer);
    });
    jcJours.addEventListener('input', function () { syncJc(); calculer(); });
    $$('.chip[data-jc]').forEach(function (c) {
      c.addEventListener('click', function () { jcJours.value = c.dataset.jc; syncJc(); calculer(); });
    });

    syncJc();
    calculer();
  })();

  /* ---------- Menus dépliants de l'en-tête ----------
     Les <details> s'ouvrent et se ferment tout seuls, au clic comme au
     clavier : ce qui suit n'ajoute que les comportements qu'un menu doit
     avoir et qu'ils n'ont pas — un seul ouvert à la fois, fermeture par
     Échap et au clic à l'extérieur. Sans JavaScript, tout reste utilisable. */
  (function menusEntete() {
    var groupes = $$('.nav-groupe');
    if (!groupes.length) return;

    function fermerSauf(garde) {
      groupes.forEach(function (g) { if (g !== garde) g.open = false; });
    }

    groupes.forEach(function (g) {
      // On ferme les autres AU CLIC, pas sur l'événement « toggle » : celui-ci
      // est asynchrone, si bien que deux volets se chevaucheraient le temps
      // d'une image. Le clavier passe aussi par ici — activer un <summary> au
      // clavier déclenche un clic.
      $('summary', g).addEventListener('click', function () { fermerSauf(g); });
      // Suivre un lien doit refermer le volet : sur la page d'arrivée, le
      // menu resterait sinon ouvert sans raison.
      $$('a', g).forEach(function (a) {
        a.addEventListener('click', function () { g.open = false; });
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var ouverts = groupes.filter(function (g) { return g.open; });
      if (!ouverts.length) return;
      // Le focus revient sur l'intitulé du premier : sinon il reste dans le vide.
      var cible = $('summary', ouverts[0]);
      ouverts.forEach(function (g) { g.open = false; });
      cible.focus();
    });

    document.addEventListener('click', function (e) {
      if (!e.target.closest('.nav-groupe')) fermerSauf(null);
    });
  })();

  /* ---------------------------------------------------------
     11. Câblage des événements
     --------------------------------------------------------- */
  var userTouched = false;
  var badgeExemple = $('#res-exemple');
  ['input', 'click'].forEach(function (ev) {
    on('#calculatrice', ev, function () {
      userTouched = true;
      // Le résultat s'affiche au-dessus des champs : tant que rien n'a été
      // saisi, il faut dire que c'est une démonstration, pas un calcul du
      // visiteur. L'étiquette ne revient jamais une fois retirée.
      if (badgeExemple && !badgeExemple.hidden) badgeExemple.hidden = true;
    }, true);
  });

  /* Retour au calculateur : les pages atteignent quatorze écrans sur mobile.
     Le bouton n'apparaît qu'une fois l'outil sorti de l'écran. */
  (function () {
    var lien = $('#retour-calc'), cible = $('#calculatrice') || $('#services');
    if (!lien || !cible || !('IntersectionObserver' in window)) return;
    var fleche = $('span', lien);

    /* Sur les pages de jours fériés, le calculateur est 880 px plus bas que le
       texte d'accueil : le bouton s'affichait donc dès l'arrivée, par-dessus
       « L'essentiel », et sa flèche montait alors que la cible était dessous.
       On le tait tant que le visiteur n'a pas commencé à lire, et la flèche
       indique le sens réel du déplacement. */
    var visible = true, auDessus = false;

    function rafraichir() {
      var dessous = !auDessus;
      var montrer = !visible && (auDessus || window.pageYOffset > 400);
      lien.classList.toggle('is-on', montrer);
      if (fleche) fleche.textContent = dessous ? '↓' : '↑';
    }

    new IntersectionObserver(function (entrees) {
      var e = entrees[0];
      visible = e.isIntersecting;
      auDessus = e.boundingClientRect.top < 0;
      rafraichir();
    }, { rootMargin: '-80px 0px 0px 0px' }).observe(cible);

    var prevu = false;
    window.addEventListener('scroll', function () {
      if (prevu) return;
      prevu = true;
      requestAnimationFrame(function () { prevu = false; rafraichir(); });
    }, { passive: true });
  })();

  on(rowsBox, 'input', compute);
  on(rowsBox, 'click', function (e) {
    var sg = e.target.closest('.sg-btn');
    if (sg) {
      $$('.sg-btn', sg.closest('.sign-group')).forEach(function (b) {
        var on = b === sg;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      compute(); return;
    }
    var del = e.target.closest('.row-del');
    if (del) {
      if ($$('.row', rowsBox).length > 1) del.closest('.row').remove();
      else buildRows([['', '', '']]);
      compute();
    }
  });

  function appendRow(sign) {
    rowsBox.appendChild(rowTemplate('', '', '', sign));
    $('.row:last-child .r-h', rowsBox).focus();
  }
  on('#add-row', 'click', function () { appendRow('+'); });
  on('#sub-row', 'click', function () { appendRow('-'); });
  on(quick, 'input', compute);

  // Millisecondes : à la désactivation, les valeurs saisies sont effacées.
  // Les laisser dans des champs masqués fausserait le total sans rien montrer.
  on(optMs, 'change', function () {
    if (!msActif()) $$('.r-ms', rowsBox).forEach(function (i) { i.value = ''; });
    appliquerMs();
    compute();
  });

  /** Reporte le total sur la première ligne pour enchaîner les calculs :
      on cumule un mois d'heures sans ressaisir le sous-total à chaque fois. */
  function reporterTotal() {
    if (current !== 1) return showToast('Le report ne concerne que l\'addition');
    if (quick.value.trim()) quick.value = ''; // la saisie libre reprend la main sinon
    var sec = tab1Secondes;
    if (!sec) return showToast('Aucun total à reporter');

    var neg = sec < 0, abs = Math.abs(sec);
    var q = Math.round((abs - Math.floor(abs)) * 1000);
    abs = Math.floor(abs);
    if (q === 1000) { q = 0; abs += 1; }
    var h = Math.floor(abs / 3600), m = Math.floor((abs % 3600) / 60), s = abs % 60;

    buildRows([[h || '', m || '', s || '', neg ? '-' : '+', msActif() && q ? q : ''],
               ['', '', '', '+', '']]);
    compute();
    showToast('Total reporté sur la première ligne');
  }
  on('#btn-retenue', 'click', reporterTotal);

  /* Raccourcis clavier — ignorés dès qu'un champ a le focus, sinon taper « + »
     dans la saisie libre ajouterait une ligne au lieu d'écrire le signe. */
  document.addEventListener('keydown', function (e) {
    if (!A_CALC) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var a = document.activeElement;
    if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    if (a && a.isContentEditable) return;
    /* Une touche seule ne doit pas agir depuis n'importe où dans la page :
       taper « m » en lisant un article effaçait le calcul. Les raccourcis ne
       valent donc que si le focus est dans le calculateur — le lien
       d'évitement, un clic ou la tabulation y mènent (WCAG 2.1.4). */
    if (!a || !a.closest || !a.closest('#calculatrice')) return;

    var k = e.key.toLowerCase();
    if (current === 1 && (e.key === '+' || e.key === '-' || e.key === '−')) {
      appendRow(e.key === '+' ? '+' : '-'); e.preventDefault(); return;
    }
    if (k === 'w') { reporterTotal(); e.preventDefault(); return; }
    if (k === 'c') { $('#btn-copy').click(); e.preventDefault(); return; }
    if (k === 'm') { $('#btn-reset').click(); e.preventDefault(); }
  });

  [hStart, hEnd, hPause, hJours].forEach(function (el) { on(el, 'input', compute); });

  // Deux séries de pastilles cohabitent : on les distingue par leur attribut,
  // sinon un clic sur « 5 jours » écraserait la pause.
  function syncChips() {
    var p = String(parseFloat(hPause.value) || 0);
    var j = String(parseInt(hJours.value, 10) || 1);
    $$('.chip[data-pause]').forEach(function (c) { c.classList.toggle('is-on', c.dataset.pause === p); });
    $$('.chip[data-jours]').forEach(function (c) { c.classList.toggle('is-on', c.dataset.jours === j); });
  }
  $$('.chip[data-pause]').forEach(function (c) {
    c.addEventListener('click', function () { hPause.value = c.dataset.pause; syncChips(); compute(); });
  });
  $$('.chip[data-jours]').forEach(function (c) {
    c.addEventListener('click', function () { hJours.value = c.dataset.jours; syncChips(); compute(); });
  });
  [hPause, hJours].forEach(function (el) { on(el, 'input', syncChips); });

  [dStart, dEnd, dWe, dHol, dPays].forEach(function (el) { on(el, 'input', compute); });

  // Le pays choisi est retenu : un visiteur belge ne le resélectionne pas à chaque visite.
  on(dPays, 'change', function () {
    try { localStorage.setItem(PKEY, paysActif()); } catch (e) {}
  });

  [mH, mM, mS, mN].forEach(function (el) { on(el, 'input', compute); });
  $$('.sign-group-op .sg-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      $$('.sign-group-op .sg-btn').forEach(function (o) {
        var on = o === btn;
        o.classList.toggle('is-on', on);
        o.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      compute();
    });
  });

  /* ---------------------------------------------------------
     11 bis. Liens partageables
     L'état du calcul tient dans l'adresse, pour qu'un lien rouvre
     exactement le même calcul chez le destinataire.
     --------------------------------------------------------- */

  /** Construit les paramètres décrivant l'onglet visible. */
  function etatEnParametres() {
    var p = new URLSearchParams();
    p.set('t', current);
    if (current === 1) {
      if (quick.value.trim()) {
        p.set('q', quick.value.trim());
      } else {
        // Chaque ligne devient « ±h:m:s », le tout séparé par des tirets bas :
        // lisible dans la barre d'adresse et sans caractère à encoder.
        var lignes = $$('.row', rowsBox).map(function (row) {
          var h = +$('.r-h', row).value || 0, m = +$('.r-m', row).value || 0,
              s = +$('.r-s', row).value || 0, q = msActif() ? (+$('.r-ms', row).value || 0) : 0;
          if (!h && !m && !s && !q) return '';
          return rowSign(row) + h + ':' + m + ':' + s + (q ? '.' + q : '');
        }).filter(Boolean);
        if (lignes.length) p.set('l', lignes.join('_'));
      }
    } else if (current === 2) {
      p.set('hd', hStart.value); p.set('hf', hEnd.value);
      p.set('hp', String(parseFloat(hPause.value) || 0));
      p.set('hj', String(parseInt(hJours.value, 10) || 1));
    } else if (current === 3) {
      p.set('dd', dStart.value); p.set('df', dEnd.value);
      p.set('dw', dWe.checked ? 1 : 0); p.set('dh', dHol.checked ? 1 : 0);
      p.set('dp', paysActif());
    } else {
      p.set('mh', mH.value || 0); p.set('mm', mM.value || 0); p.set('mz', mS.value || 0);
      p.set('mo', opActif()); p.set('mn', mN.value);
    }
    return p;
  }

  /** Adresse partageable. La base vient de la balise canonique : un lien
      partagé pointe donc vers l'adresse propre de la page, pas vers
      « /index.html » ni vers une éventuelle variante. */
  function lienPartage() {
    var can = $('link[rel="canonical"]');
    var base = can ? can.href : location.origin + location.pathname;
    return base.split('?')[0].split('#')[0] + '?' + etatEnParametres().toString();
  }

  /** Applique les paramètres reçus — ceux de l'adresse par défaut, ou un
      instantané pris plus tôt, ce qui sert à revenir sur une remise à zéro.
      Renvoie l'onglet demandé, ou 0. */
  function appliquerParametres(source) {
    var p = source || new URLSearchParams(location.search);
    if (!p.toString()) return 0;
    var t = parseInt(p.get('t'), 10);

    if (p.has('q')) { quick.value = p.get('q'); }
    if (p.has('l')) {
      quick.value = '';
      var lignes = p.get('l').split('_').map(function (bloc) {
        var m = /^([+-])(\d+):(\d+):(\d+)(?:\.(\d+))?$/.exec(bloc);
        return m ? [+m[2] || '', +m[3] || '', +m[4] || '', m[1], m[5] ? +m[5] : ''] : null;
      }).filter(Boolean);
      if (lignes.length) {
        if (lignes.length === 1) lignes.push(['', '', '', '+', '']);
        buildRows(lignes);
      }
    }
    if (p.has('hd')) hStart.value = p.get('hd');
    if (p.has('hf')) hEnd.value = p.get('hf');
    if (p.has('hp')) { hPause.value = p.get('hp'); syncChips(); }
    if (p.has('hj')) { hJours.value = p.get('hj'); syncChips(); }
    if (p.has('dd')) dStart.value = p.get('dd');
    if (p.has('df')) dEnd.value = p.get('df');
    if (p.has('dw')) dWe.checked = p.get('dw') === '1';
    if (p.has('dh')) dHol.checked = p.get('dh') === '1';
    if (p.has('dp') && PAYS[p.get('dp')]) dPays.value = p.get('dp');
    if (p.has('mh')) mH.value = p.get('mh');
    if (p.has('mm')) mM.value = p.get('mm');
    if (p.has('mz')) mS.value = p.get('mz');
    if (p.has('mn')) mN.value = p.get('mn');
    if (p.has('mo')) {
      var vise = p.get('mo') === '/' ? '/' : 'x';
      $$('.sign-group-op .sg-btn').forEach(function (b) {
        var on = b.dataset.op === vise;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    return t >= 1 && t <= 4 ? t : 0;
  }

  on('#btn-share', 'click', function () {
    var url = lienPartage();
    // Sur mobile, la feuille de partage du système est plus utile qu'un
    // presse-papiers ; ailleurs on copie, faute de mieux.
    if (navigator.share) {
      navigator.share({ title: document.title, url: url }).catch(function () {});
      return;
    }
    var done = function () { showToast('Lien du calcul copié ✓'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () { fallbackCopy(url, done); });
    } else fallbackCopy(url, done);
  });

  /* ---------------------------------------------------------
     12. Initialisation
     --------------------------------------------------------- */
  function setDefaultDates() {
    var now = new Date();
    var t = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    dStart.value = new Date(t).toISOString().slice(0, 10);
    dEnd.value = new Date(t + 30 * DAY_MS).toISOString().slice(0, 10);
  }

  /** Pays d'ouverture : celui de la page (<body data-pays>) sinon le dernier choisi. */
  function initPays() {
    var page = document.body.getAttribute('data-pays');
    if (PAYS[page]) { dPays.value = page; return; }
    try {
      var memo = localStorage.getItem(PKEY);
      if (PAYS[memo]) dPays.value = memo;
    } catch (e) {}
  }

  /* Jeûne genevois et Lundi du Jeûne fédéral : deux dates mobiles de septembre
     que la page suisse met en avant. Écrites en dur, elles étaient périmées
     trois semaines par an. Le HTML porte la prochaine date connue à la
     publication, ce script la recalcule au chargement : le texte ne bouge donc
     que le jour où il aurait été faux. */
  (function jeunesSuisses() {
    var ge = $('#jeune-ge'), fed = $('#jeune-fed');
    if (!ge || !fed) return;

    function dimanche(an, n) {          // n-ième dimanche de septembre, en UTC
      var d = new Date(Date.UTC(an, 8, 1));
      d.setUTCDate(1 + ((7 - d.getUTCDay()) % 7) + (n - 1) * 7);
      return d;
    }
    function plus(d, j) { return new Date(d.getTime() + j * DAY_MS); }

    var auj = aujourdHuiUTC(), an = new Date(auj).getUTCFullYear();
    for (var i = 0; i < 2; i++) {
      var g = plus(dimanche(an + i, 1), 4);   // le jeudi qui suit
      if (g.getTime() >= auj) {
        ge.textContent = dateLongue(g.getTime(), true);
        fed.textContent = dateLongue(plus(dimanche(an + i, 3), 1).getTime(), true);
        return;
      }
    }
  })();

  // L'année du pied de page vaut pour toutes les pages, calculateur ou non.
  var an = $('#year');
  if (an) an.textContent = new Date().getFullYear();

  // Tout le reste n'a de sens que là où le calculateur à onglets est présent.
  if (A_CALC) {
    // Le marqueur data-ms est déjà posé par le script d'en-tête ; on aligne
    // simplement la case à cocher sur le choix mémorisé.
    try { optMs.checked = localStorage.getItem(MSKEY) === '1'; } catch (e) {}
    appliquerMs();

    // Les lignes de départ sont déjà dans le HTML (évite tout décalage au chargement)
    if (!$('.row', rowsBox)) buildRows();
    setDefaultDates();
    initPays();
    syncChips();
    drawHist();
    // Un lien partagé impose son état et son onglet ; à défaut, les pages
    // satellites indiquent l'onglet à ouvrir via <body data-tab="2">.
    var depuisLien = appliquerParametres();
    var onglet = depuisLien || parseInt(document.body.getAttribute('data-tab'), 10);
    activate(onglet >= 1 && onglet <= 4 ? onglet : 1);
  }
})();
