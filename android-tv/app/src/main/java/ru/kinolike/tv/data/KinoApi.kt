package ru.kinolike.tv.data

import retrofit2.http.Body
import retrofit2.http.DELETE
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

    @GET("api/home/featured")
    suspend fun featured(): HomeMediaResponse

    @GET("api/home/premieres/{section}")
    suspend fun premieres(@Path("section") section: String): HomeMediaResponse

    @GET("api/tmdb/movie/popular")
    suspend fun popularMovies(): MediaPage

    @GET("api/tmdb/trending/movie/week")
    suspend fun trendingMovies(): MediaPage

    @GET("api/tmdb/trending/tv/week")
    suspend fun trendingTv(): MediaPage

    @GET("api/tmdb/movie/top_rated")
    suspend fun topRatedMovies(): MediaPage

    @GET("api/tmdb/movie/now_playing")
    suspend fun nowPlayingMovies(): MediaPage

    @GET("api/tmdb/{type}/{id}")
    suspend fun details(@Path("type") type: String, @Path("id") id: Int): MediaItem

    @GET("api/tmdb/{type}/{id}/similar")
    suspend fun similar(@Path("type") type: String, @Path("id") id: Int): MediaPage

    @GET("api/tmdb/search")
    suspend fun search(
        @Query("query") query: String,
        @Query("type") type: String = "multi",
        @Query("page") page: Int = 1,
        @Query("year") year: String? = null,
        @Query("sort") sort: String? = null,
    ): MediaPage

    @GET("api/tmdb/catalog")
    suspend fun catalog(
        @Query("collection") collection: String = "popular",
        @Query("type") type: String = "movie",
        @Query("genre") genre: String? = null,
        @Query("page") page: Int = 1,
    ): MediaPage

    @GET("api/tmdb/genres")
    suspend fun genres(): GenreResponse

    @GET("api/recommendations")
    suspend fun recommendations(@Query("surface") surface: String? = "home"): RecommendationResponse

    @POST("api/recommendations/ask")
    suspend fun askRecommendations(@Body request: AskRecommendationRequest): RecommendationAskResponse

    @POST("api/recommendations/feedback")
    suspend fun feedback(@Body request: FeedbackRequest): Map<String, Any>

    @GET("api/lists")
    suspend fun lists(
        @Query("status") status: String,
        @Query("compact") compact: Int = 1,
    ): ListResponse

    @GET("api/lists/item/{mediaType}/{tmdbId}")
    suspend fun listItem(@Path("mediaType") mediaType: String, @Path("tmdbId") tmdbId: Int): ListItemResponse

    @POST("api/lists")
    suspend fun addList(@Body request: AddListRequest): ListItemResponse

    @PUT("api/lists/{id}")
    suspend fun updateList(@Path("id") id: Long, @Body request: UpdateListRequest): ListItemResponse

    @DELETE("api/lists/{id}")
    suspend fun removeList(@Path("id") id: Long): Map<String, String>

    @GET("api/watched/stats")
    suspend fun watchedStats(): WatchedStats

    @GET("api/streaming/progress/continue")
    suspend fun continueWatching(): ContinueResponse

    @DELETE("api/streaming/progress/continue")
    suspend fun removeContinue(
        @Query("tmdb_id") tmdbId: Int,
        @Query("media_type") mediaType: String,
        @Query("season") season: Int? = null,
        @Query("episode") episode: Int? = null,
    ): Map<String, Boolean>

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
