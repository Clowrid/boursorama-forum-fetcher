// Thème clair / sombre : suit le système par défaut ; un choix explicite est mémorisé.
// (Le thème mémorisé est appliqué dès le <head> par un petit script inline pour éviter un flash.)

const STORAGE_KEY = 'theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');

const currentTheme = () => document.documentElement.dataset.theme || (media.matches ? 'dark' : 'light');

export function initThemeToggle(button) {
  if (!button) return;
  const sync = () => {
    const dark = currentTheme() === 'dark';
    button.setAttribute('aria-pressed', String(dark));
    button.querySelector('.icon-moon')?.toggleAttribute('hidden', dark);
    button.querySelector('.icon-sun')?.toggleAttribute('hidden', !dark);
  };
  button.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Stockage indisponible (navigation privée…) : le choix vaut pour la page courante.
    }
    sync();
  });
  media.addEventListener?.('change', sync);
  sync();
}
