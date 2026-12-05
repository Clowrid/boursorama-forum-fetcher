# Boursorama Forum Fetcher

Dashboard boursier léger : pour chaque société configurée, affiche le cours, la variation de la séance, les variations sur 1 mois / 6 mois / 1 an / 5 ans, une courbe du cours sur un an, le logo et les derniers sujets du forum Boursorama.

Les valeurs marquées `portfolio` sont regroupées en tête de page (section « Portefeuille »), les autres dans la « Liste de suivi ».

## Stack

- **Backend** : Node ≥ 20.18.1, Express, `cheerio` pour le scraping.
- **Frontend** : vanilla JS (modules ES) + CSS, sans build. Thème clair / sombre.
- **Sources** : Boursorama (historique quotidien, séance en cours, forum), Wikipédia / Wikidata / Wikimedia Commons (logos).

Les variations suivent la convention de Boursorama : la référence est la première séance à partir de la même date calendaire il y a N mois.

## Installation

```bash
npm install
npm start
```

Ouvrir `http://localhost:8000`.

Pour utiliser un autre port :

```bash
PORT=3000 npm start
```

En développement avec rechargement automatique :

```bash
npm run dev
```

Tests (runner intégré de Node) :

```bash
npm test
```

## Configurer la liste des sociétés

Éditer `config/societes.json`. Chaque entrée contient :

| Champ            | Exemple       | Description                                                                    |
| ---------------- | ------------- | ------------------------------------------------------------------------------ |
| `code`           | `COV`         | Identifiant court utilisé dans l'URL `/api/societes/:code/forum` (obligatoire) |
| `displayName`    | `Covivio`     | Nom affiché dans la carte (obligatoire)                                        |
| `boursoramaCode` | `1rPCOV`      | Code interne Boursorama, visible dans l'URL du cours ou du forum (obligatoire) |
| `yahooTicker`    | `COV.PA`      | Ticker affiché sous le nom (obligatoire)                                       |
| `wikipediaTitle` | `Covivio`     | Titre de la page Wikipédia FR utilisée pour trouver le logo (facultatif)       |
| `portfolio`      | `true`        | Affiche la valeur dans la section « Portefeuille » (facultatif)                |
| `logoUrl`        | `https://…`   | Logo imposé, prioritaire sur Wikipédia (facultatif, https uniquement)          |

Dans chaque section, les sociétés gardent l'ordre du fichier. Le fichier est validé au démarrage (champs obligatoires, codes en double, caractères autorisés). Redémarrer le serveur après modification.

## API

- `GET /api/societes` → métadonnées statiques (code, nom, ticker, portefeuille, liens Boursorama).
- `GET /api/logos` → URL du logo par code société, ou `null` (cache 24 h, 10 min si Wikidata, Commons ou Wikipédia EN n'ont pas répondu).
- `GET /api/societes/quotes` → cours, variations et courbe sur un an pour toutes les sociétés (cache 5 min).
- `GET /api/societes/:code/forum` → sujets récents du forum Boursorama (cache 10 min).
- `GET /healthz` → `{ "ok": true }`.

## Déploiement

Hébergé sur [Render](https://render.com) en service web Node (build : `npm install`, démarrage : `npm start`). Node ≥ 20.18.1 est requis (`engines` de `package.json`). Le `Procfile` (`web: node index.js`) reste utilisable sur tout PaaS compatible. Le port est lu dans la variable d'environnement `PORT`.
