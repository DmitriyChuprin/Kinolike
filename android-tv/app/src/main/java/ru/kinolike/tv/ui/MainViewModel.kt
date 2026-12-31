package ru.kinolike.tv.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import ru.kinolike.tv.data.ContinuePosition
import ru.kinolike.tv.data.FeedbackRequest
import ru.kinolike.tv.data.HomeContent
import ru.kinolike.tv.data.HomeRow
import ru.kinolike.tv.data.KinoRepository
import ru.kinolike.tv.data.ListItemDto
import ru.kinolike.tv.data.MediaItem
import ru.kinolike.tv.data.PhantomEpisode
import ru.kinolike.tv.data.PhantomPlayback
import ru.kinolike.tv.data.PhantomVoice
import ru.kinolike.tv.data.ProgressConflictException
import ru.kinolike.tv.data.RecommendedItem
import ru.kinolike.tv.data.SaveProgressRequest
import ru.kinolike.tv.data.WatchedStats
import ru.kinolike.tv.data.User
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

private val onlineSources = setOf("videohub", "rezka", "rutube")

enum class MainTab(val title: String) {
    HOME("Главная"),
    PREMIERES("Новинки"),
    MOVIES("Фильмы"),
    SERIES("Сериалы"),
    RECOMMENDATIONS("Для вас"),
    SEARCH("Поиск"),
    WANT("Хочу посмотреть"),
    WATCHED("Просмотрено"),
    PROFILE("Профиль"),
}

sealed interface ScreenState {
    data object Starting : ScreenState
    data class Server(val value: String = "", val busy: Boolean = false, val error: String? = null) : ScreenState
    data class Login(val serverUrl: String, val busy: Boolean = false, val error: String? = null) : ScreenState
    data class Home(
        val user: User,
        val content: HomeContent? = null,
        val busy: Boolean = true,
        val error: String? = null,
    ) : ScreenState
    data class Premieres(
        val user: User,
        val rows: List<HomeRow> = emptyList(),
        val busy: Boolean = true,
        val error: String? = null,
    ) : ScreenState
    data class Catalog(
        val user: User,
        val mediaType: String,
        val collection: String,
        val genre: String? = null,
        val title: String = "",
        val items: List<MediaItem> = emptyList(),
        val page: Int = 1,
        val totalPages: Int = 0,
        val total: Int = 0,
        val busy: Boolean = true,
        val loadingMore: Boolean = false,
        val error: String? = null,
    ) : ScreenState
    data class Search(
        val user: User,
        val query: String = "",
        val type: String = "multi",
        val items: List<MediaItem> = emptyList(),
        val page: Int = 1,
        val totalPages: Int = 0,
        val busy: Boolean = false,
        val error: String? = null,
    ) : ScreenState
    data class Recommendations(
        val user: User,
        val items: List<RecommendedItem> = emptyList(),
        val prompt: String = "",
        val asked: Boolean = false,
        val busy: Boolean = true,
        val asking: Boolean = false,
        val error: String? = null,
        val notice: String? = null,
    ) : ScreenState
    data class Lists(
        val user: User,
        val status: String,
        val items: List<ListItemDto> = emptyList(),
        val busy: Boolean = true,
        val error: String? = null,
    ) : ScreenState
    data class Profile(
        val user: User,
        val stats: WatchedStats? = null,
        val busy: Boolean = true,
        val error: String? = null,
    ) : ScreenState
    data class Details(
        val user: User,
        val initial: MediaItem,
        val item: MediaItem? = null,
        val listItem: ListItemDto? = null,
        val similar: List<MediaItem> = emptyList(),
        val busy: Boolean = true,
        val error: String? = null,
        val playbackError: String? = null,
    ) : ScreenState
    data class Episodes(
        val user: User,
        val media: MediaItem,
        val season: Int,
        val voices: List<PhantomVoice> = emptyList(),
        val translationId: String? = null,
        val episodes: List<PhantomEpisode> = emptyList(),
        val source: String? = null,
        val busy: Boolean = true,
        val error: String? = null,
        val startingEpisode: Int? = null,
    ) : ScreenState
    data class Playback(
        val user: User,
        val media: MediaItem,
        val playback: PhantomPlayback? = null,
        val source: String? = null,
        val season: Int? = null,
        val episode: Int? = null,
        val translationId: String? = null,
        val episodeTitle: String? = null,
        val episodes: List<PhantomEpisode> = emptyList(),
        val initialPosition: Double = 0.0,
        val duration: Double = 0.0,
        val loading: Boolean = true,
        val error: String? = null,
    ) : ScreenState
}

