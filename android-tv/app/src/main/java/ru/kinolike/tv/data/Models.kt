package ru.kinolike.tv.data

import com.google.gson.annotations.SerializedName

data class User(
    val id: Long,
    val username: String,
    val email: String,
    @SerializedName("avatar_url") val avatarUrl: String? = null,
)

data class AuthRequest(val email: String, val password: String)
data class AuthResponse(val user: User)

data class MediaPage(
    @SerializedName("results") private val resultsRaw: List<MediaItem>? = null,
    @SerializedName("total_pages") val totalPages: Int = 0,
) {
    val results: List<MediaItem> get() = resultsRaw.orEmpty()
}

data class Genre(val id: Int, val name: String)

data class Season(
    val id: Int,
    val name: String,
    @SerializedName("season_number") val seasonNumber: Int,
    @SerializedName("episode_count") val episodeCount: Int = 0,
    @SerializedName("poster_path") val posterPath: String? = null,
)

data class MediaItem(
    val id: Int,
    @SerializedName("media_type") val mediaType: String? = null,
    val title: String? = null,
    val name: String? = null,
    @SerializedName("original_title") val originalTitle: String? = null,
    @SerializedName("original_name") val originalName: String? = null,
    val overview: String? = null,
    @SerializedName("poster_path") val posterPath: String? = null,
    @SerializedName("backdrop_path") val backdropPath: String? = null,
    @SerializedName("release_date") val releaseDate: String? = null,
    @SerializedName("first_air_date") val firstAirDate: String? = null,
    @SerializedName("vote_average") val voteAverage: Double = 0.0,
    @SerializedName("vote_count") val voteCount: Int = 0,
    @SerializedName("number_of_seasons") val numberOfSeasons: Int? = null,
    @SerializedName("imdb_id") val imdbId: String? = null,
    @SerializedName("kinopoisk_id") val kinopoiskId: String? = null,
    @SerializedName("original_language") val originalLanguage: String? = null,
    @SerializedName("seasons") private val seasonsRaw: List<Season>? = null,
    @SerializedName("genres") private val genresRaw: List<Genre>? = null,
) {
    val seasons: List<Season> get() = seasonsRaw.orEmpty()
    val genres: List<Genre> get() = genresRaw.orEmpty()
    val displayTitle: String get() = title ?: name ?: "Без названия"
    val year: String get() = (releaseDate ?: firstAirDate).orEmpty().take(4)

    fun resolvedType(fallback: String? = null): String = when {
        mediaType == "tv" || mediaType == "movie" -> mediaType
        fallback == "tv" || fallback == "movie" -> fallback
        title != null -> "movie"
        else -> "tv"
    } ?: "movie"
}

data class ContinueResponse(
    @SerializedName("items") private val itemsRaw: List<ContinuePosition>? = null,
) {
    val items: List<ContinuePosition> get() = itemsRaw.orEmpty()
}

data class ContinuePosition(
    val tmdbId: Int,
    val mediaType: String,
    val season: Int? = null,
    val episode: Int? = null,
    val position: Double = 0.0,
    val duration: Double = 0.0,
    val translationId: String? = null,
    val updatedAt: String? = null,
    val source: String? = null,
)

data class ContinueMedia(val progress: ContinuePosition, val media: MediaItem)

data class HomeRow(val title: String, val items: List<MediaItem>)

data class HomeContent(
    val continueWatching: List<ContinueMedia> = emptyList(),
    val rows: List<HomeRow> = emptyList(),
)

data class PhantomCheck(
    val available: Boolean = false,
    val unavailable: Boolean = false,
    val source: String = "videohub",
    val type: String? = null,
    @SerializedName("voices") private val voicesRaw: List<PhantomVoice>? = null,
    @SerializedName("seasons") private val seasonsRaw: List<Int>? = null,
) {
    val voices: List<PhantomVoice> get() = voicesRaw.orEmpty()
    val seasons: List<Int> get() = seasonsRaw.orEmpty()
}

data class PhantomVoice(
    val id: String,
    val name: String,
    val quality: String? = null,
)

data class PhantomEpisode(
    val id: String = "",
    val season: Int = 0,
    val episode: Int = 0,
    val name: String = "",
    val voice: String? = null,
)

data class PhantomVoicesResponse(
    val available: Boolean = false,
    val source: String = "videohub",
    val season: Int = 0,
    @SerializedName("voices") private val voicesRaw: List<PhantomVoice>? = null,
) {
    val voices: List<PhantomVoice> get() = voicesRaw.orEmpty()
}

data class PhantomEpisodesResponse(
    val available: Boolean = false,
    val source: String = "videohub",
    val season: Int = 0,
    val translationId: String? = null,
    @SerializedName("episodes") private val episodesRaw: List<PhantomEpisode>? = null,
) {
    val episodes: List<PhantomEpisode> get() = episodesRaw.orEmpty()
}

data class PhantomSubtitle(
    val available: Boolean = false,
    val url: String? = null,
    val source: String? = null,
)

data class PhantomPlayback(
    val url: String = "",
    val type: String = "m3u8",
    val source: String? = null,
    val stream: Boolean = false,
    val quality: String? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val translation: String? = null,
    val subtitle: PhantomSubtitle? = null,
)

data class PhantomPlaybackRequest(
    @SerializedName("tmdb_id") val tmdbId: Int,
    @SerializedName("media_type") val mediaType: String,
    val title: String,
    @SerializedName("original_title") val originalTitle: String? = null,
    @SerializedName("imdb_id") val imdbId: String? = null,
    @SerializedName("kinopoisk_id") val kinopoiskId: String? = null,
    val year: Int? = null,
    @SerializedName("original_language") val originalLanguage: String? = null,
    val source: String? = null,
    @SerializedName("strict_source") val strictSource: Boolean = false,
    val season: Int? = null,
    @SerializedName("translation_id") val translationId: String? = null,
    val episode: Int? = null,
    @SerializedName("episode_title") val episodeTitle: String? = null,
)

data class PhantomProgress(
    val position: Double = 0.0,
    val duration: Double = 0.0,
    val updatedAt: String? = null,
    val revision: Int = 0,
    val completed: Boolean = false,
    val translationId: String? = null,
    val activeSessionId: String? = null,
)

data class ProgressClaimRequest(
    val tmdbId: Int,
    val mediaType: String,
    val season: Int? = null,
    val episode: Int? = null,
    val sessionId: String,
    val requestId: String,
)

data class ProgressClaimResponse(
    val claimToken: String = "",
    val ownershipRevision: Int = 0,
)

data class SaveProgressRequest(
    val tmdbId: Int,
    val mediaType: String,
    val season: Int? = null,
    val episode: Int? = null,
    val position: Double,
    val duration: Double,
    val baseRevision: Int,
    val translationId: String? = null,
    val source: String? = null,
    val sessionId: String,
    val claimToken: String,
    val eventSequence: Int,
    val eventId: String,
    val eventKind: String = "progress",
)

data class ProgressConflictResponse(val progress: PhantomProgress? = null)

class ProgressConflictException(val progress: PhantomProgress) : Exception("Прогресс уже обновлён в другой сессии")

data class StreamingSegment(val start: Double, val end: Double)

data class StreamingSegments(
    val intro: StreamingSegment? = null,
    val credits: StreamingSegment? = null,
    val source: String? = null,
)
