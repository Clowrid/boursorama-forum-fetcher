const fs = require('fs');
const path = require('path');

const configPath = path.join(__dirname, '..', 'config', 'societes.json');
const REQUIRED = ['code', 'displayName', 'boursoramaCode', 'yahooTicker'];
const SAFE_CODE = /^[A-Za-z0-9._-]+$/;

function validate(list) {
  if (!Array.isArray(list)) throw new Error('societes.json : un tableau de sociétés est attendu');
  const seen = new Set();
  for (const s of list) {
    for (const key of REQUIRED) {
      if (typeof s?.[key] !== 'string' || !s[key].trim()) {
        throw new Error(`societes.json : champ "${key}" manquant dans ${JSON.stringify(s)}`);
      }
    }
    if (!SAFE_CODE.test(s.code) || !SAFE_CODE.test(s.boursoramaCode)) {
      throw new Error(`societes.json : caractères non autorisés dans "${s.code}" / "${s.boursoramaCode}"`);
    }
    if (seen.has(s.code)) throw new Error(`societes.json : code "${s.code}" en double`);
    seen.add(s.code);
    if (s.portfolio !== undefined && typeof s.portfolio !== 'boolean') {
      throw new Error(`societes.json : "portfolio" doit être true ou false pour "${s.code}"`);
    }
    if (s.logoUrl !== undefined && !/^https:\/\//.test(s.logoUrl)) {
      throw new Error(`societes.json : "logoUrl" doit être une URL https pour "${s.code}"`);
    }
  }
  return list;
}

const societes = validate(JSON.parse(fs.readFileSync(configPath, 'utf8')));

// Les sociétés du portefeuille d'abord, chaque groupe dans l'ordre du fichier.
const ordered = [...societes.filter((s) => s.portfolio), ...societes.filter((s) => !s.portfolio)];
const byCode = new Map(ordered.map((s) => [s.code, s]));

module.exports = {
  all: () => ordered,
  byCode: (code) => byCode.get(code) || null,
  validate,
};