private data class PlaybackRequest(
    val user: User,
    val media: MediaItem,
    val season: Int? = null,
    val episode: Int? = null,
    val translationId: String? = null,
    val episodeTitle: String? = null,
    val source: String? = null,
    val episodes: List<PhantomEpisode> = emptyList(),
)

private class ProgressSession(
    val media: MediaItem,
    val season: Int?,
    val episode: Int?,
    val translationId: String?,
    val source: String,
    val sessionId: String,
    val claimToken: String,
    var revision: Int,
    var eventSequence: Int,
)

private fun nowIso(): String {
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return format.format(Date())
}

class MainViewModel(private val repository: KinoRepository) : ViewModel() {
    private val _state = MutableStateFlow<ScreenState>(ScreenState.Starting)
    val state: StateFlow<ScreenState> = _state.asStateFlow()
    private var currentUser: User? = null
    private var playbackRequest: PlaybackRequest? = null
    private var progressSession: ProgressSession? = null
    private val progressMutex = Mutex()

    init { restoreSession() }

    private fun restoreSession() = viewModelScope.launch {
        val server = repository.savedServer()
        if (server == null) {
            _state.value = ScreenState.Server()
            return@launch
        }
        try {
            repository.configure(server)
            val user = repository.restoreUser()
            currentUser = user
            showHome(user)
        } catch (error: Throwable) {
            _state.value = if (error is retrofit2.HttpException && error.code() == 401) {
                ScreenState.Login(server)
            } else {
                ScreenState.Server(server, error = KinoRepository.readableError(error))
            }
        }
    }

    fun connect(value: String) = viewModelScope.launch {
        _state.value = ScreenState.Server(value, busy = true)
        try {
            val normalized = repository.connect(value)
            _state.value = ScreenState.Login(normalized)
        } catch (error: Throwable) {
            _state.value = ScreenState.Server(value, error = KinoRepository.readableError(error))
        }
    }

    fun login(serverUrl: String, email: String, password: String) = viewModelScope.launch {
        if (email.isBlank() || password.isBlank()) {
            _state.value = ScreenState.Login(serverUrl, error = "Введите email и пароль")
            return@launch
        }
        _state.value = ScreenState.Login(serverUrl, busy = true)
        try {
            val user = repository.login(email, password)
            currentUser = user
            showHome(user)
        } catch (error: Throwable) {
            _state.value = ScreenState.Login(serverUrl, error = KinoRepository.readableError(error))
        }
    }

    fun openTab(tab: MainTab) {
        val user = currentUser ?: return
        when (tab) {
            MainTab.HOME -> showHome(user)
            MainTab.PREMIERES -> showPremieres(user)
            MainTab.MOVIES -> showCatalog(user, "movie", "popular")
            MainTab.SERIES -> showCatalog(user, "tv", "tv")
            MainTab.RECOMMENDATIONS -> showRecommendations(user)
            MainTab.SEARCH -> _state.value = ScreenState.Search(user)
            MainTab.WANT -> showList(user, "want_to_watch")
            MainTab.WATCHED -> showList(user, "watched")
            MainTab.PROFILE -> showProfile(user)
        }
    }

