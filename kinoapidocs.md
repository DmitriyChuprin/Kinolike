# Документация Kino API (Lampac)

Источник: https://kinoapi.lampac.dev/docs
Сохранено: 2026-11-11
OpenAPI 3.1: https://kinoapi.lampac.dev/openapi.json

---

# Начало работы

Kino API предоставляет единый каталог фильмов, сериалов, аниме, персон, сезонов, эпизодов и таймингов пропуска.

## Базовый адрес и версия

Публичные методы начинаются с `/api/v1`. Версия закреплена в URL; несовместимые изменения публикуются под новым префиксом. Ответы используют JSON и UTF-8. Доступность приложения проверяется инфраструктурой по `/openapi.json`, отдельного публичного health endpoint нет.

## Авторизация

Создайте ключ в личном кабинете и передавайте его как `Authorization: Bearer YOUR_API_KEY` либо `X-API-Key: YOUR_API_KEY`. Полный ключ показывается один раз.

## Лимиты и ошибки

Лимит — `8 запросов в секунду` на IP-адрес, есть кратковременный burst. API-ключ используется только для авторизации и не делит квоту между клиентами. После `429` ждите время из `Retry-After`. Ошибка содержит объект `error` с полями `code` и `message`. Для диагностики сохраняйте `X-Request-Id`.

## Идентификаторы и пагинация

Предпочтительный resolver — `/titles/by/{source}/{id}`. Для TMDB обязательно укажите `?type=movie` или `?type=tv`. Списки используют `page`/`limit`, а лента изменений — непрозрачный `cursor`.

## Кодирование URL и кириллица

Запросы с кириллицей в URL должны быть URL-encoded (например, `?q=%D0%9C%D0%B0%D1%82%D1%80%D0%B8%D1%86%D0%B0`). В `curl` кодируйте параметры через `--data-urlencode 'q=Матрица' -G`. Некодированные UTF-8 символы отклоняются с ошибкой `HTTP 400 Bad Request`.

## Источники рейтингов

В объекте `ratings` возвращаются данные TMDB, Kinopoisk, IMDb, Shikimori, MyAnimeList, а также массив `ratings.omdb` с внешними оценками критиков (например, `Rotten Tomatoes` и `Metacritic`).

**GET** `/api/v1/titles`

## Список тайтлов

Список фильмов и сериалов с фильтрацией, сортировкой и пагинацией.

### Запрос

**GET** `/api/v1/titles`

### Параметры

`type`

movie | tv · query

Тип контента.

`пример: movie`

`year`

integer · query

Точный год выпуска.

`yearFrom`

integer · query

Год выпуска от.

`пример: 2024`

`yearTo`

integer · query

Год выпуска до.

`genre`

string · query

Жанр на русском языке.

`пример: Драма`

`country`

string · query

Страна производства.

`пример: США`

`minRating`

number · query

Минимальный рейтинг среди доступных источников.

`пример: 7`

`sort`

popularity | year | updated | tmdb | kinopoisk | imdb · query

Поле сортировки.

`пример: popularity`

`order`

asc | desc · query

Направление сортировки.

`пример: desc`

`page`

integer · query

Номер страницы, начиная с 1.

`пример: 1`

`limit`

integer · query

Количество записей: от 1 до 100.

`пример: 24`

**GET** `/api/v1/titles/search`

## Поиск по названию

Поиск тайтлов по названию с фильтрацией по году и типу контента.

### Запрос

**GET** `/api/v1/titles/search`

### Параметры

`q`required

string · query

Поисковая строка, минимум 2 символа.

`пример: The Matrix`

`year`

integer · query

Год выпуска (1870–2200).

`пример: 1999`

`type`

movie | tv · query

Тип контента.

`пример: movie`

`exact`

true | false · query

Только точные совпадения без префиксных результатов.

`пример: true`

`page`

integer · query

Номер страницы, начиная с 1.

`пример: 1`

`limit`

integer · query

Количество записей: от 1 до 100.

`пример: 24`

**GET** `/api/v1/search/suggest`

## Подсказки поиска

Подсказки поисковой строки по названию с фильтрацией по году и типу. Не требует обязательного API-ключа (публичный доступ с ограничением 8 запросов в секунду на IP и кратковременным burst). Поле rating представляет собой среднее арифметическое оценок из всех доступных источников (Кинопоиск, IMDb, TMDB).

### Запрос

**GET** `/api/v1/search/suggest`

### Параметры

`q`

string · query

