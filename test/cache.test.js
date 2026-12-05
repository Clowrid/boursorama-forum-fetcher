const test = require('node:test');
const assert = require('node:assert/strict');
const cache = require('../lib/cache');

test.beforeEach(() => cache.clear());

test('une valeur null est mise en cache (pas de nouvel appel)', async () => {
  let calls = 0;
  const producer = async () => {
    calls += 1;
    return null;
  };
  assert.deepEqual(await cache.memoize('k', 1000, producer), { value: null, hit: false });
  assert.deepEqual(await cache.memoize('k', 1000, producer), { value: null, hit: true });
  assert.equal(calls, 1);
});

test('les appels concurrents partagent la même requête', async () => {
  let calls = 0;
  const producer = () =>
    new Promise((resolve) => {
      calls += 1;
      setTimeout(() => resolve(42), 10);
    });
  const results = await Promise.all([cache.memoize('k', 1000, producer), cache.memoize('k', 1000, producer)]);
  assert.equal(calls, 1);
  assert.deepEqual(
    results.map((r) => r.value),
    [42, 42]
  );
});

test("les erreurs ne sont mises en cache qu'avec errorTtlMs", async () => {
  let calls = 0;
  const failing = async () => {
    calls += 1;
    throw new Error('boom');
  };
  await assert.rejects(cache.memoize('a', 1000, failing), /boom/);
  await assert.rejects(cache.memoize('a', 1000, failing), /boom/);
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(cache.memoize('b', 1000, failing, { errorTtlMs: 1000 }), /boom/);
  await assert.rejects(cache.memoize('b', 1000, failing, { errorTtlMs: 1000 }), /boom/);
  assert.equal(calls, 1);
});

test('les entrées expirent', async () => {
  let calls = 0;
  const producer = async () => ++calls;
  await cache.memoize('k', 5, producer);
  await new Promise((resolve) => setTimeout(resolve, 15));
  const { value, hit } = await cache.memoize('k', 5, producer);
  assert.equal(hit, false);
  assert.equal(value, 2);
});

test('ttlMs peut dépendre de la valeur produite', async () => {
  let calls = 0;
  const producer = async () => ({ partial: ++calls === 1 });
  const ttl = (value) => (value.partial ? 5 : 1000);
  assert.equal((await cache.memoize('k', ttl, producer)).value.partial, true);
  await new Promise((resolve) => setTimeout(resolve, 15));
  // Le résultat partiel a expiré vite ; le complet est gardé.
  assert.equal((await cache.memoize('k', ttl, producer)).value.partial, false);
  assert.equal((await cache.memoize('k', ttl, producer)).hit, true);
  assert.equal(calls, 2);
});

test('un producteur qui lève une exception synchrone ne bloque pas la clé', async () => {
  let calls = 0;
  const producer = () => {
    calls += 1;
    throw new Error('sync');
  };
  await assert.rejects(cache.memoize('k', 1000, producer), /sync/);
  await assert.rejects(cache.memoize('k', 1000, producer), /sync/);
  assert.equal(calls, 2, 'la promesse rejetée ne reste pas dans les requêtes en cours');
});

test('clear() pendant une requête ne fait pas oublier la suivante', async () => {
  let fail;
  const first = cache.memoize('k', 1000, () => new Promise((_, reject) => (fail = reject)));
  first.catch(() => {});
  await new Promise((resolve) => setImmediate(resolve)); // le premier producteur a démarré
  cache.clear();

  let calls = 0;
  const producer = () => new Promise((resolve) => setTimeout(() => resolve(++calls), 20));
  const second = cache.memoize('k', 1000, producer);
  fail(new Error('ancien'));
  await assert.rejects(first, /ancien/);

  // La fin de la première requête ne retire pas la deuxième : un troisième appel la partage.
  const third = cache.memoize('k', 1000, producer);
  assert.deepEqual([(await second).value, (await third).value], [1, 1]);
  assert.equal(calls, 1);
});
