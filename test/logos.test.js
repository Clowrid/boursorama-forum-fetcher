const test = require('node:test');
const assert = require('node:assert/strict');
const { _internal: logos } = require('../lib/logos');

test('chooseLogo retient le premier fichier qui ressemble à un logo', () => {
  const photo = { name: 'Gecina_-_le_building.jpg', url: 'https://x/photo.jpg' };
  const p154 = { name: 'Gecina Logo 2018.svg', url: 'https://x/logo.png' };
  assert.equal(logos.chooseLogo([photo, p154]), 'https://x/logo.png');
  assert.equal(logos.chooseLogo([{ name: 'Scor.svg', url: 'https://x/scor.png' }]), 'https://x/scor.png');
  assert.equal(logos.chooseLogo([{ name: 'Carrefour Scheibenhard Gas 4.jpg', url: 'https://x/a.jpg' }]), null);
  assert.equal(logos.chooseLogo([{ name: 'Logo.svg', url: undefined }, null]), null);
});

test('resolveTitle suit la normalisation puis la redirection', () => {
  const query = {
    normalized: [{ from: 'Orange_(entreprise)', to: 'Orange (entreprise)' }],
    redirects: [{ from: 'Orange (entreprise)', to: 'Orange (groupe)' }],
  };
  assert.equal(logos.resolveTitle(query, 'Orange_(entreprise)'), 'Orange (groupe)');
  assert.equal(logos.resolveTitle({}, 'Icade'), 'Icade');
});

test('safeDecode décode les titres encodés sans planter sur un % isolé', () => {
  assert.equal(logos.safeDecode('Kaufman_%26_Broad'), 'Kaufman_&_Broad');
  assert.equal(logos.safeDecode('100%_Foo'), '100%_Foo');
});

test('resolveLogos signale un résultat partiel quand Wikidata ne répond pas', async (t) => {
  const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { host } = new URL(url);
    if (host === 'fr.wikipedia.org') {
      return json({
        query: {
          pages: [
            {
              title: 'Gecina',
              pageimage: 'Gecina_logo.svg',
              thumbnail: { source: 'https://upload.wikimedia.org/gecina.png' },
              pageprops: { wikibase_item: 'Q1' },
            },
            { title: 'Covivio', pageimage: 'Covivio_siege.jpg', thumbnail: { source: 'https://x/photo.jpg' } },
          ],
        },
      });
    }
    return new Response('indisponible', { status: 503 });
  });

  const { logos: map, degraded } = await logos.resolveLogos(['Covivio', 'Gecina']);
  assert.equal(degraded, true);
  assert.equal(map.get('Gecina'), 'https://upload.wikimedia.org/gecina.png');
  assert.equal(map.get('Covivio'), null, "la photo n'est pas un logo");
  assert.equal(logos.logoTtl({ degraded: true }) < logos.logoTtl({ degraded: false }), true);
});
