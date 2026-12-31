package ru.kinolike.tv.data

import androidx.media3.datasource.DataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import com.google.gson.Gson
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.supervisorScope
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit

class KinoRepository(private val sessions: SessionStore) {
    private var configuredUrl: String? = null
    private var api: KinoApi? = null
    private var client: OkHttpClient? = null

    fun savedServer(): String? = sessions.serverUrl

    fun configure(rawUrl: String): String {
        val normalized = normalizeServerUrl(rawUrl)
        if (configuredUrl != normalized) {
            val nextClient = OkHttpClient.Builder()
                .cookieJar(sessions.cookieJar)
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(60, TimeUnit.SECONDS)
                .writeTimeout(30, TimeUnit.SECONDS)
                .addInterceptor(HttpLoggingInterceptor().apply { level = HttpLoggingInterceptor.Level.BASIC })
                .build()
            client = nextClient
            api = Retrofit.Builder()
                .baseUrl(normalized)
                .client(nextClient)
                .addConverterFactory(GsonConverterFactory.create())
                .build()
                .create(KinoApi::class.java)
            configuredUrl = normalized
        }
        return normalized
    }

    suspend fun connect(rawUrl: String): String {
        val normalized = configure(rawUrl)
        requireApi().popularMovies()
        sessions.serverUrl = normalized
        return normalized
    }

    suspend fun restoreUser(): User = requireApi().me().user

    suspend fun login(email: String, password: String): User =
        requireApi().login(AuthRequest(email.trim(), password)).user

    suspend fun logout() {
        runCatching { requireApi().logout() }
        sessions.cookieJar.clear()
    }

    suspend fun loadHome(): HomeContent = supervisorScope {
        val featured = async { runCatching { requireApi().featured().results }.getOrDefault(emptyList()) }
        val movieTrending = async { runCatching { requireApi().trendingMovies().results.map { it.copy(mediaType = "movie") } }.getOrDefault(emptyList()) }
        val popular = async { runCatching { requireApi().popularMovies().results.map { it.copy(mediaType = "movie") } }.getOrDefault(emptyList()) }
        val tv = async { runCatching { requireApi().trendingTv().results.map { it.copy(mediaType = "tv") } }.getOrDefault(emptyList()) }
        val rated = async { runCatching { requireApi().topRatedMovies().results.map { it.copy(mediaType = "movie") } }.getOrDefault(emptyList()) }
        val cinema = async { runCatching { requireApi().nowPlayingMovies().results.map { it.copy(mediaType = "movie") } }.getOrDefault(emptyList()) }
        val continuation = async { loadContinueWatching() }
        val recommendations = async { loadRecommendations() }
        val want = async {
            runCatching { requireApi().lists("want_to_watch").items.map { it.toMediaItem() } }.getOrDefault(emptyList())
        }
        val premiereMovies = async { runCatching { requireApi().premieres("movies").items }.getOrDefault(emptyList()) }
        val premiereSeries = async { runCatching { requireApi().premieres("series").items }.getOrDefault(emptyList()) }
        val premiereRussian = async { runCatching { requireApi().premieres("russian").items }.getOrDefault(emptyList()) }
        val premiereUpcoming = async { runCatching { requireApi().premieres("upcoming").items }.getOrDefault(emptyList()) }
        val genres = async { runCatching { requireApi().genres().movie }.getOrDefault(emptyList()) }

        val rows = listOf(
            HomeRow("Из вашего списка", want.await().take(20)),
            HomeRow("Популярное сейчас", popular.await().take(20)),
            HomeRow("Новые фильмы", premiereMovies.await().take(20)),
            HomeRow("Новые сериалы", premiereSeries.await().take(20)),
            HomeRow("Российские новинки", premiereRussian.await().take(20)),
            HomeRow("Скоро выйдут", premiereUpcoming.await().take(20)),
            HomeRow("Сейчас в кино", cinema.await().take(20)),
            HomeRow("Сериалы в тренде", tv.await().take(20)),
            HomeRow("В тренде", movieTrending.await().take(20)),
            HomeRow("Фильмы с высоким рейтингом", rated.await().take(20)),
        ).filter { it.items.isNotEmpty() }
        HomeContent(
            featured = featured.await(),
            continueWatching = continuation.await(),
            recommendations = recommendations.await(),
            rows = rows,
            genres = genres.await(),
        )
    }

    suspend fun loadRecommendations(): List<RecommendedItem> = supervisorScope {
        val response = runCatching { requireApi().recommendations("home") }.getOrNull()
        response?.recommendations.orEmpty().map { dto ->
            RecommendedItem(
                media = dto.toMediaItem(),
                reason = dto.reason.orEmpty(),
                score = dto.score,
                recommendationId = dto.recommendationId,
            )
        }.filter { it.media.id > 0 }
    }

    suspend fun featured(): List<MediaItem> = runCatching { requireApi().featured().results }.getOrDefault(emptyList())

    suspend fun premieres(section: String): List<MediaItem> =
        runCatching { requireApi().premieres(section).items }.getOrDefault(emptyList())

