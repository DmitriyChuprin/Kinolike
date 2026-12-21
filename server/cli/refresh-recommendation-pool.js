// Обновление пула кандидатов рекомендаций из локального каталога.
const db = require('../db/database');
const { refreshPool, poolSize } = require('../services/localCandidates');

refreshPool()
  .then(() => poolSize())
  .then(size => console.log(`[RecommendationPool] всего строк в пуле: ${size}`))
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => db.end());
