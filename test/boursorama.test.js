const test = require('node:test');
const assert = require('node:assert/strict');
const { _internal: b } = require('../lib/boursorama');

const DAY_MS = 86_400_000;
const days = (iso) => Date.UTC(...iso.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v)))) / DAY_MS;
const iso = (d) => new Date(d * DAY_MS).toISOString().slice(0, 10);

// Série de séances (jours ouvrés uniquement) avec un cours = index + 100.
function weekdayBars(fromIso, toIso) {
  const bars = [];
  for (let d = days(fromIso); d <= days(toIso); d += 1) {
    const weekday = new Date(d * DAY_MS).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const c = 100 + bars.length;
    bars.push({ d, o: c, h: c, l: c, c });
  }
  return bars;
}

test('shiftMonths recule en mois calendaires en bornant la fin de mois', () => {
  assert.equal(iso(b.shiftMonths(days('2026-03-31'), 1)), '2026-02-28');
  assert.equal(iso(b.shiftMonths(days('2024-03-31'), 1)), '2024-02-29');
  assert.equal(iso(b.shiftMonths(days('2026-12-05'), 6)), '2026-06-05');
  assert.equal(iso(b.shiftMonths(days('2026-12-05'), 60)), '2021-12-05');
  assert.equal(iso(b.shiftMonths(days('2026-01-15'), 1)), '2025-12-15');
});

test('parisTodayDays utilise le calendrier de Paris', () => {
  // 23h30 UTC le 31 décembre = déjà le 1er janvier à Paris.
  assert.equal(iso(b.parisTodayDays(new Date('2026-12-31T23:30:00Z'))), '2027-01-01');
  assert.equal(iso(b.parisTodayDays(new Date('2026-06-15T10:00:00Z'))), '2026-06-15');
});

test('computeQuote : référence = première séance à partir de la date cible', () => {
  // Historique de 1825 jours se terminant un vendredi.
  const today = days('2026-12-05'); // samedi
  const bars = weekdayBars(iso(today - 1825), '2026-12-04');
  const quote = b.computeQuote(bars, today);
  const closeOn = (isoDay) => bars.find((bar) => bar.d >= days(isoDay)).c;
  const pct = (from) => ((bars.at(-1).c - from) / from) * 100;

  assert.equal(quote.price, bars.at(-1).c);
  assert.equal(quote.asOf, '2026-12-04');
  assert.ok(Math.abs(quote.dayPct - pct(bars.at(-2).c)) < 1e-9);
  assert.ok(Math.abs(quote.m1Pct - pct(closeOn('2026-11-05'))) < 1e-9);
  assert.ok(Math.abs(quote.m6Pct - pct(closeOn('2026-06-05'))) < 1e-9);
  assert.ok(Math.abs(quote.y1Pct - pct(closeOn('2025-12-05'))) < 1e-9);
  assert.ok(Math.abs(quote.y5Pct - pct(closeOn('2021-12-05'))) < 1e-9);
});

test('computeQuote : la variation 5 ans existe aussi quand la cible tombe un week-end', () => {
  // Un jeudi : 1825 jours avant tombe un samedi → la série commence le lundi suivant.
  const today = days('2026-12-10');
  const bars = weekdayBars(iso(today - 1825), '2026-12-09');
  assert.equal(new Date((today - 1825) * DAY_MS).getUTCDay(), 6);
  const quote = b.computeQuote(bars, today);
  assert.ok(Number.isFinite(quote.y5Pct), 'y5Pct doit être défini');
});

test("computeQuote : pas de variation quand l'historique est trop court", () => {
  const today = days('2026-12-05');
  const bars = weekdayBars('2025-06-01', '2026-12-04');
  const quote = b.computeQuote(bars, today);
  assert.equal(quote.y5Pct, null);
  assert.ok(Number.isFinite(quote.y1Pct));
});

test('buildSpark : un an de cours, au plus ~64 points, dernier point = dernier cours', () => {
  const today = days('2026-12-05');
  const bars = weekdayBars('2021-12-06', '2026-12-04');
  const { spark, y1Pct } = b.computeQuote(bars, today);
  assert.ok(spark.c.length <= 65 && spark.c.length >= 50);
  assert.equal(spark.t.length, spark.c.length);
  assert.equal(spark.c.at(-1), bars.at(-1).c);
  assert.equal(iso(spark.t[0]), '2025-12-05');
  // Le premier point est la référence de la variation 1 an.
  assert.ok(Math.abs(((spark.c.at(-1) - spark.c[0]) / spark.c[0]) * 100 - y1Pct) < 1e-6);
});

