const DAY_MS = 86_400_000;
const LOCALE = 'fr-FR';

const priceFormats = new Map();

function priceFormat(currency, maxDigits) {
  const key = `${currency}:${maxDigits}`;
  if (!priceFormats.has(key)) {
    let format;
    try {
      format = new Intl.NumberFormat(LOCALE, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: maxDigits });
    } catch {
      format = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: maxDigits });
    }
    priceFormats.set(key, format);
  }
  return priceFormats.get(key);
}

// Trois décimales sous 10 € (ex. 0,756 €), deux au-delà.
export function formatPrice(value, currency = 'EUR') {
  if (!Number.isFinite(value)) return '—';
  return priceFormat(currency || 'EUR', Math.abs(value) < 10 ? 3 : 2).format(value);
}

const pctFormats = [0, 1, 2].map(
  (digits) => new Intl.NumberFormat(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits })
);
const roundPct = (value) => Math.round(value * 100) / 100;

// « +1,23 % », « −4,56 % » (vrai signe moins), « 0,00 % » ; espace fine insécable avant le %.
// Une seule décimale à partir de 100 % et aucune à partir de 1 000 % : la valeur tient ainsi
// dans les cases étroites des variations (« +100,8 % », « +1 039 % »).
export function formatPct(value) {
  if (!Number.isFinite(value)) return '—';
  const rounded = roundPct(value);
  const abs = Math.abs(rounded);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  return `${sign}${pctFormats[abs >= 1000 ? 0 : abs >= 100 ? 1 : 2].format(abs)} %`;
}

// Tendance cohérente avec l'affichage : une variation arrondie à 0,00 % est neutre.
export function trend(value) {
  if (!Number.isFinite(value)) return 'neutral';
  const rounded = roundPct(value);
  if (rounded > 0) return 'up';
  if (rounded < 0) return 'down';
  return 'neutral';
}

const longDate = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortDate = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const clockTime = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });

// "2026-12-04" → « vendredi 4 décembre 2026 »
export function formatSessionDate(isoDay) {
  if (typeof isoDay !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(isoDay)) return null;
  const date = new Date(`${isoDay.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : longDate.format(date);
}

// Jours depuis l'epoch → « 4 déc. 2026 »
export const formatDay = (days) => shortDate.format(new Date(days * DAY_MS));

export const formatClock = (date) => clockTime.format(date);
