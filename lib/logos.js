// Résolution des logos via Wikipédia / Wikidata / Wikimedia Commons.
//
// Toutes les sociétés sont résolues en quelques requêtes groupées (au lieu d'une requête par
// société, qui déclenchait des HTTP 429 côté Wikipédia), puis le résultat est mis en cache 24 h
// (10 min seulement si Wikidata, Commons ou Wikipédia EN n'ont pas répondu).
// Ordre de préférence pour chaque société, en ne retenant que des fichiers qui ressemblent à un
// logo (nom contenant « logo » ou fichier SVG) :
//   1. image principale de la page Wikipédia FR (souvent une photo du siège) ;
//   2. propriété Wikidata P154 (« logo ») — filtrée elle aussi : en décembre 2026, celle de Nexity
//      (Q3339185) désigne la photo d'une station-service (Carrefour_Scheibenhard_Gas_4.jpg) ;
//   3. image principale de la page Wikipédia EN.

const cache = require('./cache');
const { fetchWithTimeout } = require('./http');

const LOGO_TTL_MS = 24 * 60 * 60 * 1000;
const LOGO_ERROR_TTL_MS = 10 * 60 * 1000;
const THUMB_WIDTH = 120;
const BATCH_SIZE = 50;
const USER_AGENT = 'boursorama-forum-fetcher/2.1 (+https://github.com/Clowrid/boursorama-forum-fetcher)';

const chunk = (items, size) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

function safeDecode(title) {
  try {
    return decodeURIComponent(title);
  } catch {
    return title;
  }
}

async function apiGet(endpoint, params) {
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries({ format: 'json', formatversion: '2', ...params })) {
    url.searchParams.set(key, value);
  }
  const response = await fetchWithTimeout(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`${url.host} : HTTP ${response.status}`);
  }
  return response.json();
}

// Suit la normalisation (« _ » → espace…) puis les redirections renvoyées par l'API.
function resolveTitle(query, title) {
  let current = title;
  for (const list of [query.normalized, query.redirects]) {
    const hit = (list || []).find((entry) => entry.from === current);
    if (hit) current = hit.to;
  }
  return current;
}

async function fetchWikiPages(host, titles, withWikidataId) {
  const pages = new Map();
  for (const batch of chunk(titles, BATCH_SIZE)) {
    const body = await apiGet(`https://${host}/w/api.php`, {
      action: 'query',
      redirects: '1',
      prop: withWikidataId ? 'pageimages|pageprops' : 'pageimages',
      piprop: 'thumbnail|name',
      pithumbsize: String(THUMB_WIDTH),
      pilicense: 'any',
      pilimit: String(BATCH_SIZE),
      ...(withWikidataId ? { ppprop: 'wikibase_item' } : {}),
      titles: batch.join('|'),
    });
    const query = body.query || {};
    const byTitle = new Map((query.pages || []).map((page) => [page.title, page]));
    for (const title of batch) {
      const page = byTitle.get(resolveTitle(query, title));
      if (page && !page.missing && !page.invalid) pages.set(title, page);
    }
  }
  return pages;
}

async function fetchWikidata(ids) {
  const entities = new Map();
  for (const batch of chunk(ids, BATCH_SIZE)) {
    const body = await apiGet('https://www.wikidata.org/w/api.php', {
      action: 'wbgetentities',
      props: 'claims|sitelinks',
      sitefilter: 'enwiki',
      ids: batch.join('|'),
    });
    for (const [id, entity] of Object.entries(body.entities || {})) {
      const claims = entity.claims?.P154 || [];
      const claim = claims.find((c) => c.rank === 'preferred') || claims.find((c) => c.rank === 'normal');
      entities.set(id, {
        logoFile: claim?.mainsnak?.datavalue?.value || null,
        enwikiTitle: entity.sitelinks?.enwiki?.title || null,
      });
    }
  }
  return entities;
}

