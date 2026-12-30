package ru.kinolike.tv.data

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

interface KinoApi {
    @GET("api/auth/me")
    suspend fun me(): AuthResponse

    @POST("api/auth/login")
    suspend fun login(@Body request: AuthRequest): AuthResponse

    @POST("api/auth/logout")
    suspend fun logout(): Map<String, String>

    @GET("api/tmdb/movie/popular")
    suspend fun popularMovies(): MediaPage

    @GET("api/tmdb/trending/movie/week")
    suspend fun trendingMovies(): MediaPage

    @GET("api/tmdb/trending/tv/week")
    suspend fun trendingTv(): MediaPage

    @GET("api/tmdb/movie/top_rated")
    suspend fun topRatedMovies(): MediaPage

    @GET("api/tmdb/{type}/{id}")
    suspend fun details(@Path("type") type: String, @Path("id") id: Int): MediaItem

    @GET("api/streaming/progress/continue")
    suspend fun continueWatching(): ContinueResponse

    @GET("api/streaming/phantom/check")
    suspend fun phantomCheck(
        @Query("tmdb_id") tmdbId: Int,
        @Query("media_type") mediaType: String,
        @Query("title") title: String,
        @Query("original_title") originalTitle: String? = null,
        @Query("imdb_id") imdbId: String? = null,
        @Query("kinopoisk_id") kinopoiskId: String? = null,
        @Query("year") year: Int? = null,
        @Query("original_language") originalLanguage: String? = null,
        @Query("source") source: String? = null,
        @Query("strict_source") strictSource: Int? = null,
    ): PhantomCheck

    @GET("api/streaming/phantom/voices")
    suspend fun phantomVoices(
        @Query("tmdb_id") tmdbId: Int,
        @Query("media_type") mediaType: String,
        @Query("title") title: String,
        @Query("original_title") originalTitle: String? = null,
        @Query("imdb_id") imdbId: String? = null,
        @Query("kinopoisk_id") kinopoiskId: String? = null,
        @Query("year") year: Int? = null,
        @Query("original_language") originalLanguage: String? = null,
        @Query("season") season: Int,
        @Query("source") source: String? = null,
        @Query("strict_source") strictSource: Int? = null,
    ): PhantomVoicesResponse

    @GET("api/streaming/phantom/episodes")
    suspend fun phantomEpisodes(
        @Query("tmdb_id") tmdbId: Int,
        @Query("media_type") mediaType: String,
        @Query("title") title: String,
        @Query("original_title") originalTitle: String? = null,
        @Query("imdb_id") imdbId: String? = null,
        @Query("kinopoisk_id") kinopoiskId: String? = null,
        @Query("year") year: Int? = null,
        @Query("original_language") originalLanguage: String? = null,
        @Query("season") season: Int,
        @Query("translation_id") translationId: String,
        @Query("source") source: String? = null,
        @Query("strict_source") strictSource: Int? = null,
    ): PhantomEpisodesResponse

    @POST("api/streaming/phantom/playback")
    suspend fun phantomPlayback(@Body request: PhantomPlaybackRequest): PhantomPlayback

    @GET("api/streaming/progress")
    suspend fun progress(
        @Query("tmdb_id") tmdbId: Int,
        @Query("media_type") mediaType: String,
        @Query("season") season: Int? = null,
        @Query("episode") episode: Int? = null,
    ): PhantomProgress

    @POST("api/streaming/progress/claim")
    suspend fun claimProgress(@Body request: ProgressClaimRequest): ProgressClaimResponse

    @PUT("api/streaming/progress")
    suspend fun saveProgress(@Body request: SaveProgressRequest): PhantomProgress

    @GET("api/streaming/segments")
    suspend fun segments(
        @Query("tmdb_id") tmdbId: Int,
        @Query("imdb_id") imdbId: String? = null,
        @Query("media_type") mediaType: String,
        @Query("season") season: Int? = null,
        @Query("episode") episode: Int? = null,
        @Query("duration") duration: Double,
    ): StreamingSegments
}