test('parseLiveBar / tickDay décodent la séance renvoyée par UpdateCharts', () => {
  const body = {
    d: [
      {
        o: 63.75,
        h: 64,
        l: 63.15,
        c: 63.5,
        v: 355206,
        var: 0.3,
        qt: [
          { d: 2612041055, o: 63.5, h: 63.5, l: 63.5, c: 63.5, v: 153481 },
          { d: 2612041056, o: 63.5, h: 63.5, l: 63.5, c: 63.5, v: 0 },
        ],
      },
    ],
  };
  assert.deepEqual(b.parseLiveBar(body), { d: days('2026-12-04'), o: 63.75, h: 64, l: 63.15, c: 63.5 });
  assert.equal(b.tickDay(2602301000), null); // 30 février
  assert.equal(b.tickDay(12345), null);
  assert.equal(b.parseLiveBar({ d: [] }), null);
  assert.equal(b.parseLiveBar({ d: [{ o: 1, h: 1, l: 1, c: 1, qt: [] }] }), null);
  assert.equal(b.parseLiveBar({ d: [{ o: 1, h: 1, l: 1, c: 0, qt: [{ d: 2612041054 }] }] }), null, 'clôture nulle');
});

test('isValidBar écarte les séances sans date ou à clôture nulle', () => {
  assert.equal(b.isValidBar({ d: 20791, o: 44, h: 44.5, l: 43.8, c: 44.16 }), true);
  assert.equal(b.isValidBar({ d: 20791, o: 0, h: 0, l: 0, c: 0 }), false);
  assert.equal(b.isValidBar({ d: 0, o: 44, h: 44, l: 44, c: 44 }), false);
  assert.equal(b.isValidBar({ d: 20791, o: 44, h: 44, l: 44 }), false);
});

test('mergeLiveBar ajoute ou rafraîchit la séance du jour, ignore le reste', () => {
  const bars = [
    { d: 100, o: 10, h: 10, l: 10, c: 10 },
    { d: 101, o: 11, h: 11, l: 11, c: 11 },
  ];
  const live = (d, c) => ({ d, o: c, h: c, l: c, c });
  assert.equal(b.mergeLiveBar(bars, live(102, 12), 102).at(-1).c, 12);
  assert.equal(b.mergeLiveBar(bars, live(102, 12), 102).length, 3);
  assert.equal(b.mergeLiveBar(bars, live(101, 11.5), 102).at(-1).c, 11.5);
  assert.equal(b.mergeLiveBar(bars, live(101, 11.5), 102).length, 2);
  assert.equal(b.mergeLiveBar(bars, live(100, 9), 102), bars); // plus ancien
  assert.equal(b.mergeLiveBar(bars, live(103, 12), 102), bars); // dans le futur
  assert.equal(b.mergeLiveBar(bars, live(102, 30), 102), bars); // aberrant
  assert.equal(b.mergeLiveBar(bars, null, 102), bars);
  assert.equal(bars.length, 2, "l'historique d'origine n'est pas modifié");
});

const FORUM_HTML = `
<table><tbody>
  <tr class="c-table__row">
    <td><div class="c-table__date">
      <a href="/bourse/forum/1rPCOV/detail/1/" title="Voir le sujet">  Premier   sujet </a>
      <a href="/bourse/forum/1rPCOV/detail/1/" title="aller à la page">1</a>
      <a href="/bourse/forum/1rPCOV/detail/1/page-2" title="aller à la page">2</a>
    </div></td>
    <td><span class="u-color-big-stone c-table__last-message">1 déc. 12:06</span>
        <span class="u-color-big-stone c-table__last-message">par Alice</span></td>
  </tr>
  <tr class="c-table__row">
    <td><div class="c-table__date"><a href="javascript:alert(1)" title="Voir le sujet">Piège</a></div></td>
    <td><span class="c-table__last-message">30 nov.</span></td>
  </tr>
  <tr class="c-table__row">
    <td><div class="c-table__date"><a href="https://www.boursorama.com/bourse/forum/1rPCOV/detail/3/" title="Voir le sujet">Troisième</a></div></td>
    <td></td>
  </tr>
  <tr class="c-table__row">
    <td><div class="c-table__date"><a href="/bourse/forum/1rPCOV/detail/4/" title="Voir le sujet">2026</a></div></td>
    <td><span class="c-table__last-message">29 nov. 18:04</span></td>
  </tr>
</tbody></table>`;

