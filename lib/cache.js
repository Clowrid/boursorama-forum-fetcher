// Cache mémoire TTL minimaliste.
// - Les valeurs `null`/`undefined` sont des valeurs comme les autres (pas de « miss » permanent).
// - Les appels concurrents sur une même clé partagent la même promesse (pas de requêtes en double).
// - Les erreurs peuvent être mises en cache brièvement (`errorTtlMs`) pour ne pas marteler une source en panne.
// - `ttlMs` peut être une fonction de la valeur produite (ex. durée plus courte pour un résultat partiel).

const store = new Map();
const inflight = new Map();

function getEntry(key) {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return null;
  }
  return entry;
}

function get(key) {
  const entry = getEntry(key);
  return entry && !entry.failed ? entry.value : undefined;
}

function set(key, value, ttlMs) {
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function memoize(key, ttlMs, producer, { errorTtlMs = 0 } = {}) {
  const entry = getEntry(key);
  if (entry) {
    if (entry.failed) throw entry.error;
    return { value: entry.value, hit: true };
  }

  let pending = inflight.get(key);
  if (!pending) {
    // Producteur appelé de façon asynchrone : même une exception synchrone passe par le nettoyage
    // ci-dessous, après l'enregistrement de la promesse dans `inflight`.
    pending = Promise.resolve()
      .then(producer)
      .then(
        (value) => {
          set(key, value, typeof ttlMs === 'function' ? ttlMs(value) : ttlMs);
          return value;
        },
        (error) => {
          if (errorTtlMs > 0) store.set(key, { failed: true, error, expiresAt: Date.now() + errorTtlMs });
          throw error;
        }
      )
      .finally(() => {
        // Ne retire que sa propre promesse (un clear() a pu en lancer une autre entre-temps).
        if (inflight.get(key) === pending) inflight.delete(key);
      });
    inflight.set(key, pending);
  }

  return { value: await pending, hit: false };
}

function clear() {
  store.clear();
  inflight.clear();
}

module.exports = { get, set, memoize, clear };
