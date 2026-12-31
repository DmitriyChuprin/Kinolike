package ru.kinolike.tv.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import ru.kinolike.tv.data.MediaItem
import ru.kinolike.tv.data.PhantomEpisode
import ru.kinolike.tv.data.PhantomVoice
import androidx.media3.common.MediaItem as PlayerMediaItem

@Composable
fun EpisodesScreen(state: ScreenState.Episodes, viewModel: MainViewModel) {
    BackHandler(onBack = viewModel::backToDetails)
    val contentFocus = remember { FocusRequester() }
    val media = state.media
    val seasonNumbers = media.seasons
        .map { it.seasonNumber }
        .filter { it > 0 }
        .ifEmpty { (1..(media.numberOfSeasons ?: 1)).toList() }
    Box(Modifier.fillMaxSize()) {
        AsyncImage(
            viewModel.imageUrl(media.backdropPath, "w1280"), null,
            Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop, alpha = .24f,
        )
        Box(
            Modifier.fillMaxSize().background(
                Brush.horizontalGradient(
                    listOf(KinoBackground, KinoBackground.copy(alpha = .92f), KinoBackground.copy(alpha = .62f)),
                ),
            ),
        )
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 48.dp, end = 48.dp, top = 100.dp, bottom = 60.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            item {
                Row(verticalAlignment = Alignment.Top) {
                    AsyncImage(
                        viewModel.imageUrl(media.posterPath), media.displayTitle,
                        Modifier.width(190.dp).height(285.dp).clip(RoundedCornerShape(18.dp)).background(KinoSurface),
                        contentScale = androidx.compose.ui.layout.ContentScale.Crop,
                    )
                    Spacer(Modifier.width(32.dp))
                    Column(Modifier.widthIn(max = 820.dp)) {
                        Text("ВЫБОР СЕРИИ", color = KinoAccentSoft, fontSize = 11.sp, fontWeight = FontWeight.ExtraBold)
                        Spacer(Modifier.height(8.dp))
                        Text(media.displayTitle, fontSize = 42.sp, lineHeight = 48.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(10.dp))
                        Text("Сезон ${state.season}", color = KinoMuted, fontSize = 21.sp)
                        Spacer(Modifier.height(20.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            KinoSecondaryButton("← Назад", onClick = viewModel::backToDetails)
                            KinoPrimaryButton(
                                label = if (state.startingEpisode != null) "Запускаем…" else "Обновить серии",
                                enabled = !state.busy && state.startingEpisode == null,
                                onClick = viewModel::retryEpisodes,
                            )
                        }
                        if (state.error != null) {
                            Spacer(Modifier.height(14.dp))
                            Text(state.error, color = Color(0xFFFF8B82), fontSize = 18.sp)
                        }
                    }
                }
            }
            item {
                Text("Сезон", fontSize = 25.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(10.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    itemsIndexed(seasonNumbers, key = { _, number -> number }) { index, number ->
                        ChoiceChip(
                            label = "Сезон $number",
                            selected = number == state.season,
                            enabled = !state.busy && state.startingEpisode == null,
                            modifier = if (index == 0) Modifier.focusRequester(contentFocus) else Modifier,
                            onClick = { viewModel.openEpisodes(media, number) },
                        )
                    }
                }
            }
            if (state.voices.isNotEmpty()) {
                item {
                    Text("Озвучка", fontSize = 25.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(10.dp))
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(state.voices, key = { it.id }) { voice ->
                            ChoiceChip(
                                label = voice.name + (voice.quality?.let { " · $it" } ?: ""),
                                selected = voice.id == state.translationId,
                                enabled = !state.busy && state.startingEpisode == null,
                                onClick = { viewModel.selectVoice(voice.id) },
                            )
                        }
                    }
                }
            }
            when {
                state.busy -> item {
                    Text("Загружаем озвучки и серии…", color = KinoMuted, fontSize = 21.sp)
                }
                state.error != null -> item {
                    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        KinoPrimaryButton("Повторить", onClick = viewModel::retryEpisodes)
                        KinoSecondaryButton("Назад", onClick = viewModel::backToDetails)
                    }
                }
                state.episodes.isEmpty() -> item {
                    Text("Для этого сезона серии не найдены. Попробуйте другую озвучку или сезон.", color = KinoMuted, fontSize = 20.sp)
                }
                else -> {
                    item { Text("Серии", fontSize = 25.sp, fontWeight = FontWeight.SemiBold) }
                    items(state.episodes, key = { "${it.season}:${it.episode}:${it.id}" }) { episode ->
                        EpisodeRow(
                            episode = episode,
                            starting = state.startingEpisode == episode.episode,
                            enabled = state.startingEpisode == null,
                            onClick = { viewModel.playEpisode(episode) },
                        )
                    }
                }
            }
        }
        KinoTopBar(state.user, null, viewModel, onDown = { runCatching { contentFocus.requestFocus() } })
    }
}

