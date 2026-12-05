const express = require('express');
const path = require('path');

const societes = require('./lib/societes');
const logos = require('./lib/logos');
const boursorama = require('./lib/boursorama');

const app = express();
app.disable('x-powered-by');

app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));
app.use('/img', express.static(path.join(__dirname, 'img')));

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/favicon.ico', (_req, res) => {
  res.sendFile(path.join(__dirname, 'img', 'fav.ico'));
});

app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});

// Express 4 ne capture pas les promesses rejetées : on les transmet au gestionnaire d'erreurs.
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

async function loadAllQuotes() {
  return Promise.all(
    societes.all().map(async (s) => {
      try {
        return { code: s.code, ok: true, ...(await boursorama.getQuote(s.boursoramaCode)) };
      } catch (err) {
        return { code: s.code, ok: false, error: err.message };
      }
    })
  );
}

app.get('/api/societes', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json(
    societes.all().map((s) => ({
      code: s.code,
      name: s.displayName,
      ticker: s.yahooTicker,
      portfolio: Boolean(s.portfolio),
      quoteUrl: boursorama.quoteUrl(s.boursoramaCode),
      forumUrl: boursorama.forumUrl(s.boursoramaCode),
    }))
  );
});

// Séparé de /api/societes : la résolution des logos (quelques secondes à froid) ne retarde pas l'affichage.
app.get(
  '/api/logos',
  asyncRoute(async (_req, res) => {
    const logoByCode = await logos.getLogos(societes.all());
    res.set('Cache-Control', 'no-cache');
    res.json(Object.fromEntries(logoByCode));
  })
);

app.get(
  '/api/societes/quotes',
  asyncRoute(async (_req, res) => {
    const quotes = await loadAllQuotes();
    res.set('Cache-Control', 'no-cache');
    res.json(quotes);
  })
);

app.get(
  '/api/societes/:code/forum',
  asyncRoute(async (req, res) => {
    const s = societes.byCode(req.params.code);
    if (!s) return res.status(404).json({ error: 'Société inconnue' });
    try {
      const topics = await boursorama.getForum(s.boursoramaCode);
      res.set('Cache-Control', 'no-cache');
      return res.json(topics);
    } catch (err) {
      console.warn(`[forum] ${s.code} : ${err.message}`);
      return res.status(502).json({ error: 'Forum Boursorama indisponible' });
    }
  })
);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((_req, res) => res.status(404).type('text/plain').send('Page introuvable'));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Erreur interne' });
});

function start(port = Number(process.env.PORT) || 8000) {
  return app.listen(port, () => {
    console.log(`Serveur démarré sur http://localhost:${port}`);
    // Préchauffe les caches pour accélérer la première visite (les erreurs sont gérées en interne).
    logos.getLogos(societes.all()).catch(() => {});
    loadAllQuotes().catch(() => {});
  });
}

if (require.main === module) start();

module.exports = { app, start };
