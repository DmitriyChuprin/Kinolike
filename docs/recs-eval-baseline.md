# Офлайн-замер рекомендаций kinolike

Харнесс: `server/cli/eval-recommendations.js`. Holdout — 20% фильмов с оценкой ≥8 из
истории пользователя id=1, профиль строится на остальной истории, пул для ранжирования —
holdout + 400 случайных тайтлов каталога, проходящих quality gate. Считается `recall@20`
и медианная позиция. Шумовой пул выбирается детерминированно (по seed), чтобы сравнивать
движки на одних и тех же данных.

## Результаты

| Дата | Конфигурация | recall@20 | precision@20 |
|---|---|---|---|
| 2026-12-21 | v1 (исходный, детерминированный пул, 4 прогона) | 8.75 | 0.44 |
| 2026-12-21 | v2, `ENTITY_WEIGHT=0.45` (те же 4 прогона) | 10.25 | 0.51 |

До перехода на детерминированный пул (пул брался `ORDER BY random()`) baseline
показывал 13.33 — сравнение движков тогда было непарным и для тюнинга не годится.

## Подбор веса слоя (парный замер: 6 пулов × 2 holdout = 12 измерений)

`server/cli/experiment-layers.js engine 1` — реальная формула движка:
`score = (Σ wᵢcᵢ + w·entity_affinity) / (Σ wᵢ + w)`.

| Вес `entity_affinity` | recall@20 (avg) |
|---|---|
| v1 (слой выключен) | 10.33 |
| 0.45 | **13.50** |
| 0.70 | 13.17 |
| 1.00 | 12.58 |
| 1.50 | 12.17 |

Итог: дефолт `ENTITY_WEIGHT=0.45`.

## «Острова вкуса» — прироста не дают

`server/cli/experiment-layers.js island 1` (те же 12 измерений, `ISLAND_WEIGHT>0`
включает слой):

| Вес слоя | recall@20 (avg) |
|---|---|
| 0.10 | 10.25 |
| 0.20 | 8.50 |
| 0.30 | 7.67 |
| 0.40 | 6.42 |

Монотонное ухудшение. Причина: при 300 положительных оценках и 20 отрицательных
центроиды «островов» воспроизводят тот же усреднённый профиль, что и `personal_match`,
но с большим шумом (косинус по разреженным векторам поощряет фильмы с более общими
признаками). Слой оставлен в коде, но `ISLAND_WEIGHT=0` по умолчанию; включается через
env, если появится много негатива (дизлайков).

## Команды

```bash
cd ~/projects/kinolike
export PGPASSWORD=$(grep '^PGPASSWORD=' .env | cut -d= -f2-) \
       PGHOST=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' kinolike-db-1) \
       PGUSER=kinolike PGDATABASE=kinolike

RECOMMENDATION_ENGINE=v1 node server/cli/eval-recommendations.js 1 --runs=4
RECOMMENDATION_ENGINE=v2 node server/cli/eval-recommendations.js 1 --runs=4

# подбор весов: 6 пулов × 2 holdout, парные измерения
RECOMMENDATION_ENGINE=v2 WEIGHTS=0.45,0.7,1.0,1.5 node server/cli/experiment-layers.js engine 1
RECOMMENDATION_ENGINE=v2 ISLAND_WEIGHT=0.12 WEIGHTS=0.1,0.2,0.3,0.4 node server/cli/experiment-layers.js island 1
```

Метрика шумная: разброс между прогонами на v1 — 9–14 хитов из 20. Разницу меньше 1 хита
из 20 считать нейтральной, веса подбирать только на парных измерениях.