Поисковая строка (от 2 до 100 символов; при длине меньше 2 возвращается пустой список).

`пример: Матри`

`year`

integer · query

Год выпуска (1870–2200).

`пример: 1999`

`type`

movie | tv · query

Тип контента.

`пример: movie`

`limit`

integer · query

От 1 до 20.

`пример: 8`

**GET** `/api/v1/titles/latest`

## Последние релизы

Недавно вышедшие фильмы и сериалы по дате релиза.

### Запрос

**GET** `/api/v1/titles/latest`

### Параметры

`limit`

integer · query

Количество записей: от 1 до 100.

`пример: 24`

**GET** `/api/v1/titles/by/{source}/{id}`

## Тайтл по внешнему ID

Карточка фильма или сериала по внешнему идентификатору (TMDB, Кинопоиск, IMDb, Shikimori, MyAnimeList, TheTVDB, AniDB, AniList).

### Запрос

**GET** `/api/v1/titles/by/{source}/{id}`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb, kinopoisk, imdb, shikimori, myanimelist, tvdb, anidb, anilist.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: tt0137523`

`type`

movie | tv · query

Тип контента: movie или tv. Обязателен при source=tmdb.

`пример: movie`

`include`

string · query

Дополнительные блоки через запятую: images, economics.

`пример: images,economics`

**GET** `/api/v1/titles/by/{source}/{id}/credits`

## Актёры и режиссёры

Состав съёмочной группы и актёрский состав тайтла.

### Запрос

**GET** `/api/v1/titles/by/{source}/{id}/credits`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb, kinopoisk, imdb, shikimori, myanimelist, tvdb, anidb, anilist.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: tt0137523`

`type`

movie | tv · query

Тип контента: movie или tv. Обязателен при source=tmdb.

`пример: movie`

**GET** `/api/v1/titles/by/{source}/{id}/skip-markers`

## Тайминги фильма

Интервалы заставки (интро), рекапа и финальных титров фильма в секундах. Источники: TheIntroDB, IntroDB (introdb.app) и SkipDB. duration_ms позволяет выбрать вариант для конкретного релиза; providerData показывает данные каждого источника и время их получения; meta.updatedAt — когда данные получены, meta.status — found/not_found/pending, meta.retryAfter — когда повторить запрос, meta.noIntro/noRecap/noCredits — подтверждённое отсутствие сегмента.

### Запрос

**GET** `/api/v1/titles/by/{source}/{id}/skip-markers`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb, kinopoisk, imdb, shikimori, myanimelist, tvdb, anidb, anilist.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: tt0137523`

`type`

movie | tv · query

Тип контента: movie или tv. Обязателен при source=tmdb.

`пример: movie`

`providers`

auto | theintrodb | introdb_app | skipdb | all | comma-separated · query

Источники таймингов фильма: auto, theintrodb, introdb_app, skipdb, all или их комбинация. introdb — legacy-алиас TheIntroDB. AniSkip для фильмов недоступен.

`пример: theintrodb,introdb_app,skipdb`

`duration_ms`

integer · query

Длительность файла в миллисекундах. Выбирает вариант под конкретный релиз.

`пример: 8348000`

**POST** `/api/v1/titles/batch`

## Пакет карточек

Возвращает до 50 карточек за один запрос с сохранением порядка входного массива. Поддерживает TMDB, Kinopoisk, IMDb, Shikimori, MyAnimeList, TVDB, AniDB, AniList.

### Запрос

**POST** `/api/v1/titles/batch`

### Тело запроса
    
    
    {
      "items": [
        {
          "source": "tmdb",
          "id": "550",
          "type": "movie"
        },
        {
          "source": "kinopoisk",
          "id": "301",
          "type": "movie"
        },
        {
          "source": "imdb",
          "id": "tt0110912",
          "type": "movie"
        }
      ]
    }

**GET** `/api/v1/titles/{type}/{id}/similar`

## Похожие тайтлы

Похожие фильмы и сериалы по единому скорингу: жанры, персоны, рейтинги, тип, год и популярность.

### Запрос

**GET** `/api/v1/titles/{type}/{id}/similar`

### Параметры

`type`required

movie | tv · path

Тип тайтла.

`пример: movie`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: tt0137523`

`limit`

integer · query

От 1 до 30.

`пример: 12`

**GET** `/api/v1/titles/{type}/{id}/recommendations`

## Рекомендации

Рекомендации фильмов и сериалов по единому скорингу каталога.

### Запрос

