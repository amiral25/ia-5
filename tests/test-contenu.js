/* Ce que disent les pages, et pas seulement comment elles s'affichent.

   Ces contrôles existent parce que deux pages — « À propos » et la page
   d'erreur — ont porté le texte des mentions légales sans qu'aucune suite ne
   bronche : elles s'affichaient parfaitement. D'où les vérifications ci-
   dessous : identité de chaque page, ancres, chiffres écrits dans les phrases,
   et réponses effectivement imprimées. */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const DOCS = process.env.DOCS || path.join(__dirname, '..', 'docs');
const B = process.env.BASE_URL || 'http://127.0.0.1:8099';
let pass = 0, fail = 0;
const ck = (n, ok, info) => {
  ok ? pass++ : (fail++, console.log('✘ ' + n + ' → ' + info));
};
const texte = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\u00a0|\u202f/g, ' ')
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// ---------- Calendriers recalculés ici, indépendamment du site ----------
const J = 86400000;
const utc = (a, m, j) => Date.UTC(a, m - 1, j);
const jourSem = (t) => new Date(t).getUTCDay();
function paques(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4,
    f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
    i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return utc(y, Math.floor(n / 31), (n % 31) + 1);
}
const rang = (y, m, wd, n) => { const t = utc(y, m, 1); return t + (((wd - jourSem(t) + 7) % 7) + (n - 1) * 7) * J; };
const FIXES = {
  france: [[1, 1], [5, 1], [5, 8], [7, 14], [8, 15], [11, 1], [11, 11], [12, 25]],
  belgique: [[1, 1], [5, 1], [7, 21], [8, 15], [11, 1], [11, 11], [12, 25]],
  suisse: [[1, 1], [8, 1], [12, 25]],
  luxembourg: [[1, 1], [5, 1], [5, 9], [6, 23], [8, 15], [11, 1], [12, 25], [12, 26]],
  quebec: [[1, 1], [6, 24], [7, 1], [12, 25]],
};
const MOBILES = { france: [1, 39, 50], belgique: [1, 39, 50], suisse: [-2, 1, 39, 50], luxembourg: [1, 39, 50], quebec: [-2] };
function feries(y, pays) {
  const s = new Set([...FIXES[pays].map(([m, j]) => utc(y, m, j)), ...MOBILES[pays].map((n) => paques(y) + n * J)]);
  if (pays === 'quebec') {
    let t = utc(y, 5, 24); while (jourSem(t) !== 1) t -= J;   // lundi précédant le 25 mai
    s.add(t); s.add(rang(y, 9, 1, 1)); s.add(rang(y, 10, 1, 2));
  }
  return s;
}
const weekEnd = (y, p) => [...feries(y, p)].filter((t) => [0, 6].includes(jourSem(t))).length;
function ouvres(y, p) {
  const f = feries(y, p); let n = 0;
  for (let t = utc(y, 1, 1); t < utc(y + 1, 1, 1); t += J) if (![0, 6].includes(jourSem(t)) && !f.has(t)) n++;
  return n;
}
const NOMBRES = { aucun: 0, un: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6 };