    suspend fun catalog(type: String, collection: String = "popular", genre: String? = null, page: Int = 1): MediaPage =
        requireApi().catalog(collection = collection, type = type, genre = genre, page = page)

    suspend fun search(query: String, type: String = "multi", page: Int = 1): MediaPage =
        requireApi().search(query = query, type = type, page = page)

    suspend fun genres(): GenreResponse = requireApi().genres()

    suspend fun similar(item: MediaItem): List<MediaItem> =
        runCatching { requireApi().similar(item.resolvedType(), item.id).results.map { it.copy(mediaType = item.resolvedType()) } }.getOrDefault(emptyList())

    suspend fun askRecommendations(query: String): List<RecommendedItem> =
        requireApi().askRecommendations(AskRecommendationRequest(query)).recommendations.map { dto ->
            RecommendedItem(dto.toMediaItem(), dto.reason.orEmpty(), dto.score, dto.recommendationId)
        }.filter { it.media.id > 0 }

    suspend fun feedback(request: FeedbackRequest) {
        requireApi().feedback(request)
    }

    suspend fun list(status: String): List<ListItemDto> = requireApi().lists(status).items

    suspend fun listItem(media: MediaItem): ListItemDto? = runCatching {
        requireApi().listItem(media.resolvedType(), media.id).item
    }.getOrNull()

    suspend fun addToList(media: MediaItem, status: String, rating: Int? = null, notes: String? = null): ListItemDto? =
        requireApi().addList(AddListRequest(media.id, media.resolvedType(), status, rating, notes)).item

    suspend fun updateList(id: Long, status: String? = null, rating: Int? = null, notes: String? = null, watchedAt: String? = null): ListItemDto? =
        requireApi().updateList(id, UpdateListRequest(status, rating, notes, watchedAt)).item

    suspend fun removeFromList(id: Long) {
        requireApi().removeList(id)
    }

    suspend fun stats(): WatchedStats = requireApi().watchedStats()

    suspend fun removeContinue(item: ContinuePosition) {
        requireApi().removeContinue(item.tmdbId, item.mediaType, item.season, item.episode)
    }

    private suspend fun loadContinueWatching(): List<ContinueMedia> {
        val positions = runCatching { requireApi().continueWatching().items }.getOrDefault(emptyList())
        return supervisorScope {
            positions.map { progress ->
                async {
                    runCatching {
                        ContinueMedia(progress, requireApi().details(progress.mediaType, progress.tmdbId)
                            .copy(mediaType = progress.mediaType))
                    }.getOrNull()
                }
            }.awaitAll().filterNotNull()
        }
    }

    suspend fun details(item: MediaItem): MediaItem =
        requireApi().details(item.resolvedType(), item.id).copy(mediaType = item.resolvedType())

    fun imageUrl(path: String?, size: String = "w500"): String? {
        if (path.isNullOrBlank()) return null
        val base = configuredUrl ?: sessions.serverUrl ?: return null
        val encoded = URLEncoder.encode(path, StandardCharsets.UTF_8.name())
        return "${base}api/tmdb/image?path=$encoded&size=$size"
    }

    fun absoluteUrl(path: String?): String? {
        if (path.isNullOrBlank()) return null
        if (path.startsWith("https://") || path.startsWith("http://")) return path
        val base = configuredUrl ?: sessions.serverUrl ?: return null
        return "${base}${path.trimStart('/')}"
    }

    fun createDataSourceFactory(): DataSource.Factory {
        val source = client ?: error("Сервер KinoLike не настроен")
        return OkHttpDataSource.Factory(source)
            .setUserAgent("KinoLikeTV/0.2")
    }

    suspend fun checkPlayback(item: MediaItem, source: String? = null): PhantomCheck =
        requireApi().phantomCheck(
            tmdbId = item.id,
            mediaType = item.resolvedType(),
            title = item.displayTitle,
            originalTitle = (item.originalTitle ?: item.originalName)?.takeIf { it.isNotBlank() },
            imdbId = item.imdbId,
            kinopoiskId = item.kinopoiskId,
            year = item.year.toIntOrNull(),
            originalLanguage = item.originalLanguage,
            source = source,
        )

    suspend fun voices(item: MediaItem, season: Int, source: String? = null): PhantomVoicesResponse =
        requireApi().phantomVoices(
            tmdbId = item.id,
            mediaType = "tv",
            title = item.displayTitle,
            originalTitle = (item.originalTitle ?: item.originalName)?.takeIf { it.isNotBlank() },
            imdbId = item.imdbId,
            kinopoiskId = item.kinopoiskId,
            year = item.year.toIntOrNull(),
            originalLanguage = item.originalLanguage,
            season = season,
            source = source,
        )

