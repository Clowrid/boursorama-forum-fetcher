const TIMEOUT_MS = 60_000;

async function getJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export const getSocietes = () => getJson('/api/societes');
export const getLogos = () => getJson('/api/logos');
export const getQuotes = () => getJson('/api/societes/quotes');
export const getForum = (code) => getJson(`/api/societes/${encodeURIComponent(code)}/forum`);
