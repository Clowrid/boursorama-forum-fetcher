import { el, svgEl } from './dom.js';
import { formatDay, formatPct, formatPrice } from './format.js';

// Repère interne du SVG (étiré à la taille du conteneur ; les traits ne sont pas déformés
// grâce à vector-effect, et les points sont des éléments HTML positionnés en %).
const VIEW_W = 100;
const VIEW_H = 40;
const PAD_Y = 6; // garde le point final (rayon 4 px + anneau 2 px) dans le cadre

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

// Sparkline du cours sur un an : ligne discrète, point final accentué, ligne de base au cours
// d'il y a un an. Survol / focus clavier : réticule + infobulle (date et cours).
// Exposée comme un curseur ARIA (role="slider") : les flèches parcourent les points et le
// lecteur d'écran annonce le cours et la date (aria-valuetext).
export function renderSparkline(spark, { currency = 'EUR', changePct = null } = {}) {
  const t = spark?.t;
  const c = spark?.c;
  if (!Array.isArray(t) || !Array.isArray(c) || c.length < 2 || t.length !== c.length) return null;
  if (!c.every(Number.isFinite) || !t.every(Number.isFinite)) return null;

  const min = Math.min(...c);
  const max = Math.max(...c);
  const range = max - min;
  const xs = c.map((_, i) => (i / (c.length - 1)) * VIEW_W);
  const ys = c.map((value) => (range ? PAD_Y + ((max - value) / range) * (VIEW_H - 2 * PAD_Y) : VIEW_H / 2));

  const line = xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${ys[i].toFixed(2)}`).join(' ');
  const area = `${line} L${VIEW_W} ${VIEW_H} L0 ${VIEW_H} Z`;
  const last = c.length - 1;

  const svg = svgEl('svg', { viewBox: `0 0 ${VIEW_W} ${VIEW_H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' }, [
    svgEl('line', { class: 'spark__base', x1: 0, x2: VIEW_W, y1: ys[0], y2: ys[0], 'vector-effect': 'non-scaling-stroke' }),
    svgEl('path', { class: 'spark__area', d: area }),
    svgEl('path', { class: 'spark__line', d: line, 'vector-effect': 'non-scaling-stroke' }),
  ]);

  const pos = (i) => ({ left: `${(xs[i] / VIEW_W) * 100}%`, top: `${(ys[i] / VIEW_H) * 100}%` });
  const endDot = el('span', { class: 'spark__dot' });
  Object.assign(endDot.style, pos(last));
  const cursor = el('span', { class: 'spark__cursor' });
  const marker = el('span', { class: 'spark__marker' });
  const tipValue = el('strong');
  const tipDate = el('span');
  const tip = el('span', { class: 'spark__tip' }, [tipValue, tipDate]);

  const label =
    `Cours sur un an : de ${formatPrice(c[0], currency)} le ${formatDay(t[0])} ` +
    `à ${formatPrice(c[last], currency)} le ${formatDay(t[last])}` +
    (Number.isFinite(changePct) ? ` (${formatPct(changePct)})` : '');
  const pointText = (i) => `${formatPrice(c[i], currency)} le ${formatDay(t[i])}`;
  const pageStep = Math.max(1, Math.round(last / 12)); // ≈ un mois

  const root = el(
    'div',
    {
      class: 'spark',
      role: 'slider',
      tabindex: '0',
      'aria-label': label,
      'aria-valuemin': '0',
      'aria-valuemax': String(last),
      'aria-valuenow': String(last),
      'aria-valuetext': pointText(last),
    },
    [svg, endDot, cursor, marker, tip]
  );

  let active = null;

  function show(index) {
    active = clamp(index, 0, last);
    const { left, top } = pos(active);
    cursor.style.left = left;
    marker.style.left = left;
    marker.style.top = top;
    tipValue.textContent = formatPrice(c[active], currency);
    tipDate.textContent = formatDay(t[active]);
    root.setAttribute('aria-valuenow', String(active));
    root.setAttribute('aria-valuetext', pointText(active));
    root.classList.add('is-active');
    // Centre l'infobulle sur le point sans déborder du conteneur ; plus large que lui, elle
    // déborde à gauche, côté cours, plutôt qu'à droite hors de la carte.
    const width = root.clientWidth;
    const tipWidth = tip.offsetWidth;
    const x = (xs[active] / VIEW_W) * width;
    const maxLeft = width - tipWidth;
    tip.style.left = `${maxLeft < 0 ? maxLeft : clamp(x - tipWidth / 2, 0, maxLeft)}px`;
  }

  function hide() {
    active = null;
    root.classList.remove('is-active');
  }

  function focusFromKeyboard() {
    try {
      return root.matches(':focus-visible');
    } catch {
      return true; // navigateur sans :focus-visible
    }
  }

  function showAtPointer(event) {
    const rect = root.getBoundingClientRect();
    if (!rect.width) return;
    show(Math.round(clamp((event.clientX - rect.left) / rect.width, 0, 1) * last));
  }

  root.addEventListener('pointermove', showAtPointer);
  root.addEventListener('pointerdown', showAtPointer);
  root.addEventListener('pointerleave', hide);
  root.addEventListener('pointercancel', hide); // défilement tactile commencé sur la courbe
  // Focus clavier : réticule sur la dernière séance. Un clic ou un toucher donne aussi le focus
  // (au toucher, juste après la levée du doigt) : on ne déplace alors rien.
  root.addEventListener('focus', () => {
    if (active === null && focusFromKeyboard()) show(last);
  });
  root.addEventListener('blur', hide);
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (active !== null) {
        event.preventDefault();
        hide();
      }
      return;
    }
    const moves = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      PageDown: -pageStep,
      PageUp: pageStep,
      Home: -Infinity,
      End: Infinity,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const step = moves[event.key];
    show(Number.isFinite(step) ? (active ?? last) + step : step < 0 ? 0 : last);
  });

  return root;
}