**GET** `/api/v1/titles/{type}/{id}/recommendations`

### Параметры

`type`required

movie | tv · path

Тип тайтла.

`пример: movie`

`id`required

integer · path

TMDB ID тайтла.

`пример: 550`

`limit`

integer · query

От 1 до 30.

`пример: 12`

**GET** `/api/v1/titles/{type}/{id}/watch-options`

## Варианты просмотра

Список доступных в каталоге вариантов озвучки тайтла.

### Запрос

**GET** `/api/v1/titles/{type}/{id}/watch-options`

### Параметры

`type`required

movie | tv · path

Тип тайтла.

`пример: movie`

`id`required

integer · path

TMDB ID тайтла.

`пример: 550`

**GET** `/api/v1/tv/by/{source}/{id}/seasons`

## Сезоны сериала

Список сезонов сериала по внешнему идентификатору (TMDB, IMDb, Kinopoisk, TVDB, MAL, AniDB, AniList) с альтернативными релиз-названиями TheXEM, русскими описаниями и маппингами аниме.

### Запрос

**GET** `/api/v1/tv/by/{source}/{id}/seasons`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb, kinopoisk, imdb, shikimori, myanimelist, tvdb, anidb, anilist.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: 123542`

**GET** `/api/v1/tv/by/{source}/{id}/seasons/{season}/episodes`

## Эпизоды сезона

Список серий сезона с метаданными, кадрами, рейтингом и маппингом сцены TheXEM/MAL/AniDB и статусом филлера. Для аниме-источников (myanimelist, anilist, anidb) номер сезона и оффсет серий автоматически транслируются в структуру TMDB.

### Запрос

**GET** `/api/v1/tv/by/{source}/{id}/seasons/{season}/episodes`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb, kinopoisk, imdb, shikimori, myanimelist, tvdb, anidb, anilist.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: 123542`

`season`required

integer · path

Номер сезона, начиная с 1.

`пример: 1`

**GET** `/api/v1/tv/by/{source}/{id}/seasons/{season}/episodes/{episode}`

## Отдельный эпизод

Подробная карточка серии с датой выхода, длительностью, рейтингом и маппингом TheXEM/MAL/AniDB и статусом филлера. Для аниме-источников (myanimelist, anilist, anidb) номер сезона и оффсет серий автоматически транслируются в структуру TMDB.

### Запрос

**GET** `/api/v1/tv/by/{source}/{id}/seasons/{season}/episodes/{episode}`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb, kinopoisk, imdb, shikimori, myanimelist, tvdb, anidb, anilist.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: 123542`

`season`required

integer · path

Номер сезона, начиная с 1.

`пример: 1`

`episode`required

integer · path

Номер эпизода внутри сезона.

`пример: 1`

**GET** `/api/v1/tv/by/{source}/{id}/seasons/{season}/episodes/{episode}/skip-markers`

## Тайминги эпизода

Интервалы заставки, рекапа, финальных титров и превью серии в секундах. Источники: TheIntroDB, IntroDB (introdb.app), AniSkip и SkipDB. duration_ms позволяет выбрать вариант для конкретного релиза, providers оставляет только запрошенные источники. providerData показывает данные каждого источника и время их получения; meta.updatedAt — когда данные получены, meta.status — found/not_found/pending, meta.retryAfter — когда повторить запрос, meta.noIntro/noRecap/noCredits/noPreview — подтверждённое отсутствие сегмента.

### Запрос

**GET** `/api/v1/tv/by/{source}/{id}/seasons/{season}/episodes/{episode}/skip-markers`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb, kinopoisk, imdb, shikimori, myanimelist, tvdb, anidb, anilist.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: 123542`

`season`required

integer · path

Номер сезона, начиная с 1.

`пример: 1`

`episode`required

integer · path

Номер эпизода внутри сезона.

`пример: 1`

`providers`

auto | theintrodb | introdb_app | aniskip | skipdb | comma-separated | all · query

Источники таймингов: auto (по умолчанию), theintrodb, introdb_app, aniskip, skipdb, all или их комбинация. introdb — legacy-алиас TheIntroDB. AniSkip доступен только для аниме и работает по MAL; introdb_app и SkipDB требуют IMDb ID. providerData показывает данные каждого источника.

`пример: theintrodb,introdb_app,aniskip,skipdb`

`duration_ms`

integer · query

Длительность файла в миллисекундах. Позволяет выбрать вариант под конкретный релиз.

`пример: 1430750`

`mal_id`

