# KinoLike TV

Нативный Android TV-клиент KinoLike без WebView и Google Play Services: каталог, вход, подборки, выбор сезона/озвучки/серии и воспроизведение через Media3/ExoPlayer.

## Возможности

- подключение к существующему серверу KinoLike по HTTPS;
- вход существующей учётной записью и восстановление `httpOnly` cookie-сессии;
- главная страница с фильмами, сериалами и разделом «Продолжить просмотр»;
- подробности фильма и сериала, включая сезоны;
- выбор сезона, озвучки и серии;
- воспроизведение HLS через Media3/ExoPlayer с управлением с пульта;
- синхронизация позиции просмотра с KinoLike (`claim`/`progress`/`stop`/`ended`) и «Продолжить просмотр»;
- субтитры из playback-ответа сервера;
- переход к следующей серии текущего сезона;
- управление D-pad/пультом, заметный фокус и TV-компоненты Compose;
- понятные состояния загрузки, сетевых ошибок и пустых выдач.

## Требования

- JDK 17;
- Android SDK Platform 37.0 и Build Tools 36/37;
- доступ к Google Maven и Maven Central при первой сборке;
- сервер KinoLike с корректным публичным HTTPS-сертификатом.

Минимальная версия клиента — API 23 (Android 6.0). Это не утверждение о версии Android конкретной модели SberBox: перед развёртыванием проверьте её командой `adb shell getprop ro.build.version.sdk`. Compose for TV поддерживает API 21+, но API 23 выбран как практический минимум для TLS и современных AndroidX-зависимостей.

## Сборка

Из каталога `android-tv/`:

```bash
./gradlew testDebugUnitTest assembleDebug
```

APK появится в `app/build/outputs/apk/debug/app-debug.apk`. Для установки через `apps.sber.ru/my` нужен release APK: `./gradlew assembleRelease` → `app/build/outputs/apk/release/app-release.apk`.

## Сборка APK в GitHub Actions

Workflow **KinoLike TV APK** собирает подписанный release APK в облаке. Он запускается
автоматически при push в `main`, если изменились файлы в `android-tv/` или
`.github/workflows/android-tv.yml`. Его также можно запустить вручную:

1. Откройте репозиторий на GitHub и перейдите в **Actions**.
2. Выберите workflow **KinoLike TV APK**.
3. Нажмите **Run workflow**, выберите ветку и подтвердите запуск.
4. После успешной сборки откройте этот запуск и в разделе **Artifacts**
   скачайте `KinoLike-TV-release`. В архиве находится
   `app-release.apk`.

Артефакт хранится 30 дней. Workflow использует JDK 17, Android SDK Platform
37.0 и Build Tools 36.0.0/37.0.0; секреты для сборки не требуются и в
репозиторий не добавляются.

## Установка на SberBox / SberBox Max

SberBox Max работает под управлением «Салют ТВ» (Android-система без Google Play), поэтому APK ставится вручную. Manifest поддерживает и Android TV (`LEANBACK_LAUNCHER`), и обычный `LAUNCHER` для лаунчера «Салют ТВ». Нужен ARM64/ARMv7; APK универсальный.

1. Включите режим разработчика и отладку по сети/ADB на приставке.
2. Узнайте IP-адрес SberBox и подключитесь:

```bash
adb connect 192.168.1.50:5555
adb devices
```

3. Установите или обновите приложение:

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

4. Запустите «KinoLike TV» из TV launcher. При необходимости запуск можно проверить напрямую:

```bash
adb shell am start -n ru.kinolike.tv/.MainActivity
```

Для APK из GitHub Actions сначала распакуйте скачанный артефакт, затем укажите
путь к `app-debug.apk` в команде `adb install -r`. Ключ `-r` обновляет
приложение поверх установленного и сохраняет его данные: настройки сервера и
сессию. Не используйте `adb uninstall ru.kinolike.tv`, если данные нужно
сохранить. Если приложение было подписано другим ключом, Android потребует
сначала удалить старую версию; это удалит его локальные данные.

Удаление: `adb uninstall ru.kinolike.tv`.

Если установлена старая тестовая сборка до версии 0.2, один раз удалите её (`adb uninstall ru.kinolike.tv`): ранние CI-сборки подписывались разными debug-ключами и не могли обновляться поверх друг друга. Начиная с 0.2 используется постоянный ключ `android-tv/debug.keystore`, поэтому дальше `adb install -r` обновляет приложение с сохранением данных.

## Сервер и авторизация

Клиент принимает только `https://` URL. Cleartext HTTP запрещён в network security config. Логин вызывает `POST /api/auth/login`; сервер устанавливает JWT в cookie `token` (`HttpOnly`, `SameSite=Lax`, 7 дней). Cookie хранится в private SharedPreferences приложения и передаётся OkHttp только подходящему HTTPS-host/path. На старте `GET /api/auth/me` проверяет сохранённую сессию.

Android-приложение не посылает браузерный заголовок `Origin`, поэтому CORS к нему неприменим. Backend также допускает unsafe Bearer/cookie-запросы без `Origin`; новые endpoints для TV не добавлялись.

## Использованные API

- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`;
- `GET /api/tmdb/trending/movie/week`;
- `GET /api/tmdb/movie/popular`;
- `GET /api/tmdb/trending/tv/week`;
- `GET /api/tmdb/movie/top_rated`;
- `GET /api/tmdb/{movie|tv}/{id}`;
- `GET /api/tmdb/image?path=...&size=...`;
- `GET /api/streaming/progress/continue`;
- `GET /api/streaming/phantom/check|voices|episodes`, `POST /api/streaming/phantom/playback`;
- `GET|PUT /api/streaming/progress`, `POST /api/streaming/progress/claim`.

TMDB JSON используется в исходном контракте backend: `title`/`name`, `release_date`/`first_air_date`, `poster_path`, `backdrop_path`, `overview`, `vote_average`, `number_of_seasons`, `seasons`. Изображения всегда идут через KinoLike proxy, а не напрямую из TMDB.

## Текущие ограничения

- Онлайн-источники: VideoHUB, Rezka и Rutube через backend-прокси KinoLike; Jellyfin-проигрывание на TV пока не подключено.
- «Следующая серия» работает в пределах текущего сезона.
- Пропуск интро/титров и выбор отдельных аудиодорожек/субтитров в TV-плеере не вынесены в отдельный TV-оверлей: субтитры из playback-ответа подключаются автоматически.
- Регистрация, изменение списков и поиск в TV-клиент пока не входят.
- Сессия защищена sandbox приложения, но не аппаратным Keystore: backend-cookie является чувствительной и очищается при выходе/смене сервера.

Секреты Phantom, VideoHUB, Rezka, Rutube и Jellyfin остаются на backend. Клиент не обращается к этим сервисам напрямую и получает только playback/HLS URL KinoLike.
