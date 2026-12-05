const cheerio = require('cheerio');
const cache = require('./cache');
const { createLimiter, fetchWithTimeout } = require('./http');

const FORUM_TTL_MS = 10 * 60 * 1000;
const QUOTE_TTL_MS = 5 * 60 * 1000;
const ERROR_TTL_MS = 60 * 1000;
const MAX_TOPICS = 7;
// Au-delà de 1825 jours, GetTicksEOD change de format (dates à 0) : ne pas augmenter.
const HISTORY_DAYS = 1825;
const SPARK_MAX_POINTS = 64;
// Écart maximal toléré entre la date cible d'une variation et la séance de référence.
const MAX_REFERENCE_GAP_DAYS = 10;
const MAX_CONCURRENT_REQUESTS = 16;
// Pages de forum lourdes (≈ 1 Mo) : peu à la fois, pour ne pas saturer une petite instance.
const MAX_CONCURRENT_FORUMS = 4;
const DAY_MS = 86_400_000;
const BASE_URL = 'https://www.boursorama.com';
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const limit = createLimiter(MAX_CONCURRENT_REQUESTS);
const forumLimit = createLimiter(MAX_CONCURRENT_FORUMS);

const quoteUrl = (boursoramaCode) => `${BASE_URL}/cours/${encodeURIComponent(boursoramaCode)}/`;
const forumUrl = (boursoramaCode) => `${BASE_URL}/bourse/forum/${encodeURIComponent(boursoramaCode)}/`;

function htmlHeaders() {
  return {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml',
    'Accept-Language': 'fr-FR,fr;q=0.9',
  };
}