async function fetchCommonsThumbs(files) {
  const thumbs = new Map();
  for (const batch of chunk(files, BATCH_SIZE)) {
    const body = await apiGet('https://commons.wikimedia.org/w/api.php', {
      action: 'query',
      redirects: '1', // fichier renommé : on suit la redirection
      prop: 'imageinfo',
      iiprop: 'url',
      iiurlwidth: String(THUMB_WIDTH),
      titles: batch.map((file) => `File:${file}`).join('|'),
    });
    const query = body.query || {};
    const byTitle = new Map((query.pages || []).map((page) => [page.title, page]));
    for (const file of batch) {
      const info = byTitle.get(resolveTitle(query, `File:${file}`))?.imageinfo?.[0];
      const url = info?.thumburl || info?.url;
      if (url) thumbs.set(file, url);
    }
  }
  return thumbs;
}

const looksLikeLogo = (name) => typeof name === 'string' && (/logo/i.test(name) || /\.svg$/i.test(name));

function chooseLogo(candidates) {
  const match = candidates.find((candidate) => candidate?.url && looksLikeLogo(candidate.name));
  return match ? match.url : null;
}

const pageCandidate = (page) => (page ? { name: page.pageimage, url: page.thumbnail?.source } : null);

// Renvoie { logos: Map titre → URL|null, degraded } ; `degraded` signale qu'une source
// secondaire n'a pas répondu (le résultat, incomplet, ne doit être gardé que peu de temps).
async function resolveLogos(titles) {
  let degraded = false;
  const optional = async (label, task, fallback) => {
    try {
      return await task();
    } catch (err) {
      degraded = true;
      console.warn(`[logos] ${label} indisponible : ${err.message}`);
      return fallback;
    }
  };

  const frPages = await fetchWikiPages('fr.wikipedia.org', titles, true);

  const wikidataIds = [...new Set([...frPages.values()].map((page) => page.pageprops?.wikibase_item).filter(Boolean))];
  const wikidata = await optional('Wikidata', () => fetchWikidata(wikidataIds), new Map());

  const logoFiles = [...new Set([...wikidata.values()].map((entity) => entity.logoFile).filter(Boolean))];
  const commonsThumbs = await optional('Commons', () => fetchCommonsThumbs(logoFiles), new Map());

  const partial = new Map();
  const enTitles = new Map();
  for (const title of titles) {
    const page = frPages.get(title);
    const entity = wikidata.get(page?.pageprops?.wikibase_item);
    const p154 = entity?.logoFile ? { name: entity.logoFile, url: commonsThumbs.get(entity.logoFile) } : null;
    const logo = chooseLogo([pageCandidate(page), p154]);
    partial.set(title, logo);
    if (!logo && entity?.enwikiTitle) enTitles.set(title, entity.enwikiTitle);
  }

  const enPages = enTitles.size
    ? await optional('Wikipédia EN', () => fetchWikiPages('en.wikipedia.org', [...new Set(enTitles.values())], false), new Map())
    : new Map();

  const logos = new Map();
  for (const title of titles) {
    logos.set(title, partial.get(title) || chooseLogo([pageCandidate(enPages.get(enTitles.get(title)))]));
  }
  return { logos, degraded };
}

const logoTtl = (result) => (result.degraded ? LOGO_ERROR_TTL_MS : LOGO_TTL_MS);

// Renvoie une Map code société → URL du logo (ou null).
async function getLogos(societes) {
  const titleByCode = new Map(
    societes.filter((s) => s.wikipediaTitle && !s.logoUrl).map((s) => [s.code, safeDecode(s.wikipediaTitle)])
  );
  const titles = [...new Set(titleByCode.values())].sort();

  let byTitle = new Map();
  if (titles.length) {
    try {
      const { value } = await cache.memoize(`logos:${titles.join('|')}`, logoTtl, () => resolveLogos(titles), {
        errorTtlMs: LOGO_ERROR_TTL_MS,
      });
      byTitle = value.logos;
    } catch (err) {
      console.warn(`[logos] résolution impossible : ${err.message}`);
    }
  }

  return new Map(societes.map((s) => [s.code, s.logoUrl || byTitle.get(titleByCode.get(s.code)) || null]));
}

module.exports = { getLogos, _internal: { chooseLogo, looksLikeLogo, resolveTitle, safeDecode, resolveLogos, logoTtl } };