(async () => {
  const pages = fs.readdirSync(DOCS).filter((f) => f.endsWith('.html')).sort();
  const html = Object.fromEntries(pages.map((f) => [f, fs.readFileSync(path.join(DOCS, f), 'utf8')]));

  // 1. Chaque page est bien elle-même.
  const h1 = {}, corps = {};
  for (const f of pages) {
    const t = texte((html[f].match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [, ''])[1]);
    const a = texte((html[f].match(/<article class="content"[\s\S]*?<\/article>/) || [''])[0]);
    ck(`${f} : un titre principal`, t.length > 3, `« ${t} »`);
    ck(`${f} : titre principal unique`, !(t in h1), `le même que ${h1[t]} : « ${t} »`);
    ck(`${f} : contenu propre à la page`, !a || !(a in corps), `identique à ${corps[a]}`);
    h1[t] = f; corps[a] = f;
  }
  ck('« À propos » parle bien de la méthode', /algorithme de Meeus/.test(texte(html['a-propos.html'])), 'méthode absente');
  ck('la page 404 dit que la page n’existe pas', /n'existe pas/.test(html['404.html'].split('<h1')[1] || ''), 'texte absent');

  // 2. Toute ancre citée existe à l'arrivée.
  for (const f of pages) {
    for (const [, cible, ancre] of html[f].matchAll(/href="([a-z0-9-]+\.html)?#([\w-]+)"/g)) {
      const c = cible || f;
      ck(`${f} → ${c}#${ancre}`, html[c] && new RegExp(`\\bid="${ancre}"`).test(html[c]), 'ancre inexistante');
    }
  }

  // 3. Les chiffres écrits dans les phrases sont ceux du calendrier.
  for (const pays of Object.keys(FIXES)) {
    const t = texte(html[`jours-feries-${pays}.html`]);
    const vus = [...t.matchAll(/En (20\d\d), (aucun|\d+) jours? fériés? (?:ne )?tomben?t? (?:un samedi|.{0,30}?samedi).*?(\d+) jours ouvrés au total/g)];
    ck(`${pays} : phrases de décompte trouvées`, vus.length >= 2, vus.length);
    for (const [, y, n, o] of vus) {
      const a = n === 'aucun' ? 0 : +n;
      ck(`${pays} ${y} : ${weekEnd(+y, pays)} férié(s) le week-end`, a === weekEnd(+y, pays), `le texte dit ${n}`);
      ck(`${pays} ${y} : ${ouvres(+y, pays)} jours ouvrés`, +o === ouvres(+y, pays), `le texte dit ${o}`);
    }
  }
  {
    const t = texte(html['calcul-jours-ouvres.html']);
    const vus = [...t.matchAll(/En (20\d\d) , (\w+)(?: fériés)? tombent (?:un samedi|un week-end).*?(\d+) jours ouvrés/g)];
    ck('jours ouvrés : deux années annoncées en toutes lettres', vus.length === 2, vus.length);
    for (const [, y, n, o] of vus) {
      ck(`jours ouvrés ${y} : ${weekEnd(+y, 'france')} fériés le week-end`, NOMBRES[n] === weekEnd(+y, 'france'), `le texte dit « ${n} »`);
      ck(`jours ouvrés ${y} : ${ouvres(+y, 'france')} jours`, +o === ouvres(+y, 'france'), `le texte dit ${o}`);
    }
    // Le tableau par pays : une colonne par année, chacune recalculée.
    const h = html['calcul-jours-ouvres.html'];
    const bloc = (h.match(/<table>(?:(?!<\/table>)[\s\S])*?selon le pays[\s\S]*?<\/table>/) || [''])[0];
    const annees = [...bloc.matchAll(/<th scope="col">(20\d\d)<\/th>/g)].map((m) => +m[1]);
    ck('tableau par pays : deux années', annees.length === 2, annees.join(' '));
    for (const [nom, pays] of [['France', 'france'], ['Belgique', 'belgique'], ['Suisse', 'suisse'], ['Luxembourg', 'luxembourg'], ['Québec', 'quebec']]) {
      const l = texte((bloc.match(new RegExp(`<tr><td><strong>${nom}[\\s\\S]*?</tr>`)) || [''])[0]);
      const n = [...l.matchAll(/\d+/g)].map((m) => +m[0]);
      const att = [feries(annees[0], pays).size, ...annees.map((y) => ouvres(y, pays))];
      ck(`tableau par pays : ${nom}`, n.join() === att.join(), `${n} au lieu de ${att}`);
    }
  }

  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });

  // 4. À l'impression, les réponses des questions fréquentes sont dépliées,
  //    puis chacune reprend l'état où le visiteur l'avait laissée.
  for (const f of ['index.html', 'jours-feries-france.html', 'journee-coupee-quebec.html']) {
    const p = await b.newPage();
    await p.goto(`${B}/${f}`, { waitUntil: 'load' });
    await p.evaluate(() => { document.querySelector('.faq details').open = true; });
    const etat = () => p.$$eval('.faq details', (l) => l.filter((d) => d.open).length + '/' + l.length);
    await p.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    const [o, n] = (await etat()).split('/');
    ck(`${f} : toutes les réponses imprimées`, o === n && +n > 0, `${o}/${n}`);
    await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    ck(`${f} : l'état d'origine est rendu`, (await etat()) === `1/${n}`, await etat());
    await p.close();
  }

  // 4 bis. Le résultat dessiné dans le HTML a les mêmes cellules que celui du
  //        script : une cellule ajoutée d'un seul côté décale la page au
  //        chargement, assez peu pour passer pour du bruit de mesure.
  for (const f of pages.filter((x) => /id="res-grid"/.test(html[x]))) {
    const bloc = html[f].slice(html[f].indexOf('id="res-grid"')).split('id="res-err"')[0].split('id="res-note"')[0];
    const avant = [...bloc.matchAll(/<span>([^<]*)<\/span><\/div>/g)].map((m) => texte(m[1])).length;
    const p = await b.newPage();
    await p.goto(`${B}/${f}`, { waitUntil: 'load' });
    const apres = await p.locator('#res-grid .res-cell').count();
    ck(`${f} : autant de cellules avant et après le script`, avant === apres, `${avant} puis ${apres}`);
    await p.close();
  }

  // 5. La page d'erreur garde son style et ses liens dans un sous-dossier.
  {
    const p = await b.newPage();
    const r = await p.goto(`${B}/un/dossier/inconnu`, { waitUntil: 'load' });
    ck('adresse inconnue : réponse 404', r.status() === 404, r.status());
    ck('feuille de style chargée', await p.evaluate(() => [...document.styleSheets].some((s) => /\/style\.css$/.test(s.href || '') && s.cssRules.length > 50)), 'absente');
    const l = await p.$$eval('main a', (a) => a.map((x) => new URL(x.href).pathname));
    ck('liens partant de la racine', l.length > 8 && l.every((x) => x === '/' || /^\/[\w-]+\.html$/.test(x)), l.join(' '));
    await p.close();
  }

  await b.close();
  console.log(`\nRÉSULTAT : ${pass} réussis, ${fail} échoués`);
  process.exit(fail ? 1 : 0);
})();
