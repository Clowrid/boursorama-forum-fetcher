const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// js/format.js est un module ES destiné au navigateur (sans import relatif) : on le charge
// via une URL data: pour ne pas dépendre de la détection ESM de la version de Node.
async function loadFormat() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'format.js'), 'utf8');
  return import(`data:text/javascript,${encodeURIComponent(source)}`);
}

test('formatPct : signe typographique, virgule, espace fine avant %', async () => {
  const { formatPct } = await loadFormat();
  assert.equal(formatPct(-17.384), '−17,38 %');
  assert.equal(formatPct(2.456), '+2,46 %');
  assert.equal(formatPct(0.004), '0,00 %');
  assert.equal(formatPct(-0.004), '0,00 %');
  assert.equal(formatPct(1039.46), '+1\u202f039\u202f%', 'aucune décimale au-delà de 1 000 %');
  assert.equal(formatPct(100.76), '+100,8\u202f%', 'une décimale au-delà de 100 %');
  assert.equal(formatPct(-99.994), '−99,99\u202f%');
  assert.equal(formatPct(null), '—');
});

test('trend reste cohérent avec la valeur arrondie affichée', async () => {
  const { trend } = await loadFormat();
  assert.equal(trend(0.004), 'neutral');
  assert.equal(trend(0.006), 'up');
  assert.equal(trend(-0.006), 'down');
  assert.equal(trend(undefined), 'neutral');
});

test('formatPrice : trois décimales sous 10 €, deux au-delà', async () => {
  const { formatPrice } = await loadFormat();
  assert.equal(formatPrice(0.756), '0,756 €');
  assert.equal(formatPrice(3.77), '3,77 €');
  assert.equal(formatPrice(810), '810,00 €');
  assert.equal(formatPrice(Number.NaN), '—');
});

test('formatSessionDate et formatDay', async () => {
  const { formatSessionDate, formatDay } = await loadFormat();
  assert.equal(formatSessionDate('2026-12-04'), 'vendredi 4 décembre 2026');
  assert.equal(formatSessionDate('n/d'), null);
  assert.equal(formatDay(Date.UTC(2026, 11, 4) / 86_400_000), '4 déc. 2026');
});
