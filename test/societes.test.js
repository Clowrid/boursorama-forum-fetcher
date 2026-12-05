const test = require('node:test');
const assert = require('node:assert/strict');
const societes = require('../lib/societes');

const valid = { code: 'AAA', displayName: 'Aaa', boursoramaCode: '1rPAAA', yahooTicker: 'AAA.PA' };

test("la configuration se charge et place le portefeuille en tête, dans l'ordre du fichier", () => {
  const list = societes.all();
  assert.deepEqual(
    list.filter((s) => s.portfolio).map((s) => s.code),
    ['COV', 'GFC', 'MERY', 'CARM', 'COVH', 'ICAD']
  );
  assert.deepEqual(
    list.slice(0, 6).map((s) => s.code),
    ['COV', 'GFC', 'MERY', 'CARM', 'COVH', 'ICAD']
  );
  assert.equal(societes.byCode('CARM').boursoramaCode, '1rPCARM');
  assert.equal(societes.byCode('nope'), null);
});

test('validate refuse les entrées invalides', () => {
  assert.doesNotThrow(() => societes.validate([valid, { ...valid, code: 'BBB', portfolio: true }]));
  assert.throws(() => societes.validate({}), /tableau/);
  assert.throws(() => societes.validate([valid, valid]), /double/);
  assert.throws(() => societes.validate([{ ...valid, yahooTicker: '' }]), /yahooTicker/);
  assert.throws(() => societes.validate([{ ...valid, boursoramaCode: '1rP"]' }]), /non autorisés/);
  assert.throws(() => societes.validate([{ ...valid, portfolio: 'oui' }]), /portfolio/);
  assert.throws(() => societes.validate([{ ...valid, logoUrl: 'http://x/logo.png' }]), /logoUrl/);
});
