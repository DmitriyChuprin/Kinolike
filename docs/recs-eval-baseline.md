# Офлайн-замер рекомендаций kinolike

Харнесс: `server/cli/eval-recommendations.js`. Holdout — 20% фильмов с оценкой ≥8 из
истории пользователя id=1, профиль строится на остальной истории, пул для ранжирования —
holdout + 400 случайных тайтлов каталога, проходящих quality gate. Считается `recall@20`
и медианная позиция. Три прогона с разными seed, в таблице — среднее.

## Baseline

| Дата | Движок | recall@20 | precision@20 | medianRank |
|---|---|---|---|---|
| 2026-12-21 | v1 (текущий) | 13.33 | 0.67 | 90 |

Повторить:

```bash
cd ~/projects/kinolike
export PGPASSWORD=$(grep '^PGPASSWORD=' .env | cut -d= -f2-) PGHOST=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' kinolike-db-1) PGUSER=kinolike PGDATABASE=kinolike
RECOMMENDATION_ENGINE=v1 node server/cli/eval-recommendations.js 1 --runs=3
```

Метрика шумная: разброс между прогонами на v1 — 12/13/15 хитов. Разницу меньше 1 хита
из 20 считать нейтральной, вес слоёв подбирать по среднему 3–5 прогонов.