test('parseTopics extrait titre, lien absolu et date de la même ligne', () => {
  const topics = b.parseTopics(FORUM_HTML);
  assert.deepEqual(topics, [
    { title: 'Premier sujet', linkUrl: 'https://www.boursorama.com/bourse/forum/1rPCOV/detail/1/', date: '1 déc. 12:06' },
    { title: 'Troisième', linkUrl: 'https://www.boursorama.com/bourse/forum/1rPCOV/detail/3/', date: null },
    { title: '2026', linkUrl: 'https://www.boursorama.com/bourse/forum/1rPCOV/detail/4/', date: '29 nov. 18:04' },
  ]);
});

test("parseTopics n'analyse que le tableau des sujets, avec le même résultat", () => {
  const noise = (n) => '<div><a href="/x" title="Voir le sujet">bruit</a></div>'.repeat(n);
  const page = `<html><body>${noise(500)}${FORUM_HTML}<table><tr><td>pied</td></tr></table>${noise(500)}</body></html>`;
  const fragment = b.topicsFragment(page);
  assert.ok(fragment.startsWith('<table>') && fragment.length < FORUM_HTML.length + 10);
  assert.deepEqual(b.parseTopics(page), b.parseTopics(FORUM_HTML));
  assert.equal(b.topicsFragment('<p>aucun sujet</p>'), '');
  // Structure inattendue (pas de <table>) : on garde toute la page.
  const loose = '<div class="c-table__date"><a href="/bourse/forum/1rPCOV/detail/9/" title="Voir le sujet">Seul</a></div>';
  assert.equal(b.topicsFragment(loose), loose);
  assert.equal(b.parseTopics(loose)[0].title, 'Seul');
});

const attr = (value) => JSON.stringify(value).replace(/"/g, '&quot;');
const QUOTE_HTML = `
<div data-ist-init="${attr({ symbol: '$INDU', last: 50760.79, previousClose: 51156.87 })}"></div>
<div data-faceplate="1" data-faceplate-symbol="1rPCOV" data-ist-init="${attr({
  symbol: '1rPCOV',
  last: 44.16,
  previousClose: 44.06,
  tradeDate: '2026-12-04 17:35:05',
})}"></div>
<table>
  <tr><td>1 mois</td><td>−2,77%</td></tr>
  <tr><td>6 mois</td><td>-17,38%</td></tr>
  <tr><td>1 an</td><td>-18,75 %</td></tr>
  <tr><td>5 ans</td><td>+1 039,46%</td></tr>
  <tr><td>1 an</td><td>+99%</td></tr>
</table>`;

test('parseQuotePage choisit la bonne société et lit le tableau des variations', () => {
  const quote = b.parseQuotePage(QUOTE_HTML, '1rPCOV');
  assert.equal(quote.price, 44.16);
  assert.ok(Math.abs(quote.dayPct - ((44.16 - 44.06) / 44.06) * 100) < 1e-9);
  assert.equal(quote.m1Pct, -2.77);
  assert.equal(quote.m6Pct, -17.38);
  assert.equal(quote.y1Pct, -18.75);
  assert.equal(quote.y5Pct, 1039.46);
  assert.equal(quote.asOf, '2026-12-04');
  assert.equal(quote.spark, null);
  assert.throws(() => b.parseQuotePage(QUOTE_HTML.replace(/1rPCOV/g, '1rPXXX'), '1rPCOV'), /symbole inattendu|cours absent/);
});

test('parseQuotePage refuse un cours nul ou vide (Number(null) vaut 0)', () => {
  const page = (init) => `<div data-faceplate="1" data-faceplate-symbol="1rPCOV" data-ist-init="${attr(init)}"></div>`;
  assert.throws(() => b.parseQuotePage(page({ symbol: '1rPCOV', last: null, previousClose: 44.06 }), '1rPCOV'), /cours absent/);
  assert.throws(() => b.parseQuotePage(page({ symbol: '1rPCOV', last: '', previousClose: 44.06 }), '1rPCOV'), /cours absent/);
  assert.throws(() => b.parseQuotePage(page({ symbol: '1rPCOV', last: 0 }), '1rPCOV'), /cours absent/);
  const quote = b.parseQuotePage(page({ symbol: '1rPCOV', last: '44.16', previousClose: null }), '1rPCOV');
  assert.equal(quote.price, 44.16);
  assert.equal(quote.dayPct, null);
});

test('parseFrenchNumber gère espaces, virgule, signe moins typographique', () => {
  assert.equal(b.parseFrenchNumber('−17,38 %'), -17.38);
  assert.equal(b.parseFrenchNumber('+2,46%'), 2.46);
  assert.equal(b.parseFrenchNumber('1 234,5'), 1234.5);
  assert.equal(b.parseFrenchNumber(''), null);
  assert.equal(b.parseFrenchNumber('n/d'), null);
});
