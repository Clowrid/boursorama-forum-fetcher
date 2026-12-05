import { el } from './dom.js';
import { formatPct, formatPrice, trend } from './format.js';
import { renderSparkline } from './sparkline.js';

const PERIODS = [
  ['m1Pct', '1 mois'],
  ['m6Pct', '6 mois'],
  ['y1Pct', '1 an'],
  ['y5Pct', '5 ans'],
];
const ARROWS = { up: '▲', down: '▼', neutral: '■' };
const STOP_WORDS = new Set(['de', 'des', 'du', 'd', 'la', 'le', 'les', 'l', 'et', '&']);
const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' };

const plural = (count, word) => `${count} ${word}${count > 1 ? 's' : ''}`;

function initials(name) {
  const words = name.split(/[\s'’-]+/).filter((word) => word && !STOP_WORDS.has(word.toLowerCase()));
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  const word = words[0] || name;
  return word.length <= 3 && word === word.toUpperCase() ? word : word[0].toUpperCase();
}

const monogram = (societe) => el('span', { class: 'logo logo--monogram', 'aria-hidden': 'true', text: initials(societe.name) });

// Remplace l'emplacement provisoire du logo par l'image (ou par un monogramme si absente / en erreur).
export function setCardLogo(card, societe, logoUrl) {
  const slot = card.querySelector('.logo');
  if (!slot) return;
  if (!logoUrl) {
    slot.replaceWith(monogram(societe));
    return;
  }
  const img = el('img', {
    src: logoUrl,
    alt: '',
    width: 40,
    height: 40,
    loading: 'lazy',
    decoding: 'async',
    referrerpolicy: 'no-referrer',
  });
  const tile = el('span', { class: 'logo', 'aria-hidden': 'true' }, img);
  img.addEventListener('error', () => tile.replaceWith(monogram(societe)), { once: true });
  slot.replaceWith(tile);
}

function quoteSkeleton() {
  return [
    el('span', { class: 'sr-only', text: 'Chargement du cours…' }),
    el('div', { class: 'quote', 'aria-hidden': 'true' }, [
      el('div', { class: 'quote__main' }, [el('span', { class: 'skeleton skeleton--price' }), el('span', { class: 'skeleton skeleton--badge' })]),
      el('span', { class: 'skeleton skeleton--spark' }),
    ]),
    el('span', { class: 'skeleton skeleton--periods', 'aria-hidden': 'true' }),
  ];
}

const forumSkeleton = () =>
  [0, 1, 2].map(() => el('li', { class: 'forum__skeleton', 'aria-hidden': 'true' }, el('span', { class: 'skeleton' })));

function renderForum(societe) {
  return el('section', { class: 'forum', 'aria-label': `Forum ${societe.name}` }, [
    el('div', { class: 'forum__head' }, [
      el('h4', { class: 'forum__title', text: 'Forum' }),
      el('a', { class: 'forum__more', href: societe.forumUrl, ...EXTERNAL }, [
        'Voir le forum',
        // Nom de la société pour les lecteurs d'écran, afin que les liens se distinguent.
        el('span', { class: 'sr-only', text: ` ${societe.name}` }),
        el('span', { 'aria-hidden': 'true', text: ' ↗' }),
      ]),
    ]),
    el('ul', { class: 'forum__list', 'data-state': 'idle' }, forumSkeleton()),
  ]);
}

export function createCard(societe) {
  const nameId = `societe-${societe.code}`;
  return el('article', { class: 'card', 'data-code': societe.code, 'aria-labelledby': nameId }, [
    el('header', { class: 'card__head' }, [
      el('span', { class: 'logo logo--pending skeleton', 'aria-hidden': 'true' }),
      el('div', { class: 'card__title' }, [
        el('h3', { class: 'card__name', id: nameId }, el('a', { href: societe.quoteUrl, ...EXTERNAL, text: societe.name })),
        el('span', { class: 'card__ticker', text: societe.ticker }),
      ]),
    ]),
    el('div', { class: 'card__quote', 'data-state': 'loading' }, quoteSkeleton()),
    renderForum(societe),
  ]);
}

function renderDayBadge(dayPct) {
  const direction = trend(dayPct);
  return el('span', { class: `badge badge--${direction}` }, [
    el('span', { class: 'badge__arrow', 'aria-hidden': 'true', text: ARROWS[direction] }),
    el('span', { class: 'sr-only', text: 'Séance : ' }),
    formatPct(dayPct),
  ]);
}

function renderPeriods(quote) {
  return el(
    'dl',
    { class: 'periods' },
    PERIODS.map(([key, label]) =>
      el('div', { class: `period period--${trend(quote[key])}` }, [el('dt', { text: label }), el('dd', { text: formatPct(quote[key]) })])
    )
  );
}

export function updateCardQuote(card, quote) {
  const slot = card.querySelector('.card__quote');
  if (!quote?.ok || !Number.isFinite(quote.price)) {
    slot.dataset.state = 'error';
    slot.replaceChildren(el('p', { class: 'quote__unavailable', text: 'Cours indisponible pour le moment.' }));
    return;
  }
  slot.dataset.state = 'ready';
  const spark =
    renderSparkline(quote.spark, { currency: quote.currency, changePct: quote.y1Pct }) ||
    el('span', { class: 'spark spark--empty', 'aria-hidden': 'true' });
  slot.replaceChildren(
    el('div', { class: 'quote' }, [
      el('div', { class: 'quote__main' }, [
        el('span', { class: 'quote__price', text: formatPrice(quote.price, quote.currency) }),
        renderDayBadge(quote.dayPct),
      ]),
      spark,
    ]),
    renderPeriods(quote)
  );
}

export function renderForumTopics(list, topics) {
  list.dataset.state = 'loaded';
  if (!Array.isArray(topics) || topics.length === 0) {
    list.replaceChildren(el('li', { class: 'forum__note', text: 'Aucun sujet récent.' }));
    return;
  }
  list.replaceChildren(
    ...topics.map((topic) =>
      el(
        'li',
        { class: 'forum__item' },
        el('a', { href: topic.linkUrl, title: topic.title, ...EXTERNAL }, [
          el('span', { class: 'forum__topic', text: topic.title }),
          topic.date ? el('span', { class: 'forum__date', text: topic.date }) : null,
        ])
      )
    )
  );
}

export function renderForumError(list) {
  list.dataset.state = 'error';
  list.replaceChildren(el('li', { class: 'forum__note', text: 'Forum indisponible pour le moment.' }));
}

export function createSection({ key, title, societes }) {
  const headingId = `section-${key}`;
  const summary = el('p', { class: 'section__summary', hidden: true });
  const grid = el('div', { class: 'cards' });
  const section = el('section', { class: `section section--${key}`, 'aria-labelledby': headingId }, [
    el('div', { class: 'section__head' }, [
      el('h2', { class: 'section__title', id: headingId }, [
        title,
        el('span', { class: 'section__count', text: plural(societes.length, 'valeur') }),
      ]),
      summary,
    ]),
    grid,
  ]);
  return { section, grid, summary };
}

const chip = (direction, count) =>
  el('span', { class: `chip chip--${direction}`, 'aria-hidden': 'true' }, [
    el('span', { class: 'chip__arrow', text: ARROWS[direction] }),
    String(count),
  ]);

export function renderSectionSummary(node, quotes) {
  const counts = { up: 0, down: 0, neutral: 0 };
  // Sans variation du jour (« — » sur la carte), la valeur n'est comptée nulle part.
  for (const quote of quotes) if (quote?.ok && Number.isFinite(quote.dayPct)) counts[trend(quote.dayPct)] += 1;
  if (counts.up + counts.down + counts.neutral === 0) {
    node.hidden = true;
    return;
  }
  node.hidden = false;
  // replaceChildren() convertirait un `null` en texte « null » : on filtre.
  const children = [
    el('span', { class: 'section__summary-label', 'aria-hidden': 'true', text: 'Séance' }),
    chip('up', counts.up),
    chip('down', counts.down),
    counts.neutral ? chip('neutral', counts.neutral) : null,
    el('span', {
      class: 'sr-only',
      text: `Séance : ${counts.up} en hausse, ${counts.down} en baisse, ${plural(counts.neutral, 'stable')}.`,
    }),
  ];
  node.replaceChildren(...children.filter(Boolean));
}

export function renderSkeleton(root) {
  const cards = Array.from({ length: 6 }, () =>
    el('div', { class: 'card card--skeleton', 'aria-hidden': 'true' }, [
      el('div', { class: 'card__head' }, [el('span', { class: 'skeleton skeleton--logo' }), el('span', { class: 'skeleton skeleton--title' })]),
      el('div', { class: 'card__quote' }, quoteSkeleton().slice(1)),
      el('span', { class: 'skeleton skeleton--forum' }),
    ])
  );
  root.replaceChildren(
    el('div', { class: 'section section--skeleton' }, [
      el('div', { class: 'section__head' }, el('span', { class: 'skeleton skeleton--heading', 'aria-hidden': 'true' })),
      el('div', { class: 'cards' }, cards),
    ])
  );
}