integer · query

Явный MAL ID для AniSkip, если автоматический маппинг ошибается. Требует providers=aniskip или theintrodb,aniskip.

`пример: 44074`

`mal_episode`

integer · query

Номер серии для AniSkip. Используется только с mal_id; иначе вычисляется автоматически.

`пример: 1`

**GET** `/api/v1/tv/by/{source}/{id}/seasons/{season}/skip-markers`

## Тайминги сезона

Пакет таймингов всех серий сезона одним запросом. По умолчанию возвращает сохранённые данные; refresh=true обновляет отсутствующие или устаревшие серии. Для каждой серии возвращаются data, providerData и meta (meta.updatedAt — когда данные получены); episodes фильтрует серии, limit ограничивает ответ, duration_ms выбирает вариант, meta.resolved показывает перевод виртуального сезона в TMDB. refresh=true доступен только с мастер-ключом.

### Запрос

**GET** `/api/v1/tv/by/{source}/{id}/seasons/{season}/skip-markers`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb, kinopoisk, imdb, shikimori, myanimelist, tvdb, anidb, anilist.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: 123542`

`season`required

integer · path

Номер сезона, начиная с 1.

`пример: 1`

`providers`

auto | theintrodb | introdb_app | aniskip | skipdb | comma-separated · query

Источники таймингов: auto, theintrodb, introdb_app, aniskip, skipdb, all или их комбинация; при явном значении возвращаются только они.

`пример: theintrodb,introdb_app,aniskip,skipdb`

`episodes`

all | 1-24 | 1,2,5 · query

Серии или диапазон; по умолчанию все.

`пример: 1-24`

`duration_ms`

integer · query

Длительность файла в миллисекундах для выбора варианта.

`пример: 1430750`

`refresh`

boolean · query

Только для мастер-ключа: true — догрузить отсутствующие/устаревшие серии у провайдеров.

`пример: false`

`limit`

integer · query

Максимум серий в ответе (1–500).

`пример: 100`

**GET** `/api/v1/tv/{id}/next-episode`

## Ближайший эпизод

Ближайший запланированный эпизод сериала по TMDB ID.

### Запрос

**GET** `/api/v1/tv/{id}/next-episode`

### Параметры

`id`required

integer · path

TMDB ID сериала.

`пример: 226102`

**GET** `/api/v1/tv/{id}/schedule`

## Расписание сериала

Ближайшие запланированные эпизоды сериала по TMDB ID.

### Запрос

**GET** `/api/v1/tv/{id}/schedule`

### Параметры

`id`required

integer · path

TMDB ID сериала.

`пример: 226102`

**GET** `/api/v1/anime`

## Каталог аниме

Каталог аниме с фильтрацией, пагинацией и рейтингами Shikimori/MyAnimeList.

### Запрос

**GET** `/api/v1/anime`

### Параметры

`page`

integer · query

Номер страницы, начиная с 1.

`пример: 1`

`limit`

integer · query

Количество записей: от 1 до 100.

`пример: 24`

**GET** `/api/v1/titles/by/shikimori/{id}`

## Аниме по Shikimori ID

Карточка аниме по идентификатору Shikimori.

### Запрос

**GET** `/api/v1/titles/by/shikimori/{id}`

### Параметры

`id`required

integer · path

Shikimori ID аниме.

`пример: 32281`

**GET** `/api/v1/titles/by/myanimelist/{id}`

## Аниме по MyAnimeList ID

Карточка аниме по идентификатору MyAnimeList.

### Запрос

**GET** `/api/v1/titles/by/myanimelist/{id}`

### Параметры

`id`required

integer · path

MyAnimeList ID аниме.

`пример: 32281`

**GET** `/api/v1/anime/mappings/by/{source}/{id}`

## Маппинг аниме (TMDB ⟷ MAL / TheXEM / AniDB / AniList / Kitsu)

Правила сопоставления сезонов TMDB, релизов MyAnimeList, TheTVDB, AniDB, AniList, Kitsu и TheXEM (scene) со сдвигом нумерации и альтернативными названиями сцены с разбивкой по сезонам и общими названиями. Поддерживает source=tmdb, myanimelist, tvdb, anidb, anilist, kitsu. Для source=tmdb поддерживается фильтр ?type=movie|tv.

### Запрос

**GET** `/api/v1/anime/mappings/by/{source}/{id}`

### Параметры

`source`required

tmdb | myanimelist | tvdb | anidb | anilist | kitsu · path

Система идентификаторов: tmdb, myanimelist, tvdb, anidb, anilist или kitsu.

`пример: tmdb`

`id`required

integer · path

ID тайтла в выбранной системе.

`пример: 123542`

`type`

movie | tv · query

Фильтр типа контента (movie или tv) при source=tmdb.

`пример: tv`

**GET** `/api/v1/anime/mappings/by/{source}/{id}/episodes`

## Серии аниме с маппингом (TheXEM Scene/Absolute/AniDB/TVDB)

Список серий аниме с сопоставлением номеров между TMDB, MyAnimeList, TheXEM (номер серии сцены, абсолютный номер и альтернативные названия сезона/общие), AniDB, TVDB и статусом филлера. Поддерживает source=tmdb, myanimelist, tvdb, anidb, anilist, kitsu.

### Запрос

**GET** `/api/v1/anime/mappings/by/{source}/{id}/episodes`

### Параметры

`source`required

tmdb | myanimelist | tvdb | anidb | anilist | kitsu · path

Система идентификаторов: tmdb, myanimelist, tvdb, anidb, anilist или kitsu.

`пример: tmdb`

`id`required

integer · path

ID тайтла в выбранной системе.

`пример: 123542`

`season`

integer · query

Номер сезона (при source=tmdb или tvdb).

`пример: 1`

**GET** `/api/v1/people`

## Список персон

Поиск актёров и режиссёров по имени.

### Запрос

**GET** `/api/v1/people`

### Параметры

`q`

string · query

Начало имени персоны.

`пример: Брэд Питт`

`page`

integer · query

Номер страницы, начиная с 1.

`пример: 1`

`limit`

integer · query

Количество записей: от 1 до 100.

`пример: 24`

**GET** `/api/v1/people/by/{source}/{id}`

## Персона по внешнему ID

Карточка персоны по внешнему идентификатору.

### Запрос

**GET** `/api/v1/people/by/{source}/{id}`

### Параметры

`source`required

tmdb | kinopoisk | imdb | shikimori | myanimelist | tvdb | anidb | anilist · path

Система идентификаторов: tmdb.

`пример: imdb`

`id`required

string | integer · path

Идентификатор в выбранной системе (числовой ID, для IMDb — формат tt..., для Кинопоиска допускается префикс kp).

`пример: tt0137523`

**GET** `/api/v1/people/{id}`

## Персона по TMDB ID

Карточка актёра или режиссёра по TMDB person ID.

### Запрос

**GET** `/api/v1/people/{id}`

### Параметры

`id`required

integer · path

TMDB person ID.

`пример: 287`

**GET** `/api/v1/people/{id}/filmography`

## Фильмография

Фильмография персоны с профессией и именем персонажа.

### Запрос

**GET** `/api/v1/people/{id}/filmography`

### Параметры

`id`required

integer · path

TMDB person ID.

`пример: 287`

**GET** `/api/v1/catalog/genres`

## Жанры

Справочник жанров с количеством доступных тайтлов.

### Запрос

**GET** `/api/v1/catalog/genres`

**GET** `/api/v1/catalog/countries`

## Страны

Справочник стран производства с количеством тайтлов.

### Запрос

**GET** `/api/v1/catalog/countries`

**GET** `/api/v1/catalog/years`

## Годы выпуска

Справочник годов выпуска с количеством тайтлов.

### Запрос

**GET** `/api/v1/catalog/years`

**GET** `/api/v1/catalog/voiceovers`

## Озвучки

Справочник доступных студий и вариантов озвучки.

### Запрос

**GET** `/api/v1/catalog/voiceovers`

**GET** `/api/v1/catalog/filters`

## Все фильтры

Сводный справочник доступных фильтров каталога.

### Запрос

**GET** `/api/v1/catalog/filters`

**GET** `/api/v1/releases/calendar`

## Календарь релизов

Календарь релизов в диапазоне дат с фильтром по типу контента.

### Запрос

**GET** `/api/v1/releases/calendar`

### Параметры

`from`

date · query

Начало диапазона YYYY-MM-DD.

`to`

date · query

Конец диапазона YYYY-MM-DD.

`type`

movie | tv · query

Тип контента: movie или tv. Обязателен при source=tmdb.

`пример: movie`

`limit`

integer · query

От 1 до 100.

**GET** `/api/v1/stats`

## Статистика каталога

Количество фильмов, сериалов, сезонов, эпизодов, персон и доступных таймингов.

### Запрос

**GET** `/api/v1/stats`

**GET** `/api/v1/changes`

## Лента изменений

Лента изменений каталога с курсорной пагинацией.

### Запрос

**GET** `/api/v1/changes`

### Параметры

`since`

date-time · query

Дата выборки в формате ISO 8601 (не используется при наличии cursor).

`cursor`

string · query

Курсор следующей страницы из предыдущего ответа.

`type`

movie | tv · query

Необязательный фильтр типа.

`limit`

integer · query

От 1 до 500.

АвторизацияBearer

curljavascriptpython
    
    
    curl --request GET \
      --url 'https://kinoapi.lampac.dev/api/v1/titles?type=movie&yearFrom=2024&sort=popularity&limit=24' \
      --header 'Accept: application/json' \
      --header 'Authorization: Bearer YOUR_API_KEY'

Выполнить запросОтвет

200
    
    
    {
      "data": [
        {
          "id": {
            "tmdb": 550,
            "kinopoisk": 361,
            "imdb": "tt0137523",
            "shikimori": null,
            "myAnimeList": null
          },
          "type": "movie",
          "title": {
            "ru": "Бойцовский клуб",
            "en": "Бойцовский клуб",
            "original": "Fight Club"
          },
          "description": {
            "ru": "Сотрудник страховой компании страдает хронической бессонницей и отчаянно пытается вырваться из мучительно скучной жизни. Однажды в очередной командировке он встречает некоего Тайлера Дёрдена...",
            "en": "A ticking-time-bomb insomniac and a slippery soap salesman channel primal male aggression into a shocking new form of therapy...",
            "short": "Бессонница, драки и мыло. Контркультурный шедевр Дэвида Финчера, который можно пересматривать бесконечно"
          },
          "tagline": {
            "ru": "«Интриги. Хаос. Мыло»",
            "en": "Mischief. Mayhem. Soap."
          },
          "release": {
            "year": 1999,
            "date": "1999-10-15",
            "status": "Released",
            "runtimeMinutes": 139,
            "ageRating": "18+"
          },
          "genres": [
            "триллер",
            "драма",
            "криминал"
          ],
          "countries": [
            "США",
            "Германия"
          ],
          "ratings": {
            "tmdb": {
              "value": 8.438,
              "votes": 32360
            },
            "kinopoisk": {
              "value": 8.7,
              "votes": 1260679
            },
            "imdb": {
              "value": 8.8,
              "votes": 2600000
            },
            "shikimori": null,
            "myAnimeList": null,
            "omdb": [
              {
                "Source": "Rotten Tomatoes",
                "Value": "81%"
              },
              {
                "Source": "Metacritic",
                "Value": "67/100"
              }
            ]
          },
          "images": {
            "poster": "https://image.tmdb.org/t/p/original/66RvLrRJTm4J8l3uHXWF09AICol.jpg",
            "backdrop": null,
            "cover": "https://avatars.mds.yandex.net/get-ott/1672343/2a0000019a2f250a8bae21fe92f261982c91/orig",
            "logo": "https://avatars.mds.yandex.net/get-ott/374297/2a0000019a2f24f48244ffdec9ae6ab58868/orig",
            "posters": [
              "https://image.tmdb.org/t/p/original/66RvLrRJTm4J8l3uHXWF09AICol.jpg"
            ],
            "backdrops": [
              "https://image.tmdb.org/t/p/original/tGnaqIcbS32YctvxIQuzt3IubV8.jpg"
            ],
            "kinopoisk": {
              "poster": "https://kinopoiskapiunofficial.tech/images/posters/kp/361.jpg",
              "poster_preview": "https://kinopoiskapiunofficial.tech/images/posters/kp_small/361.jpg",
              "cover": "https://avatars.mds.yandex.net/get-ott/1672343/2a0000019a2f250a8bae21fe92f261982c91/orig",
              "logo": "https://avatars.mds.yandex.net/get-ott/374297/2a0000019a2f24f48244ffdec9ae6ab58868/orig"
            }
          },
          "trailers": {
            "ru": "wPiyAoTY8Ys",
            "en": null
          },
          "voiceovers": [
            "Дублированный",
            "Гаврилов",
            "Сербин",
            "Субтитры"
          ],
          "anime": null,
          "updatedAt": "2026-08-06T21:48:36.387Z"
        }
      ],
      "meta": {
        "page": 1,
        "limit": 24,
        "count": 24,
        "hasNext": true
      }
    }

[ Скачать OpenAPI 3.1](/openapi.json)