@Composable
private fun ChoiceChip(label: String, selected: Boolean, enabled: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Box(
        modifier.clip(RoundedCornerShape(11.dp))
            .background(if (selected) Color(0xFF963F3B) else Color(0xFF26272C))
            .border(
                width = if (focused) 2.dp else 1.dp,
                color = if (focused || selected) KinoAccent else Color(0xFF484A50),
                shape = RoundedCornerShape(11.dp),
            )
            .onFocusChanged { focused = it.isFocused }
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp),
    ) {
        Text(label, fontSize = 18.sp, fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold, color = if (enabled) KinoText else KinoMuted)
    }
}

@Composable
private fun EpisodeRow(episode: PhantomEpisode, starting: Boolean, enabled: Boolean, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
            .background(if (focused) Color(0xFF25262C) else KinoSurface)
            .border(
                width = if (focused) 2.dp else 1.dp,
                color = if (focused) KinoAccent else Color(0xFF393B42),
                shape = RoundedCornerShape(14.dp),
            )
            .onFocusChanged { focused = it.isFocused }
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 22.dp, vertical = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "S%02dE%02d".format(episode.season, episode.episode),
            color = KinoAccentSoft, fontSize = 18.sp, fontWeight = FontWeight.Bold,
            modifier = Modifier.width(105.dp),
        )
        Text(
            episode.name.ifBlank { "Серия ${episode.episode}" },
            Modifier.weight(1f), fontSize = 20.sp, fontWeight = FontWeight.SemiBold,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        Text(if (starting) "Запускаем…" else "▶ Смотреть", color = if (starting) KinoMuted else KinoAccentSoft, fontSize = 17.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
fun PlaybackScreen(state: ScreenState.Playback, viewModel: MainViewModel) {
    val playback = state.playback
    if (playback == null) {
        BackHandler(onBack = { viewModel.closePlayback() })
        Box(Modifier.fillMaxSize().background(KinoBackground), contentAlignment = Alignment.Center) {
            Column(
                Modifier.widthIn(max = 760.dp).fillMaxWidth(.62f).clip(RoundedCornerShape(26.dp))
                    .background(KinoSurface).padding(40.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(state.media.displayTitle, fontSize = 34.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(14.dp))
                if (state.error != null) {
                    Text(state.error, color = Color(0xFFFF8B82), fontSize = 21.sp)
                    Spacer(Modifier.height(22.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        KinoPrimaryButton("Повторить", onClick = viewModel::retryPlayback)
                        KinoSecondaryButton("Назад", onClick = viewModel::backToDetails)
                    }
                } else {
                    Text("Подготавливаем воспроизведение…", color = KinoMuted, fontSize = 21.sp)
                    Spacer(Modifier.height(22.dp))
                    KinoSecondaryButton("Отмена", onClick = viewModel::backToDetails)
                }
            }
        }
        return
    }
    PlayerContent(state, playback.url, viewModel)
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
private fun PlayerContent(state: ScreenState.Playback, url: String, viewModel: MainViewModel) {
    val context = LocalContext.current
    val playback = state.playback ?: return
    val playerKey = "${url}|${state.season ?: 0}:${state.episode ?: 0}|${state.initialPosition}"
    val exoPlayer = remember(playerKey) {
        ExoPlayer.Builder(context).build()
    }
    var ended by remember(playerKey) { mutableStateOf(false) }
    var buffering by remember(playerKey) { mutableStateOf(true) }
    var error by remember(playerKey) { mutableStateOf<String?>(null) }

    fun durationSeconds(): Double {
        val value = exoPlayer.duration
        return if (value != C.TIME_UNSET && value > 0) value / 1000.0 else state.duration
    }

    fun saveProgress(seekToPosition: Double, kind: String) {
        val position = seekToPosition.coerceAtLeast(0.0)
        val duration = durationSeconds()
        if (position > 0 && duration > 0) viewModel.savePlaybackProgress(position, duration, kind)
    }

    fun close() {
        val position = exoPlayer.currentPosition / 1000.0
        viewModel.closePlayback(position, durationSeconds())
    }

    BackHandler { close() }

    LaunchedEffect(playerKey, exoPlayer) {
        val builder = PlayerMediaItem.Builder()
            .setUri(Uri.parse(url))
            .setMimeType(MimeTypes.APPLICATION_M3U8)
        val subtitle = playback.subtitle
        if (subtitle?.available == true && !subtitle.url.isNullOrBlank()) {
            builder.setSubtitleConfigurations(
                listOf(
                    PlayerMediaItem.SubtitleConfiguration.Builder(Uri.parse(subtitle.url))
                        .setMimeType(MimeTypes.TEXT_VTT)
                        .setLanguage("en")
                        .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                        .build(),
                ),
            )
        }
        val mediaSource = HlsMediaSource.Factory(viewModel.createDataSourceFactory())
            .setAllowChunklessPreparation(true)
            .createMediaSource(builder.build())
        exoPlayer.setMediaSource(mediaSource)
        exoPlayer.seekTo((state.initialPosition * 1000).toLong().coerceAtLeast(0L))
        exoPlayer.prepare()
        exoPlayer.playWhenReady = true
    }

    DisposableEffect(playerKey, exoPlayer) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                buffering = playbackState == Player.STATE_BUFFERING
                if (playbackState == Player.STATE_ENDED) {
                    ended = true
                    val duration = durationSeconds()
                    if (duration > 0) viewModel.savePlaybackProgress(duration, duration, "ended")
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (!isPlaying && exoPlayer.playbackState == Player.STATE_READY) {
                    saveProgress(exoPlayer.currentPosition / 1000.0, "pause")
                }
            }

            override fun onPositionDiscontinuity(
                oldPosition: Player.PositionInfo,
                newPosition: Player.PositionInfo,
                reason: Int,
            ) {
                if (reason == Player.DISCONTINUITY_REASON_SEEK) {
                    saveProgress(newPosition.positionMs / 1000.0, "seek")
                }
            }

            override fun onPlayerError(playerError: PlaybackException) {
                error = playerError.localizedMessage ?: "Не удалось воспроизвести поток"
            }
        }
        exoPlayer.addListener(listener)
        onDispose {
            exoPlayer.removeListener(listener)
            exoPlayer.release()
        }
    }

    LaunchedEffect(playerKey, exoPlayer) {
        while (isActive) {
            delay(15_000)
            if (exoPlayer.isPlaying) saveProgress(exoPlayer.currentPosition / 1000.0, "progress")
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    useController = true
                    controllerShowTimeoutMs = 4_500
                    setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER)
                    keepScreenOn = true
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    isFocusable = true
                    player = exoPlayer
                    post { requestFocus() }
                }
            },
            update = { view -> view.player = exoPlayer },
            modifier = Modifier.fillMaxSize(),
        )
        Row(
            Modifier.align(Alignment.TopStart).padding(28.dp).clip(RoundedCornerShape(10.dp))
                .background(Color(0xCC101113)).border(1.dp, Color(0x33FFFFFF), RoundedCornerShape(10.dp)).padding(horizontal = 18.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.widthIn(max = 850.dp)) {
                Text(state.media.displayTitle, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val line = listOfNotNull(
                    state.season?.let { "S$it" },
                    state.episode?.let { "E$it" },
                    state.episodeTitle?.takeIf { it.isNotBlank() },
                    playback.quality,
                    playback.source?.let { sourceLabel(it) },
                ).joinToString(" · ")
                if (line.isNotBlank()) Text(line, color = Color(0xFFCFD2D8), fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (buffering && error == null && !ended) {
            Text(
                "Буферизация…", Modifier.align(Alignment.Center).clip(RoundedCornerShape(10.dp))
                    .background(Color(0x99000000)).padding(horizontal = 18.dp, vertical = 10.dp),
                color = Color.White, fontSize = 18.sp,
            )
        }
        if (error != null) {
            Column(
                Modifier.align(Alignment.Center).widthIn(max = 720.dp).clip(RoundedCornerShape(20.dp))
                    .background(Color(0xE6151A24)).padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("Не удалось воспроизвести", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(10.dp))
                Text(error ?: "", color = Color(0xFFFF8B82), fontSize = 19.sp)
                Spacer(Modifier.height(20.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    KinoPrimaryButton("Повторить", onClick = {
                        error = null
                        buffering = true
                        exoPlayer.prepare()
                        exoPlayer.playWhenReady = true
                    })
                    KinoSecondaryButton("Назад", onClick = { close() })
                }
            }
        }
        if (ended) {
            Column(
                Modifier.align(Alignment.Center).widthIn(max = 720.dp).clip(RoundedCornerShape(20.dp))
                    .background(Color(0xE6151A24)).padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("Просмотр завершён", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                Text(state.media.displayTitle, color = KinoMuted, fontSize = 19.sp)
                Spacer(Modifier.height(22.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    if (viewModel.hasNextEpisode(state)) {
                        KinoPrimaryButton("Следующая серия", onClick = {
                            ended = false
                            viewModel.playNextEpisode(exoPlayer.currentPosition / 1000.0, durationSeconds())
                        })
                    }
                    KinoSecondaryButton(if (viewModel.hasNextEpisode(state)) "Закончить" else "Назад", onClick = { close() })
                }
            }
        }
    }
}

private fun sourceLabel(source: String): String = when (source) {
    "videohub" -> "VideoHUB"
    "rezka" -> "Rezka"
    "rutube" -> "Rutube"
    "jellyfin" -> "Jellyfin"
    else -> source
}
