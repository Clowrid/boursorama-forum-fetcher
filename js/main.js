import * as api from './api.js';
import { formatClock, formatSessionDate } from './format.js';
import {
  createCard,
  createSection,
  renderForumError,
  renderForumTopics,
  renderSectionSummary,
  renderSkeleton,
  setCardLogo,
  updateCardQuote,
} from './render.js';
import { initThemeToggle } from './theme.js';

const REFRESH_MS = 5 * 60 * 1000;

const mainNode = document.getElementById('contenu');
const sectionsRoot = document.getElementById('sections');
const errorBox = document.getElementById('app-error');
const statusNode = document.getElementById('market-status');

const cards = new Map(); // code → { card, societe }
const sections = []; // { summary, codes }
const lastGood = new Map(); // code → dernier cours valide reçu
const shown = new Map(); // code → signature du cours affiché
let lastQuotesAt = 0;
let refreshing = false;

const QUOTES_ERROR = 'Cours momentanément indisponibles. Nouvel essai automatique dans quelques minutes.';
const usable = (quote) => Boolean(quote?.ok && Number.isFinite(quote.price));

function showError(message, { retry = false } = {}) {
  const children = [document.createTextNode(message)];
  if (retry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'app-error__retry';
    button.textContent = 'Réessayer';
    button.addEventListener('click', () => window.location.reload());
    children.push(button);
  }
  errorBox.replaceChildren(...children);
  errorBox.hidden = false;
}

function hideError() {
  errorBox.hidden = true;
  errorBox.replaceChildren();
}

function renderSections(societes) {
  const groups = [
    { key: 'portefeuille', title: 'Portefeuille', societes: societes.filter((s) => s.portfolio) },
    { key: 'suivi', title: 'Liste de suivi', societes: societes.filter((s) => !s.portfolio) },
  ].filter((group) => group.societes.length);

  const nodes = groups.map((group) => {
    const { section, grid, summary } = createSection(group);
    for (const societe of group.societes) {
      const card = createCard(societe);
      cards.set(societe.code, { card, societe });
      grid.append(card);
    }
    sections.push({ summary, codes: group.societes.map((s) => s.code) });
    return section;
  });
  sectionsRoot.replaceChildren(...nodes);
}

async function applyLogos(request) {
  let logos = {};
  try {
    logos = (await request) || {};
  } catch {
    // Logos indisponibles : les monogrammes prennent le relais.
  }
  for (const [code, { card, societe }] of cards) setCardLogo(card, societe, logos[code] || null);
}

async function loadForum(code, card) {
  const list = card.querySelector('.forum__list');
  try {
    renderForumTopics(list, await api.getForum(code));
  } catch {
    renderForumError(list);
  }
}

// Le forum d'une carte n'est chargé que lorsqu'elle approche de l'écran.
function observeForums() {
  const entries = [...cards.entries()];
  if (!('IntersectionObserver' in window)) {
    for (const [code, { card }] of entries) loadForum(code, card);
    return;
  }
  const observer = new IntersectionObserver(
    (records) => {
      for (const record of records) {
        if (!record.isIntersecting) continue;
        observer.unobserve(record.target);
        loadForum(record.target.dataset.code, record.target);
      }
    },
    { rootMargin: '300px 0px' }
  );
  for (const [, { card }] of entries) observer.observe(card);
}

function updateStatus(quotes) {
  const latest = quotes
    .filter((q) => q.ok && typeof q.asOf === 'string')
    .map((q) => q.asOf.slice(0, 10))
    .sort()
    .pop();
  const session = formatSessionDate(latest);
  statusNode.textContent = session
    ? `Séance du ${session} · actualisé à ${formatClock(new Date())}`
    : `Actualisé à ${formatClock(new Date())}`;
}

// Ne reconstruit une carte que si son cours a changé (préserve survol et focus clavier).
function showQuote(code, card, quote) {
  const signature = quote ? JSON.stringify(quote) : 'indisponible';
  if (shown.get(code) === signature) return;
  shown.set(code, signature);
  updateCardQuote(card, quote);
}

async function applyQuotes(request) {
  let quotes = [];
  try {
    quotes = await request;
  } catch {
    // Requête en échec : traitée comme une réponse sans aucun cours exploitable.
  }
  const fresh = Array.isArray(quotes) ? quotes.filter(usable) : [];
  for (const quote of fresh) lastGood.set(quote.code, quote);

  // Le serveur répond 200 même si certaines valeurs échouent : un échec ponctuel ne remplace pas
  // le dernier cours affiché ; seules les valeurs jamais chargées passent en « indisponible ».
  for (const [code, { card }] of cards) showQuote(code, card, lastGood.get(code) || null);
  for (const { summary, codes } of sections) renderSectionSummary(summary, codes.map((code) => lastGood.get(code)));

  if (fresh.length) {
    updateStatus([...lastGood.values()]);
    lastQuotesAt = Date.now();
    hideError();
  } else {
    showError(QUOTES_ERROR);
  }
}

async function refreshQuotes() {
  if (refreshing || document.visibilityState !== 'visible') return;
  refreshing = true;
  try {
    await applyQuotes(api.getQuotes());
  } finally {
    refreshing = false;
  }
}

function scheduleRefresh() {
  setInterval(refreshQuotes, REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (Date.now() - lastQuotesAt >= REFRESH_MS) refreshQuotes();
  });
}

async function start() {
  initThemeToggle(document.getElementById('theme-toggle'));
  renderSkeleton(sectionsRoot);

  // Les requêtes partent en parallèle ; les cartes s'affichent dès que la liste arrive,
  // puis les logos et les cours les complètent au fur et à mesure.
  const quotesRequest = api.getQuotes();
  const logosRequest = api.getLogos();
  quotesRequest.catch(() => {});
  logosRequest.catch(() => {});

  let societes;
  try {
    societes = await api.getSocietes();
  } catch (err) {
    sectionsRoot.replaceChildren();
    showError(`Impossible de charger la liste des sociétés (${err.message}).`, { retry: true });
    mainNode.setAttribute('aria-busy', 'false');
    return;
  }

  renderSections(societes);
  observeForums();
  applyLogos(logosRequest);
  await applyQuotes(quotesRequest);
  mainNode.setAttribute('aria-busy', 'false');
  scheduleRefresh();
}

start();