    private fun showHome(user: User) {
        _state.value = ScreenState.Home(user, busy = true)
        viewModelScope.launch {
            try {
                _state.value = ScreenState.Home(user, content = repository.loadHome(), busy = false)
            } catch (error: Throwable) {
                _state.value = ScreenState.Home(user, busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun retryHome() { currentUser?.let(::showHome) }

    private fun showPremieres(user: User) {
        _state.value = ScreenState.Premieres(user, busy = true)
        viewModelScope.launch {
            try {
                val titles = listOf("movies" to "Новые фильмы", "series" to "Новые сериалы", "russian" to "Российские новинки", "upcoming" to "Скоро выйдут")
                val rows = coroutineScope {
                    titles.map { (id, title) ->
                        async {
                            try {
                                HomeRow(title, repository.premieres(id))
                            } catch (_: Throwable) {
                                HomeRow(title, emptyList())
                            }
                        }
                    }.map { it.await() }
                }.filter { it.items.isNotEmpty() }
                val current = _state.value as? ScreenState.Premieres ?: return@launch
                if (current.user.id == user.id) {
                    _state.value = current.copy(rows = rows, busy = false, error = if (rows.isEmpty()) "Новинки временно недоступны" else null)
                }
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Premieres ?: return@launch
                _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun retryPremieres() { currentUser?.let(::showPremieres) }

    private fun showCatalog(user: User, mediaType: String, collection: String, genre: String? = null) {
        val title = when {
            !genre.isNullOrBlank() -> "Подборка по жанру"
            collection == "popular" -> "Популярное сейчас"
            collection == "cinema" -> "Сейчас в кино"
            collection == "upcoming" -> "Скоро выйдут"
            collection == "top" -> "Фильмы с высоким рейтингом"
            collection == "tv" -> "Сериалы в тренде"
            else -> if (mediaType == "tv") "Сериалы" else "Фильмы"
        }
        _state.value = ScreenState.Catalog(user, mediaType, collection, genre, title, busy = true)
        viewModelScope.launch {
            try {
                val page = repository.catalog(mediaType, collection, genre, 1)
                val items = page.results.map { it.copy(mediaType = mediaType) }
                val current = _state.value as? ScreenState.Catalog ?: return@launch
                if (current.user.id == user.id && current.mediaType == mediaType && current.collection == collection && current.genre == genre) {
                    _state.value = current.copy(items = items, page = 1, totalPages = page.totalPages, total = page.totalPages * 20, busy = false, error = null)
                }
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Catalog ?: return@launch
                _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun openCatalog(mediaType: String, collection: String, genre: String? = null) {
        currentUser?.let { showCatalog(it, mediaType, collection, genre) }
    }

    fun retryCatalog() {
        val state = _state.value as? ScreenState.Catalog ?: return
        showCatalog(state.user, state.mediaType, state.collection, state.genre)
    }

    fun loadMoreCatalog() {
        val state = _state.value as? ScreenState.Catalog ?: return
        if (state.busy || state.loadingMore || state.page >= state.totalPages) return
        _state.value = state.copy(loadingMore = true)
        viewModelScope.launch {
            try {
                val nextPage = state.page + 1
                val page = repository.catalog(state.mediaType, state.collection, state.genre, nextPage)
                val current = _state.value as? ScreenState.Catalog ?: return@launch
                val added = page.results.map { it.copy(mediaType = state.mediaType) }
                val merged = (current.items + added).distinctBy { "${it.resolvedType()}:${it.id}" }
                _state.value = current.copy(items = merged, page = nextPage, totalPages = page.totalPages, loadingMore = false)
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Catalog ?: return@launch
                _state.value = current.copy(loadingMore = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun search(query: String, type: String = "multi") {
        val user = currentUser ?: return
        val trimmed = query.trim()
        if (trimmed.length < 2) {
            _state.value = ScreenState.Search(user, query = trimmed, type = type, error = "Введите хотя бы два символа")
            return
        }
        _state.value = ScreenState.Search(user, query = trimmed, type = type, busy = true)
        viewModelScope.launch {
            try {
                val page = repository.search(trimmed, type, 1)
                val items = page.results
                    .filter { it.mediaType == "movie" || it.mediaType == "tv" }
                    .map { it.copy(mediaType = it.mediaType) }
                val current = _state.value as? ScreenState.Search ?: return@launch
                if (current.query == trimmed && current.type == type) {
                    _state.value = current.copy(items = items, page = 1, totalPages = page.totalPages, busy = false, error = null)
                }
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Search ?: return@launch
                _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun retrySearch() {
        val state = _state.value as? ScreenState.Search ?: return
        search(state.query, state.type)
    }

    private fun showRecommendations(user: User) {
        _state.value = ScreenState.Recommendations(user, busy = true)
        viewModelScope.launch {
            try {
                val items = repository.loadRecommendations()
                val current = _state.value as? ScreenState.Recommendations ?: return@launch
                if (current.user.id == user.id) {
                    _state.value = current.copy(items = items, busy = false, error = null)
                }
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Recommendations ?: return@launch
                _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun retryRecommendations() { currentUser?.let(::showRecommendations) }

    fun askRecommendations(query: String) {
        val state = _state.value as? ScreenState.Recommendations ?: return
        val trimmed = query.trim()
        if (trimmed.length < 2) {
            _state.value = state.copy(prompt = trimmed, notice = "Опишите, что хочется посмотреть")
            return
        }
        _state.value = state.copy(prompt = trimmed, asking = true, asked = true, error = null, notice = null)
        viewModelScope.launch {
            try {
                val items = repository.askRecommendations(trimmed)
                val current = _state.value as? ScreenState.Recommendations ?: return@launch
                _state.value = current.copy(items = items, asking = false, error = null, notice = if (items.isEmpty()) "Подходящих тайтлов не найдено" else null)
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Recommendations ?: return@launch
                _state.value = current.copy(asking = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun recommendationFeedback(item: RecommendedItem, action: String, reason: String? = null, rating: Int? = null, notes: String? = null) {
        val state = _state.value as? ScreenState.Recommendations ?: return
        val media = item.media
        viewModelScope.launch {
            try {
                repository.feedback(
                    FeedbackRequest(
                        tmdbId = media.id,
                        mediaType = media.resolvedType(),
                        recommendationId = item.recommendationId,
                        action = action,
                        reason = reason,
                        rating = rating,
                        notes = notes,
                    ),
                )
                val current = _state.value as? ScreenState.Recommendations ?: return@launch
                val remove = action == "watched" || action == "not_interested" || action == "hide"
                _state.value = current.copy(
                    items = if (remove) current.items.filterNot { it.media.id == media.id && it.media.resolvedType() == media.resolvedType() } else current.items,
                    notice = if (action == "want_to_watch") "Добавлено в «Хочу посмотреть»" else null,
                )
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Recommendations ?: return@launch
                _state.value = current.copy(notice = KinoRepository.readableError(error))
            }
        }
    }

    private fun showList(user: User, status: String) {
        _state.value = ScreenState.Lists(user, status, busy = true)
        viewModelScope.launch {
            try {
                val items = repository.list(status)
                val current = _state.value as? ScreenState.Lists ?: return@launch
                if (current.user.id == user.id && current.status == status) {
                    _state.value = current.copy(items = items, busy = false, error = null)
                }
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Lists ?: return@launch
                _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun openList(status: String) { currentUser?.let { showList(it, status) } }

    fun retryList() {
        val state = _state.value as? ScreenState.Lists ?: return
        showList(state.user, state.status)
    }

    suspend fun markListWatched(id: Long, rating: Int, notes: String) {
        val updated = repository.updateList(id, status = "watched", rating = rating, notes = notes, watchedAt = nowIso())
        val current = _state.value as? ScreenState.Lists ?: return
        _state.value = current.copy(items = current.items.filterNot { it.id == id })
        if (updated != null) {
            // list disappeared from want_to_watch; nothing else to update
        }
    }

    suspend fun removeListItem(id: Long) {
        repository.removeFromList(id)
        val current = _state.value as? ScreenState.Lists ?: return
        _state.value = current.copy(items = current.items.filterNot { it.id == id })
    }

    suspend fun addToWant(media: MediaItem) {
        repository.addToList(media, "want_to_watch")
    }

    private fun showProfile(user: User) {
        _state.value = ScreenState.Profile(user, busy = true)
        viewModelScope.launch {
            try {
                val stats = repository.stats()
                val current = _state.value as? ScreenState.Profile ?: return@launch
                if (current.user.id == user.id) _state.value = current.copy(stats = stats, busy = false, error = null)
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Profile ?: return@launch
                _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun retryProfile() { currentUser?.let(::showProfile) }

    fun logout() {
        viewModelScope.launch {
            progressSession = null
            playbackRequest = null
            repository.logout()
            currentUser = null
            _state.value = ScreenState.Server(repository.savedServer().orEmpty())
        }
    }

    fun changeServer() {
        logout()
    }

    fun openDetails(item: MediaItem) {
        val user = currentUser ?: return
        _state.value = ScreenState.Details(user, initial = item)
        viewModelScope.launch {
            try {
                val details = repository.details(item)
                val listItem = repository.listItem(details)
                val similar = repository.similar(details)
                val current = _state.value as? ScreenState.Details ?: return@launch
                if (current.initial.id == item.id && current.initial.resolvedType() == item.resolvedType()) {
                    _state.value = current.copy(item = details, listItem = listItem, similar = similar, busy = false, error = null)
                }
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Details ?: return@launch
                _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    fun retryDetails() {
        val state = _state.value as? ScreenState.Details ?: return
        _state.value = state.copy(busy = true, error = null)
        viewModelScope.launch {
            try {
                val details = repository.details(state.initial)
                val listItem = repository.listItem(details)
                val similar = repository.similar(details)
                val current = _state.value as? ScreenState.Details ?: return@launch
                _state.value = current.copy(item = details, listItem = listItem, similar = similar, busy = false, error = null)
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Details ?: return@launch
                _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
            }
        }
    }

    suspend fun setDetailsStatus(media: MediaItem, status: String) {
        val state = _state.value as? ScreenState.Details ?: return
        if (state.listItem?.status == status && status != "watched") {
            val id = state.listItem?.id ?: return
            repository.removeFromList(id)
            val current = _state.value as? ScreenState.Details ?: return
            _state.value = current.copy(listItem = null)
            return
        }
        val existing = state.listItem
        val updated = if (existing != null && existing.id > 0) {
            repository.updateList(existing.id, status = status, watchedAt = if (status == "watched") nowIso() else null)
        } else {
            repository.addToList(media, status)
        }
        val current = _state.value as? ScreenState.Details ?: return
        _state.value = current.copy(listItem = updated)
    }

    suspend fun saveDetailsWatched(media: MediaItem, rating: Int, notes: String) {
        val state = _state.value as? ScreenState.Details ?: return
        val existing = state.listItem
        val updated = if (existing != null && existing.id > 0) {
            repository.updateList(existing.id, status = "watched", rating = rating, notes = notes, watchedAt = nowIso())
        } else {
            repository.addToList(media, "watched", rating = rating, notes = notes)
        }
        val current = _state.value as? ScreenState.Details ?: return
        _state.value = current.copy(listItem = updated)
    }

    fun backToHome() { currentUser?.let(::showHome) }

    fun backToDetails() {
        val state = _state.value
        val (user, media) = when (state) {
            is ScreenState.Details -> state.user to (state.item ?: state.initial)
            is ScreenState.Episodes -> state.user to state.media
            is ScreenState.Playback -> state.user to state.media
            else -> return
        }
        progressSession = null
        playbackRequest = null
        _state.value = ScreenState.Details(user, initial = media, item = media, busy = false)
    }

    fun imageUrl(path: String?, size: String = "w500") = repository.imageUrl(path, size)
    fun createDataSourceFactory() = repository.createDataSourceFactory()

    fun startMovie(item: MediaItem) {
        val user = currentUser ?: return
        val state = _state.value as? ScreenState.Details
        val media = state?.item ?: item
        startPlayback(PlaybackRequest(user = user, media = media))
    }

    fun openEpisodes(item: MediaItem, season: Int) {
        val user = currentUser ?: return
        _state.value = ScreenState.Episodes(user, item, season)
        viewModelScope.launch {
            try {
                val voices = repository.voices(item, season)
                val firstVoice = voices.voices.firstOrNull()?.id ?: error("Озвучки не найдены")
                val episodes = repository.episodes(item, season, firstVoice, voices.source)
                _state.value = ScreenState.Episodes(
                    user = user,
                    media = item,
                    season = season,
                    voices = voices.voices,
                    translationId = firstVoice,
                    episodes = episodes.episodes,
                    source = episodes.source,
                    busy = false,
                )
            } catch (error: Throwable) {
                _state.value = ScreenState.Episodes(
                    user = user,
                    media = item,
                    season = season,
                    busy = false,
                    error = KinoRepository.readableError(error),
                )
            }
        }
    }

    fun retryEpisodes() {
        val state = _state.value as? ScreenState.Episodes ?: return
        openEpisodes(state.media, state.season)
    }

    fun selectVoice(voiceId: String) {
        val state = _state.value as? ScreenState.Episodes ?: return
        if (state.translationId == voiceId && state.episodes.isNotEmpty()) return
        _state.value = state.copy(translationId = voiceId, episodes = emptyList(), busy = true, error = null)
        viewModelScope.launch {
            try {
                val episodes = repository.episodes(state.media, state.season, voiceId, state.source)
                val current = _state.value as? ScreenState.Episodes ?: return@launch
                if (current.media.id != state.media.id || current.season != state.season || current.translationId != voiceId) return@launch
                _state.value = current.copy(episodes = episodes.episodes, source = episodes.source, busy = false, error = null)
            } catch (error: Throwable) {
                val current = _state.value as? ScreenState.Episodes ?: return@launch
                if (current.media.id == state.media.id && current.season == state.season && current.translationId == voiceId) {
                    _state.value = current.copy(busy = false, error = KinoRepository.readableError(error))
                }
            }
        }
    }

    fun playEpisode(episode: PhantomEpisode) {
        val state = _state.value as? ScreenState.Episodes ?: return
        val translationId = state.translationId ?: return
        _state.value = state.copy(startingEpisode = episode.episode, error = null)
        startPlayback(
            PlaybackRequest(
                user = state.user,
                media = state.media,
                season = state.season,
                episode = episode.episode,
                translationId = translationId,
                episodeTitle = episode.name,
                source = state.source,
                episodes = state.episodes,
            ),
        )
    }

    fun resumeFromContinue(progress: ContinuePosition, media: MediaItem) {
        val user = currentUser ?: return
        val source = progress.source?.takeIf { it in onlineSources }
        if (media.resolvedType() == "movie") {
            startPlayback(PlaybackRequest(user = user, media = media, source = source))
            return
        }
        val season = progress.season ?: 1
        val episode = progress.episode ?: 1
        val translationId = progress.translationId
        if (!translationId.isNullOrBlank()) {
            startPlayback(
                PlaybackRequest(
                    user = user,
                    media = media,
                    season = season,
                    episode = episode,
                    translationId = translationId,
                    source = source,
                ),
            )
        } else {
            openEpisodes(media, season)
        }
    }

    fun removeContinue(progress: ContinuePosition) {
        val state = _state.value as? ScreenState.Home ?: return
        viewModelScope.launch {
            runCatching { repository.removeContinue(progress) }
            val current = _state.value as? ScreenState.Home ?: return@launch
            val content = current.content ?: return@launch
            _state.value = current.copy(
                content = content.copy(
                    continueWatching = content.continueWatching.filterNot {
                        it.progress.tmdbId == progress.tmdbId && it.progress.mediaType == progress.mediaType &&
                            it.progress.season == progress.season && it.progress.episode == progress.episode
                    },
                ),
            )
        }
    }

    private fun startPlayback(request: PlaybackRequest) {
        val user = request.user
        val media = request.media
        playbackRequest = request
        progressSession = null
        _state.value = ScreenState.Playback(
            user = user,
            media = media,
            source = request.source,
            season = request.season,
            episode = request.episode,
            translationId = request.translationId,
            episodeTitle = request.episodeTitle,
            episodes = request.episodes,
            loading = true,
        )
        viewModelScope.launch {
            try {
                var source = request.source
                var translationId = request.translationId
                var episodes = request.episodes
                if (media.resolvedType() == "movie") {
                    val check = repository.checkPlayback(media, source)
                    if (!check.available) error("Онлайн-версия не найдена")
                    source = check.source
                } else {
                    val season = request.season ?: 1
                    if (translationId.isNullOrBlank()) {
                        val voices = repository.voices(media, season, source)
                        val firstVoice = voices.voices.firstOrNull()?.id ?: error("Озвучки не найдены")
                        translationId = firstVoice
                        source = voices.source
                    }
                    if (episodes.isEmpty()) {
                        episodes = runCatching { repository.episodes(media, season, translationId, source).episodes }
                            .getOrDefault(emptyList())
                    }
                }
                val playback = repository.playback(
                    item = media,
                    season = request.season,
                    episode = request.episode,
                    translationId = translationId,
                    episodeTitle = request.episodeTitle,
                    source = source,
                )
                val actualSource = playback.source?.takeIf { it.isNotBlank() } ?: source ?: "videohub"
                val session = claimSession(
                    media = media,
                    season = request.season,
                    episode = request.episode,
                    translationId = translationId,
                    source = actualSource,
                )
                val saved = runCatching { repository.progress(media, request.season, request.episode) }.getOrNull()
                session.revision = saved?.revision ?: 0
                progressSession = session
                val resume = saved?.let {
                    if (!it.completed && it.position > 5 && (it.duration <= 0 || it.position < it.duration * 0.95)) it.position else 0.0
                } ?: 0.0
                _state.value = ScreenState.Playback(
                    user = user,
                    media = media,
                    playback = playback,
                    source = actualSource,
                    season = request.season,
                    episode = request.episode,
                    translationId = translationId,
                    episodeTitle = request.episodeTitle,
                    episodes = episodes,
                    initialPosition = resume,
                    duration = saved?.duration ?: 0.0,
                    loading = false,
                )
            } catch (error: Throwable) {
                _state.value = ScreenState.Playback(
                    user = user,
                    media = media,
                    source = request.source,
                    season = request.season,
                    episode = request.episode,
                    translationId = request.translationId,
                    episodeTitle = request.episodeTitle,
                    episodes = request.episodes,
                    loading = false,
                    error = KinoRepository.readableError(error),
                )
            }
        }
    }

    private suspend fun claimSession(
        media: MediaItem,
        season: Int?,
        episode: Int?,
        translationId: String?,
        source: String,
    ): ProgressSession {
        val sessionId = "tv-${UUID.randomUUID()}"
        val requestId = "open-${UUID.randomUUID()}"
        val claim = runCatching {
            repository.claimProgress(media, season, episode, sessionId, requestId)
        }.getOrNull()
        return ProgressSession(
            media = media,
            season = season,
            episode = episode,
            translationId = translationId,
            source = source,
            sessionId = sessionId,
            claimToken = claim?.claimToken.orEmpty(),
            revision = 0,
            eventSequence = 0,
        )
    }

    fun retryPlayback() {
        playbackRequest?.let { startPlayback(it) }
    }

    fun playNextEpisode(position: Double = 0.0, duration: Double = 0.0) {
        val state = _state.value as? ScreenState.Playback ?: return
        val currentEpisode = state.episode ?: return
        val next = state.episodes
            .filter { it.season == state.season && it.episode > currentEpisode }
            .minByOrNull { it.episode } ?: return
        closeProgressSession(state, position, duration)
        startPlayback(
            PlaybackRequest(
                user = state.user,
                media = state.media,
                season = next.season,
                episode = next.episode,
                translationId = state.translationId,
                episodeTitle = next.name,
                source = state.source,
                episodes = state.episodes,
            ),
        )
    }

    fun hasNextEpisode(state: ScreenState.Playback): Boolean {
        val currentEpisode = state.episode ?: return false
        return state.episodes.any { it.season == state.season && it.episode > currentEpisode }
    }

    fun savePlaybackProgress(position: Double, duration: Double, eventKind: String) {
        val session = progressSession ?: return
        if (session.claimToken.isBlank() || duration <= 0) return
        viewModelScope.launch {
            writeProgress(session, position, duration, eventKind, detached = false)
        }
    }

    private suspend fun writeProgress(
        session: ProgressSession,
        position: Double,
        duration: Double,
        eventKind: String,
        detached: Boolean,
    ) {
        progressMutex.withLock {
            if (!detached && progressSession !== session) return
            if (session.claimToken.isBlank() || duration <= 0) return
            val sequence = session.eventSequence + 1
            val request = SaveProgressRequest(
                tmdbId = session.media.id,
                mediaType = session.media.resolvedType(),
                season = if (session.media.resolvedType() == "tv") session.season else null,
                episode = if (session.media.resolvedType() == "tv") session.episode else null,
                position = position.coerceAtLeast(0.0),
                duration = duration,
                baseRevision = session.revision,
                translationId = session.translationId,
                source = session.source,
                sessionId = session.sessionId,
                claimToken = session.claimToken,
                eventSequence = sequence,
                eventId = "${session.sessionId}:$sequence",
                eventKind = eventKind,
            )
            try {
                val saved = withContext(Dispatchers.IO) { repository.saveProgress(request) }
                session.revision = saved.revision
                session.eventSequence = sequence
            } catch (conflict: ProgressConflictException) {
                session.revision = conflict.progress.revision
            } catch (_: Throwable) {
                // Сеть/сервер недоступны: воспроизведение не должно останавливаться.
            }
        }
    }

    private fun closeProgressSession(state: ScreenState.Playback, position: Double = 0.0, duration: Double = 0.0) {
        val session = progressSession
        progressSession = null
        playbackRequest = null
        if (session != null && session.claimToken.isNotBlank() && duration > 0) {
            viewModelScope.launch {
                writeProgress(session, position, duration, "stop", detached = true)
            }
        }
        _state.value = ScreenState.Details(state.user, initial = state.media, item = state.media, busy = false)
    }

    fun closePlayback(position: Double = 0.0, duration: Double = 0.0) {
        val state = _state.value as? ScreenState.Playback ?: run {
            progressSession = null
            playbackRequest = null
            return
        }
        closeProgressSession(state, position, duration)
    }

    class Factory(private val repository: KinoRepository) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T = MainViewModel(repository) as T
    }
}