    suspend fun episodes(item: MediaItem, season: Int, translationId: String, source: String? = null): PhantomEpisodesResponse =
        requireApi().phantomEpisodes(
            tmdbId = item.id,
            mediaType = "tv",
            title = item.displayTitle,
            originalTitle = (item.originalTitle ?: item.originalName)?.takeIf { it.isNotBlank() },
            imdbId = item.imdbId,
            kinopoiskId = item.kinopoiskId,
            year = item.year.toIntOrNull(),
            originalLanguage = item.originalLanguage,
            season = season,
            translationId = translationId,
            source = source,
        )

    suspend fun playback(
        item: MediaItem,
        season: Int? = null,
        episode: Int? = null,
        translationId: String? = null,
        episodeTitle: String? = null,
        source: String? = null,
    ): PhantomPlayback {
        val playback = requireApi().phantomPlayback(
            PhantomPlaybackRequest(
                tmdbId = item.id,
                mediaType = item.resolvedType(),
                title = item.displayTitle,
                originalTitle = (item.originalTitle ?: item.originalName)?.takeIf { it.isNotBlank() },
                imdbId = item.imdbId,
                kinopoiskId = item.kinopoiskId,
                year = item.year.toIntOrNull(),
                originalLanguage = item.originalLanguage,
                source = source,
                season = season,
                translationId = translationId,
                episode = episode,
                episodeTitle = episodeTitle,
            ),
        )
        return playback.copy(
            url = absoluteUrl(playback.url) ?: playback.url,
            subtitle = playback.subtitle?.copy(url = absoluteUrl(playback.subtitle.url)),
        )
    }

    suspend fun progress(item: MediaItem, season: Int? = null, episode: Int? = null): PhantomProgress =
        requireApi().progress(
            tmdbId = item.id,
            mediaType = item.resolvedType(),
            season = if (item.resolvedType() == "tv") season else null,
            episode = if (item.resolvedType() == "tv") episode else null,
        )

    suspend fun claimProgress(
        item: MediaItem,
        season: Int?,
        episode: Int?,
        sessionId: String,
        requestId: String,
    ): ProgressClaimResponse = requireApi().claimProgress(
        ProgressClaimRequest(
            tmdbId = item.id,
            mediaType = item.resolvedType(),
            season = if (item.resolvedType() == "tv") season else null,
            episode = if (item.resolvedType() == "tv") episode else null,
            sessionId = sessionId,
            requestId = requestId,
        ),
    )

    suspend fun saveProgress(request: SaveProgressRequest): PhantomProgress {
        try {
            return requireApi().saveProgress(request)
        } catch (error: HttpException) {
            if (error.code() == 409) {
                val body = runCatching { error.response()?.errorBody()?.string() }.getOrNull()
                val conflict = runCatching { Gson().fromJson(body, ProgressConflictResponse::class.java) }.getOrNull()?.progress
                if (conflict != null) throw ProgressConflictException(conflict)
            }
            throw error
        }
    }

    suspend fun segments(item: MediaItem, season: Int?, episode: Int?, duration: Double): StreamingSegments =
        requireApi().segments(
            tmdbId = item.id,
            imdbId = item.imdbId,
            mediaType = item.resolvedType(),
            season = if (item.resolvedType() == "tv") season else null,
            episode = if (item.resolvedType() == "tv") episode else null,
            duration = duration,
        )

    private fun requireApi(): KinoApi = api ?: error("Сервер KinoLike не настроен")

    companion object {
        fun normalizeServerUrl(raw: String): String {
            val value = raw.trim().trimEnd('/')
            require(value.isNotEmpty()) { "Введите адрес сервера" }
            val url = runCatching { "$value/".toHttpUrl() }
                .getOrElse { throw IllegalArgumentException("Некорректный адрес сервера") }
            require(url.scheme == "https") { "KinoLike TV подключается только по HTTPS" }
            require(url.username.isEmpty() && url.password.isEmpty()) { "Не указывайте логин и пароль в адресе" }
            require(url.query == null && url.fragment == null) { "Укажите базовый адрес без параметров" }
            return url.toString()
        }

        fun readableError(error: Throwable): String {
            if (error is IllegalArgumentException) return error.message ?: "Проверьте введённые данные"
            if (error is HttpException) {
                val body = runCatching { error.response()?.errorBody()?.string() }.getOrNull()
                val serverMessage = runCatching {
                    Gson().fromJson(body, Map::class.java)["error"] as? String
                }.getOrNull()
                return serverMessage ?: when (error.code()) {
                    401 -> "Неверный email или пароль"
                    404 -> "Сервер KinoLike не найден по этому адресу"
                    in 500..599 -> "Сервер KinoLike временно недоступен"
                    else -> "Ошибка сервера (${error.code()})"
                }
            }
            return when (error) {
                is java.net.UnknownHostException -> "Сервер не найден. Проверьте адрес и сеть"
                is java.net.SocketTimeoutException -> "Сервер не ответил вовремя"
                is javax.net.ssl.SSLException -> "Не удалось установить защищённое HTTPS-соединение"
                is java.io.IOException -> "Нет соединения с сервером"
                else -> error.message ?: "Неизвестная ошибка"
            }
        }
    }
}