function ajaxHeaders(boursoramaCode) {
  return {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, text/javascript, */*; q=0.01',
    'Accept-Language': 'fr-FR,fr;q=0.9',
    Referer: quoteUrl(boursoramaCode),
    'X-Requested-With': 'XMLHttpRequest',
  };
}

// La lecture du corps fait partie de la tâche limitée : un créneau = une requête complète.
function limitedRequest(url, headers, label, read) {
  return limit(async () => {
    const response = await fetchWithTimeout(url, { headers });
    if (!response.ok) {
      // Libère la connexion sans attendre le ramasse-miettes.
      await response.body?.cancel().catch(() => {});
      throw new Error(`${label} : HTTP ${response.status}`);
    }
    return read(response);
  });
}

// ---------------------------------------------------------------------------
// Dates (jours depuis l'epoch, calendrier de Paris)
// ---------------------------------------------------------------------------

const parisDateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

function parisTodayDays(now = new Date()) {
  const parts = Object.fromEntries(parisDateFormat.formatToParts(now).map((p) => [p.type, p.value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY_MS;
}

// Recule de `months` mois calendaires ; le jour est borné à la fin du mois (31 mars - 1 mois = 28/29 février).
function shiftMonths(days, months) {
  const date = new Date(days * DAY_MS);
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(date.getUTCDate(), lastDay)) / DAY_MS;
}

const isoDay = (days) => new Date(days * DAY_MS).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Forum
// ---------------------------------------------------------------------------

function absoluteHttpUrl(href) {
  try {
    const url = new URL(href, BASE_URL);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

const cleanText = (text) => text.replace(/\s+/g, ' ').trim();

// Ne garde que le tableau des sujets (≈ 190 Ko sur 1,1 Mo). Analyser la page entière coûtait
// ≈ 2 s de CPU par forum sur l'instance Render : le serveur se bloquait et les requêtes en
// attente expiraient (HTTP 502 en rafale).
function topicsFragment(html) {
  const first = html.indexOf('c-table__date');
  if (first === -1) return ''; // aucun sujet possible
  const start = html.lastIndexOf('<table', first);
  const end = html.indexOf('</table>', html.lastIndexOf('c-table__date'));
  return start === -1 || end === -1 ? html : html.slice(start, end + '</table>'.length);
}

function parseTopics(html) {
  const $ = cheerio.load(topicsFragment(html));
  const topics = [];

  $('div.c-table__date').each((_, node) => {
    if (topics.length >= MAX_TOPICS) return false;
    const $node = $(node);
    // Le lien du sujet vient en premier ; les liens « 1 », « 2 »… vers les pages d'un long sujet
    // portent un autre titre (« aller à la page »). Un sujet peut s'intituler « 2026 ».
    const $link = $node.find('a[href][title="Voir le sujet"]').first();
    const title = cleanText($link.text());
    const linkUrl = absoluteHttpUrl($link.attr('href'));
    if (!title || !linkUrl) return undefined;

    // Date du dernier message, cherchée dans la même ligne du tableau.
    const date = cleanText($node.closest('tr').find('span.c-table__last-message').first().text());
    topics.push({ title, linkUrl, date: date || null });
    return undefined;
  });

  return topics;
}

async function getForum(boursoramaCode) {
  const { value } = await cache.memoize(
    `boursorama:forum:${boursoramaCode}`,
    FORUM_TTL_MS,
    () =>
      forumLimit(async () => {
        const html = await limitedRequest(forumUrl(boursoramaCode), htmlHeaders(), `Forum ${boursoramaCode}`, (r) => r.text());
        return parseTopics(html);
      }),
    { errorTtlMs: ERROR_TTL_MS }
  );
  return value;
}

// ---------------------------------------------------------------------------
// Cours : série quotidienne (GetTicksEOD) + séance en cours (UpdateCharts)
// ---------------------------------------------------------------------------

const OHLC = ['o', 'h', 'l', 'c'];
// Seule la clôture sert aux calculs : elle doit être strictement positive.
const isValidBar = (bar) =>
  Number.isFinite(bar?.d) && bar.d > 10_000 && OHLC.every((k) => Number.isFinite(bar[k])) && bar.c > 0;

async function fetchBars(boursoramaCode) {
  const url =
    `${BASE_URL}/bourse/action/graph/ws/GetTicksEOD?symbol=${encodeURIComponent(boursoramaCode)}` +
    `&length=${HISTORY_DAYS}&period=0&guid=`;
  const body = await limitedRequest(url, ajaxHeaders(boursoramaCode), `Historique ${boursoramaCode}`, (r) => r.json());
  const bars = (body?.d?.QuoteTab || []).filter(isValidBar).sort((a, b) => a.d - b.d);
  if (!bars.length) throw new Error(`Historique ${boursoramaCode} : série vide`);
  return bars;
}

// `qt[].d` est encodé AAMMJJ suivi des minutes depuis minuit sur 4 chiffres
// (ex. 2612041054 → 4 décembre 2026, 17 h 34). Seule la date est utilisée.
function tickDay(value) {
  if (!Number.isInteger(value)) return null;
  const text = String(value);
  if (text.length !== 10) return null;
  const year = 2000 + Number(text.slice(0, 2));
  const month = Number(text.slice(2, 4));
  const day = Number(text.slice(4, 6));
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return ms / DAY_MS;
}

function parseLiveBar(body) {
  const items = Array.isArray(body?.d) ? body.d : [];
  const item = items[items.length - 1];
  if (!item || !OHLC.every((k) => Number.isFinite(item[k])) || !(item.c > 0)) return null;
  const ticks = Array.isArray(item.qt) ? item.qt : [];
  const d = tickDay(ticks[ticks.length - 1]?.d);
  if (d === null) return null;
  return { d, o: item.o, h: item.h, l: item.l, c: item.c };
}

async function fetchLiveBar(boursoramaCode) {
  const url = `${BASE_URL}/bourse/action/graph/ws/UpdateCharts?symbol=${encodeURIComponent(boursoramaCode)}&period=-1`;
  const body = await limitedRequest(url, ajaxHeaders(boursoramaCode), `Séance ${boursoramaCode}`, (r) => r.json());
  return parseLiveBar(body);
}

// Ajoute (ou rafraîchit) la séance du jour si l'historique ne la contient pas encore.
function mergeLiveBar(bars, live, todayDays) {
  if (!live || !bars.length) return bars;
  const last = bars[bars.length - 1];
  if (live.d < last.d || live.d > todayDays) return bars;
  // Garde-fou contre une donnée aberrante.
  if (last.c > 0 && Math.abs(live.c - last.c) / last.c > 0.5) return bars;
  const merged = bars.slice();
  if (live.d === last.d) merged[merged.length - 1] = { ...last, ...live };
  else merged.push(live);
  return merged;
}

function pctChange(from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0) return null;
  return ((to - from) / from) * 100;
}

// Convention Boursorama : la référence est la première séance à partir de la date cible (incluse).
function referenceIndex(bars, targetDays) {
  const index = bars.findIndex((bar) => bar.d >= targetDays);
  if (index === -1 || bars[index].d - targetDays > MAX_REFERENCE_GAP_DAYS) return -1;
  return index;
}

function referenceClose(bars, targetDays) {
  const index = referenceIndex(bars, targetDays);
  return index === -1 ? null : bars[index].c;
}

const roundPrice = (value) => Number(value.toPrecision(6));

function buildSpark(bars, fromDays) {
  const start = referenceIndex(bars, fromDays);
  if (start === -1) return null;
  const slice = bars.slice(start);
  if (slice.length < 2) return null;
  const step = Math.max(1, Math.ceil(slice.length / SPARK_MAX_POINTS));
  const points = [];
  for (let i = 0; i < slice.length; i += step) points.push(slice[i]);
  if (points[points.length - 1] !== slice[slice.length - 1]) points.push(slice[slice.length - 1]);
  return { t: points.map((bar) => bar.d), c: points.map((bar) => roundPrice(bar.c)) };
}

function computeQuote(bars, todayDays = parisTodayDays()) {
  const last = bars[bars.length - 1];
  const previous = bars.length > 1 ? bars[bars.length - 2] : null;
  const price = last.c;
  const yearAgo = shiftMonths(todayDays, 12);

  return {
    price,
    currency: 'EUR',
    dayPct: pctChange(previous?.c, price),
    m1Pct: pctChange(referenceClose(bars, shiftMonths(todayDays, 1)), price),
    m6Pct: pctChange(referenceClose(bars, shiftMonths(todayDays, 6)), price),
    y1Pct: pctChange(referenceClose(bars, yearAgo), price),
    y5Pct: pctChange(referenceClose(bars, shiftMonths(todayDays, 60)), price),
    asOf: isoDay(last.d),
    spark: buildSpark(bars, yearAgo),
    source: 'eod',
  };
}

// ---------------------------------------------------------------------------
// Repli : page HTML de cotation (plus lourde, sans historique pour la sparkline)
// ---------------------------------------------------------------------------

function parseFrenchNumber(text) {
  if (!text) return null;
  const normalized = String(text)
    .replace(/[\s  ]/g, '')
    .replace(/[−–]/g, '-')
    .replace('%', '')
    .replace(',', '.');
  if (!normalized) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

// Nombre strictement positif, sinon null (Number(null) et Number('') valent 0).
function positiveNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function safeJsonParse(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const HISTORICAL_ROWS = new Map([
  ['1 mois', 'm1Pct'],
  ['6 mois', 'm6Pct'],
  ['1 an', 'y1Pct'],
  ['5 ans', 'y5Pct'],
]);

function parseHistoricalPcts($) {
  const pcts = {};
  $('tr').each((_, row) => {
    const cells = $(row)
      .find('th,td')
      .toArray()
      .map((cell) => cleanText($(cell).text()));
    const key = HISTORICAL_ROWS.get(cells[0]);
    if (!key || key in pcts) return;
    pcts[key] = parseFrenchNumber(cells[1]);
  });
  return pcts;
}

function parseQuotePage(html, boursoramaCode) {
  const $ = cheerio.load(html);
  let faceplate = $(`[data-faceplate-symbol="${boursoramaCode}"][data-ist-init]`).first();
  if (!faceplate.length) faceplate = $('[data-faceplate][data-ist-init]').first();
  const initial = safeJsonParse(faceplate.attr('data-ist-init'));
  if (initial?.symbol && initial.symbol !== boursoramaCode) {
    throw new Error(`Page de cotation ${boursoramaCode} : symbole inattendu ${initial.symbol}`);
  }
  const price = positiveNumber(initial?.last);
  if (price === null) throw new Error(`Page de cotation ${boursoramaCode} : cours absent`);

  const tradeDay = typeof initial?.tradeDate === 'string' ? initial.tradeDate.slice(0, 10) : '';
  return {
    price,
    currency: 'EUR',
    dayPct: pctChange(positiveNumber(initial?.previousClose), price),
    m1Pct: null,
    m6Pct: null,
    y1Pct: null,
    y5Pct: null,
    ...parseHistoricalPcts($),
    asOf: /^\d{4}-\d{2}-\d{2}$/.test(tradeDay) ? tradeDay : isoDay(parisTodayDays()),
    spark: null,
    source: 'page',
  };
}

async function getQuoteFromPage(boursoramaCode) {
  const html = await limitedRequest(quoteUrl(boursoramaCode), htmlHeaders(), `Cotation ${boursoramaCode}`, (r) => r.text());
  return parseQuotePage(html, boursoramaCode);
}

async function loadQuote(boursoramaCode) {
  const [bars, live] = await Promise.allSettled([fetchBars(boursoramaCode), fetchLiveBar(boursoramaCode)]);
  if (bars.status === 'rejected') return getQuoteFromPage(boursoramaCode);
  const todayDays = parisTodayDays();
  const liveBar = live.status === 'fulfilled' ? live.value : null;
  return computeQuote(mergeLiveBar(bars.value, liveBar, todayDays), todayDays);
}

async function getQuote(boursoramaCode) {
  const { value } = await cache.memoize(`boursorama:quote:${boursoramaCode}`, QUOTE_TTL_MS, () => loadQuote(boursoramaCode), {
    errorTtlMs: ERROR_TTL_MS,
  });
  return value;
}

module.exports = {
  getForum,
  getQuote,
  quoteUrl,
  forumUrl,
  // Exportés pour les tests.
  _internal: {
    isValidBar,
    topicsFragment,
    parseTopics,
    parseQuotePage,
    parseLiveBar,
    mergeLiveBar,
    computeQuote,
    buildSpark,
    shiftMonths,
    parisTodayDays,
    tickDay,
    parseFrenchNumber,
  },
};
