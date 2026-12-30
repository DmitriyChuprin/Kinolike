package ru.kinolike.tv.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import ru.kinolike.tv.data.HomeContent
import ru.kinolike.tv.data.KinoRepository
import ru.kinolike.tv.data.MediaItem
import ru.kinolike.tv.data.PhantomEpisode
import ru.kinolike.tv.data.PhantomPlayback
import ru.kinolike.tv.data.PhantomVoice
import ru.kinolike.tv.data.ProgressConflictException
import ru.kinolike.tv.data.SaveProgressRequest
import ru.kinolike.tv.data.User
import java.util.UUID

private val onlineSources = setOf("videohub", "rezka", "rutube")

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
    data class Details(
        val user: User,
        val initial: MediaItem,
        val item: MediaItem? = null,
        val busy: Boolean = true,
        val error: String? = null,
        val starting: Boolean = false,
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

    fun openDetails(item: MediaItem) {
        val user = currentUser ?: return
        _state.value = ScreenState.Details(user, initial = item)
        viewModelScope.launch {
            try {
                _state.value = ScreenState.Details(user, item, repository.details(item), busy = false)
            } catch (error: Throwable) {
                _state.value = ScreenState.Details(user, item, busy = false, error = KinoRepository.readableError(error))
            }
        }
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

    fun changeServer() {
        viewModelScope.launch {
            progressSession = null
            playbackRequest = null
            repository.logout()
            currentUser = null
            _state.value = ScreenState.Server(repository.savedServer().orEmpty())
        }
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

    fun resumeFromContinue(progress: ru.kinolike.tv.data.ContinuePosition, media: MediaItem) {
        val user = currentUser ?: return
        val source = progress.source?.takeIf { it in onlineSources }
        if (media.resolvedType() == "movie") {
            startMovie(media)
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
