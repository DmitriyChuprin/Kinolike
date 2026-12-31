package ru.kinolike.tv.data

import com.google.gson.annotations.SerializedName

data class User(
    val id: Long = 0,
    val username: String = "",
    val email: String = "",
    @SerializedName("avatar_url") val avatarUrl: String? = null,
    @SerializedName("is_admin") val isAdmin: Boolean = false,
    @SerializedName("jellyfin_enabled") val jellyfinEnabled: Boolean = false,
    @SerializedName("preferred_streaming_source") val preferredStreamingSource: String? = null,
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
    val runtime: Int? = null,
    @SerializedName("imdb_rating") val imdbRating: Double? = null,
    @SerializedName("kinopoisk_rating") val kinopoiskRating: Double? = null,
    val tagline: String? = null,
    val credits: Credits? = null,
    @SerializedName("seasons") private val seasonsRaw: List<Season>? = null,
    @SerializedName("genres") private val genresRaw: List<Genre>? = null,
) {
    val seasons: List<Season> get() = seasonsRaw.orEmpty()
    val genres: List<Genre> get() = genresRaw.orEmpty()
    val displayTitle: String get() = title ?: name ?: "Без названия"
    val year: String get() = (releaseDate ?: firstAirDate).orEmpty().take(4)

    fun withLists(seasons: List<Season>, genres: List<Genre>): MediaItem = copy(seasonsRaw = seasons, genresRaw = genres)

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

data class RecommendedItem(
    val media: MediaItem,
    val reason: String = "",
    val score: Double? = null,
    val recommendationId: Long? = null,
)

data class HomeContent(
    val featured: List<MediaItem> = emptyList(),
    val continueWatching: List<ContinueMedia> = emptyList(),
    val recommendations: List<RecommendedItem> = emptyList(),
    val rows: List<HomeRow> = emptyList(),
    val genres: List<Genre> = emptyList(),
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


data class CastMember(
    val id: Int = 0,
    val name: String = "",
    val character: String? = null,
    @SerializedName("profile_path") val profilePath: String? = null,
)

data class CrewMember(
    val id: Int = 0,
    val name: String = "",
    val job: String? = null,
)

data class Credits(
    @SerializedName("cast") private val castRaw: List<CastMember>? = null,
    @SerializedName("crew") private val crewRaw: List<CrewMember>? = null,
) {
    val cast: List<CastMember> get() = castRaw.orEmpty()
    val crew: List<CrewMember> get() = crewRaw.orEmpty()
}

data class HomeMediaResponse(
    @SerializedName("results") private val resultsRaw: List<MediaItem>? = null,
    @SerializedName("items") private val itemsRaw: List<MediaItem>? = null,
) {
    val results: List<MediaItem> get() = resultsRaw.orEmpty()
    val items: List<MediaItem> get() = itemsRaw.orEmpty()
}

data class GenreResponse(
    @SerializedName("movie") private val movieRaw: List<Genre>? = null,
    @SerializedName("tv") private val tvRaw: List<Genre>? = null,
) {
    val movie: List<Genre> get() = movieRaw.orEmpty()
    val tv: List<Genre> get() = tvRaw.orEmpty()
}

data class ListItemDto(
    val id: Long = 0,
    @SerializedName("tmdb_id") val tmdbId: Int = 0,
    @SerializedName("media_type") val mediaType: String = "movie",
    val status: String = "want_to_watch",
    val rating: Int? = null,
    val notes: String? = null,
    @SerializedName("watched_at") val watchedAt: String? = null,
    val details: ListDetails? = null,
    @SerializedName("media_title") val mediaTitle: String? = null,
    @SerializedName("poster_path") val posterPath: String? = null,
) {
    fun toMediaItem(): MediaItem = MediaItem(
        id = tmdbId,
        mediaType = mediaType,
        title = if (mediaType == "movie") (mediaTitle ?: details?.title) else null,
        name = if (mediaType == "tv") (mediaTitle ?: details?.name) else null,
        releaseDate = details?.releaseDate,
        firstAirDate = details?.firstAirDate,
        posterPath = posterPath ?: details?.posterPath,
        overview = details?.overview,
        voteAverage = details?.voteAverage ?: 0.0,
        voteCount = details?.voteCount ?: 0,
    )
}

data class ListDetails(
    val title: String? = null,
    val name: String? = null,
    @SerializedName("release_date") val releaseDate: String? = null,
    @SerializedName("first_air_date") val firstAirDate: String? = null,
    @SerializedName("poster_path") val posterPath: String? = null,
    val overview: String? = null,
    @SerializedName("vote_average") val voteAverage: Double? = null,
    @SerializedName("vote_count") val voteCount: Int? = null,
)

data class ListResponse(
    @SerializedName("items") private val itemsRaw: List<ListItemDto>? = null,
) {
    val items: List<ListItemDto> get() = itemsRaw.orEmpty()
}

data class ListItemResponse(val item: ListItemDto? = null)

data class AddListRequest(
    @SerializedName("tmdb_id") val tmdbId: Int,
    @SerializedName("media_type") val mediaType: String,
    val status: String = "want_to_watch",
    val rating: Int? = null,
    val notes: String? = null,
)

data class UpdateListRequest(
    val status: String? = null,
    val rating: Int? = null,
    val notes: String? = null,
    @SerializedName("watched_at") val watchedAt: String? = null,
)

data class RecommendationDto(
    val id: Int = 0,
    @SerializedName("tmdb_id") val tmdbId: Int = 0,
    @SerializedName("media_type") val mediaType: String = "movie",
    val title: String? = null,
    val name: String? = null,
    @SerializedName("release_date") val releaseDate: String? = null,
    @SerializedName("first_air_date") val firstAirDate: String? = null,
    val overview: String? = null,
    @SerializedName("poster_path") val posterPath: String? = null,
    @SerializedName("backdrop_path") val backdropPath: String? = null,
    @SerializedName("vote_average") val voteAverage: Double = 0.0,
    @SerializedName("vote_count") val voteCount: Int = 0,
    val score: Double? = null,
    val reason: String? = null,
    @SerializedName("recommendation_id") val recommendationId: Long? = null,
    @SerializedName("imdb_rating") val imdbRating: Double? = null,
    @SerializedName("seasons") private val seasonsRaw: List<Season>? = null,
    @SerializedName("genres") private val genresRaw: List<Genre>? = null,
) {
    val seasons: List<Season> get() = seasonsRaw.orEmpty()
    val genres: List<Genre> get() = genresRaw.orEmpty()
    fun toMediaItem(): MediaItem = MediaItem(
        id = if (tmdbId > 0) tmdbId else id,
        mediaType = mediaType,
        title = title,
        name = name,
        releaseDate = releaseDate,
        firstAirDate = firstAirDate,
        overview = overview,
        posterPath = posterPath,
        backdropPath = backdropPath,
        voteAverage = voteAverage,
        voteCount = voteCount,
        imdbRating = imdbRating,
    ).withLists(seasons, genres)
}

data class RecommendationResponse(
    @SerializedName("recommendations") private val recommendationsRaw: List<RecommendationDto>? = null,
    @SerializedName("items") private val itemsRaw: List<RecommendationDto>? = null,
    val pending: Boolean = false,
) {
    val recommendations: List<RecommendationDto> get() = recommendationsRaw?.takeIf { it.isNotEmpty() } ?: itemsRaw.orEmpty()
}

data class AskRecommendationRequest(val query: String)
data class RecommendationAskResponse(
    @SerializedName("recommendations") private val recommendationsRaw: List<RecommendationDto>? = null,
) {
    val recommendations: List<RecommendationDto> get() = recommendationsRaw.orEmpty()
}

data class FeedbackRequest(
    @SerializedName("tmdb_id") val tmdbId: Int,
    @SerializedName("media_type") val mediaType: String,
    @SerializedName("recommendation_id") val recommendationId: Long? = null,
    val action: String,
    val reason: String? = null,
    val rating: Int? = null,
    val notes: String? = null,
)

data class StatsOverview(
    val total: Int = 0,
    val counts: Map<String, Int> = emptyMap(),
    val avgRating: Double = 0.0,
)

data class WatchedStats(
    val total: Int = 0,
    val movies: Int = 0,
    val tv: Int = 0,
    val avgRating: Double = 0.0,
)
