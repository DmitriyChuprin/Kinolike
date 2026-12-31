package ru.kinolike.tv.ui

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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed as rowItemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.lazy.grid.itemsIndexed as gridItemsIndexed
import androidx.compose.foundation.lazy.items as rowItems
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import ru.kinolike.tv.data.ContinueMedia
import ru.kinolike.tv.data.HomeContent
import ru.kinolike.tv.data.HomeRow
import ru.kinolike.tv.data.ListItemDto
import ru.kinolike.tv.data.MediaItem
import ru.kinolike.tv.data.RecommendedItem

@Composable
fun KinoLikeApp(viewModel: MainViewModel) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(KinoBackground)) {
        when (val current = state) {
            ScreenState.Starting -> KinoLoading("Проверяем подключение…")
            is ScreenState.Server -> ServerScreen(current, viewModel::connect)
            is ScreenState.Login -> LoginScreen(current, viewModel::login, viewModel::changeServer)
            is ScreenState.Home -> HomeScreen(current, viewModel)
            is ScreenState.Premieres -> PremieresScreen(current, viewModel)
            is ScreenState.Catalog -> CatalogScreen(current, viewModel)
            is ScreenState.Search -> SearchScreen(current, viewModel)
            is ScreenState.Recommendations -> RecommendationsScreen(current, viewModel)
            is ScreenState.Lists -> ListsScreen(current, viewModel)
            is ScreenState.Profile -> ProfileScreen(current, viewModel)
            is ScreenState.Details -> DetailsScreen(current, viewModel)
            is ScreenState.Episodes -> EpisodesScreen(current, viewModel)
            is ScreenState.Playback -> PlaybackScreen(current, viewModel)
        }
    }
}

@Composable
private fun ServerScreen(state: ScreenState.Server, connect: (String) -> Unit) {
    var server by remember(state.value) { mutableStateOf(state.value) }
    val initialFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        delay(120)
        runCatching { initialFocus.requestFocus() }
    }
    Box(
        Modifier.fillMaxSize().background(
            Brush.linearGradient(listOf(Color(0xFF15161B), Color(0xFF101113), Color(0xFF241A1B))),
        ),
    ) {
        Row(
            Modifier.fillMaxSize().padding(horizontal = 80.dp, vertical = 44.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(70.dp),
        ) {
            Column(Modifier.weight(1f)) {
                BrandMark()
                Spacer(Modifier.height(40.dp))
                Text("KINOLIKE · ВАША КИНОТЕКА", color = KinoAccentSoft, fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.8.sp)
                Spacer(Modifier.height(16.dp))
                Text("Кино, которое\nпомнит ваш вкус", color = Color.White, fontSize = 52.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 56.sp)
                Spacer(Modifier.height(18.dp))
                Text("Подключите свой сервер KinoLike по HTTPS, чтобы смотреть фильмы и сериалы прямо на телевизоре.", color = KinoMuted, fontSize = 15.sp, lineHeight = 24.sp)
            }
            Column(
                Modifier.width(430.dp).clip(RoundedCornerShape(13.dp)).background(Color(0xCC1B1C21))
                    .border(1.dp, Color(0xFF3B3D43), RoundedCornerShape(13.dp)).padding(32.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text("ПОДКЛЮЧЕНИЕ", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.5.sp)
                Text("Сервер KinoLike", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.ExtraBold)
                Text("Введите публичный HTTPS-адрес без параметров.", color = KinoMuted, fontSize = 13.sp)
                TvTextField(server, { server = it }, "https://kinolike.example.ru", modifier = Modifier.focusRequester(initialFocus), keyboardType = KeyboardType.Uri, onDone = { if (!state.busy) connect(server) })
                if (state.error != null) Text(state.error, color = Color(0xFFFFB1AB), fontSize = 13.sp)
                KinoAccentButton(if (state.busy) "Подключаемся…" else "Продолжить", enabled = !state.busy) { connect(server) }
            }
        }
    }
}

@Composable
private fun LoginScreen(state: ScreenState.Login, login: (String, String, String) -> Unit, changeServer: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    val initialFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        delay(120)
        runCatching { initialFocus.requestFocus() }
    }
    Box(Modifier.fillMaxSize().background(Brush.linearGradient(listOf(Color(0xFF15161B), KinoBackground, Color(0xFF2A1B1C))))) {
        Row(
            Modifier.fillMaxSize().padding(horizontal = 80.dp, vertical = 44.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(70.dp),
        ) {
            Column(Modifier.weight(1f)) {
                BrandMark()
                Spacer(Modifier.height(40.dp))
                Text("KINOLIKE · ВАША КИНОТЕКА", color = KinoAccentSoft, fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.8.sp)
                Spacer(Modifier.height(16.dp))
                Text("Кино, которое\nпомнит ваш вкус", color = Color.White, fontSize = 52.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 56.sp)
                Spacer(Modifier.height(18.dp))
                Text(state.serverUrl.removeSuffix("/"), color = KinoMuted, fontSize = 14.sp)
            }
            Column(
                Modifier.width(430.dp).clip(RoundedCornerShape(13.dp)).background(Color(0xCC1B1C21))
                    .border(1.dp, Color(0xFF3B3D43), RoundedCornerShape(13.dp)).padding(32.dp),
                verticalArrangement = Arrangement.spacedBy(15.dp),
            ) {
                Text("ВХОД В АККАУНТ", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.5.sp)
                Text("С возвращением", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.ExtraBold)
                Text("Войдите, чтобы продолжить с того места, где остановились.", color = KinoMuted, fontSize = 13.sp)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Email", color = KinoMuted, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    TvTextField(email, { email = it }, "you@example.com", modifier = Modifier.focusRequester(initialFocus), keyboardType = KeyboardType.Email, imeAction = ImeAction.Next, onDone = {})
                }
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Пароль", color = KinoMuted, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    TvTextField(password, { password = it }, "Ваш пароль", keyboardType = KeyboardType.Password, onDone = { if (!state.busy) login(state.serverUrl, email, password) })
                }
                if (state.error != null) Text(state.error, color = Color(0xFFFFB1AB), fontSize = 13.sp)
                KinoAccentButton(if (state.busy) "Входим…" else "Войти", enabled = !state.busy) {
                    login(state.serverUrl, email, password)
                }
                Row(horizontalArrangement = Arrangement.End) {
                    Box(Modifier.clickable(onClick = changeServer).padding(4.dp)) {
                        Text("Другой сервер", color = KinoMuted, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

private sealed interface HomeSection {
    data class Continue(val items: List<ContinueMedia>) : HomeSection
    data class Recommended(val items: List<RecommendedItem>) : HomeSection
    data object Cta : HomeSection
    data class Row(val row: HomeRow) : HomeSection
    data class Genres(val items: List<ru.kinolike.tv.data.Genre>) : HomeSection
}

@Composable
private fun HomeScreen(state: ScreenState.Home, viewModel: MainViewModel) {
    val content = state.content ?: HomeContent()
    val heroes = content.featured.ifEmpty { content.rows.firstOrNull()?.items?.take(5).orEmpty() }
    var heroIndex by remember { mutableStateOf(0) }
    LaunchedEffect(heroes.size, heroIndex) {
        if (heroes.size > 1) {
            delay(12_000)
            heroIndex = (heroIndex + 1) % heroes.size
        }
    }
    val sections = buildList {
        if (content.continueWatching.isNotEmpty()) add(HomeSection.Continue(content.continueWatching))
        if (content.recommendations.isNotEmpty()) add(HomeSection.Recommended(content.recommendations))
        add(HomeSection.Cta)
        content.rows.forEach { add(HomeSection.Row(it)) }
        if (content.genres.isNotEmpty()) add(HomeSection.Genres(content.genres))
    }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val sectionRequesters = remember { List(64) { FocusRequester() } }
    val topBarFocus = remember { FocusRequester() }
    var currentSection by remember { mutableStateOf(-1) }
    val maxSection = sections.size
    fun focusSection(index: Int) {
        if (index < 0) {
            runCatching { topBarFocus.requestFocus() }
            return
        }
        if (index == 0) {
            runCatching { sectionRequesters[0].requestFocus() }
            return
        }
        scope.launch {
            val visible = listState.layoutInfo.visibleItemsInfo.any { it.index == index }
            if (!visible) {
                runCatching { listState.animateScrollToItem(index) }
                delay(90)
            }
            runCatching { sectionRequesters[index].requestFocus() }
        }
    }
    Box(
        Modifier.fillMaxSize().onPreviewKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            when (event.key) {
                Key.DirectionDown -> {
                    if (currentSection < maxSection) {
                        focusSection(currentSection + 1)
                        true
                    } else false
                }
                Key.DirectionUp -> {
                    if (currentSection > -1) {
                        focusSection(currentSection - 1)
                        true
                    } else false
                }
                else -> false
            }
        },
    ) {
        if (state.busy && content.rows.isEmpty()) {
            KinoLoading("Загружаем каталог…")
        } else if (state.error != null && content.rows.isEmpty()) {
            KinoErrorState("Каталог временно недоступен", state.error, viewModel::retryHome, viewModel::changeServer)
        } else {
            LazyColumn(state = listState, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 60.dp)) {
                item(key = "hero") {
                    if (heroes.isNotEmpty()) {
                        val hero = heroes[heroIndex % heroes.size]
                        HeroSection(
                            hero, heroes.size, heroIndex, { heroIndex = it }, viewModel,
                            primaryFocusModifier = Modifier.focusRequester(sectionRequesters[0]),
                            onFocus = { currentSection = 0 },
                        )
                    } else {
                        Spacer(Modifier.height(84.dp))
                    }
                }
                rowItemsIndexed(sections, key = { index, section -> "section-$index-${section.hashCode()}" }) { index, section ->
                    val sectionIndex = index + 1
                    val requester = sectionRequesters[sectionIndex]
                    val onFocus = { currentSection = sectionIndex }
                    when (section) {
                        is HomeSection.Continue -> ContinueRow(section.items, viewModel, requester, onFocus)
                        is HomeSection.Recommended -> RecommendedRow("Для вас", section.items, viewModel, firstFocusRequester = requester, onFocus = onFocus)
                        HomeSection.Cta -> HomeCtaCard(viewModel, requester, onFocus)
                        is HomeSection.Row -> MovieRow(section.row.title, section.row.items, viewModel, firstFocusRequester = requester, onFocus = onFocus)
                        is HomeSection.Genres -> GenreRow(section.items, viewModel, requester, onFocus)
                    }
                }
            }
        }
        KinoTopBar(
            state.user,
            MainTab.HOME,
            viewModel,
            focusRequester = topBarFocus,
            onFocus = { currentSection = -1 },
            onDown = { focusSection(0) },
        )
    }
}

@Composable
private fun HeroSection(
    hero: MediaItem,
    count: Int,
    index: Int,
    onIndex: (Int) -> Unit,
    viewModel: MainViewModel,
    primaryFocusModifier: Modifier = Modifier,
    onFocus: () -> Unit = {},
) {
    Box(Modifier.fillMaxWidth().height(470.dp).background(Color(0xFF17191D))) {
        AsyncImage(viewModel.imageUrl(hero.backdropPath, "w1280"), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Box(
            Modifier.fillMaxSize().background(
                Brush.horizontalGradient(listOf(Color(0xE807080A), Color(0xA607080A), Color(0x2607080A))),
            ),
        )
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Transparent, Color.Transparent, KinoBackground))))
        Column(
            Modifier.align(Alignment.BottomStart).padding(start = 48.dp, end = 48.dp, bottom = 34.dp).fillMaxWidth(.66f),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                Box(Modifier.size(27.dp).clip(RoundedCornerShape(8.dp, 8.dp, 8.dp, 2.dp)).background(KinoAccent), contentAlignment = Alignment.Center) {
                    Text("K", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.ExtraBold)
                }
                Text("${if (hero.resolvedType() == "tv") "СЕРИАЛ" else "ФИЛЬМ"} • KINOLIKE", color = Color(0xFFE6E6E8), fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
            }
            Spacer(Modifier.height(10.dp))
            Text(hero.displayTitle, color = Color.White, fontSize = 44.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 47.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (hero.year.isNotBlank()) Text(hero.year, color = Color(0xFFEBECED), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                if (hero.voteAverage > 0) Text("★ %.1f".format(hero.voteAverage), color = KinoGold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                if (hero.genres.isNotEmpty()) Text(hero.genres.take(3).joinToString(" • ") { it.name }, color = Color(0xFFD3D5D8), fontSize = 12.sp)
            }
            if (!hero.overview.isNullOrBlank()) {
                Spacer(Modifier.height(10.dp))
                Text(hero.overview, color = Color(0xFFD3D4D7), fontSize = 13.sp, lineHeight = 19.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                KinoPrimaryButton(
                    "Смотреть",
                    modifier = primaryFocusModifier.onFocusChanged { if (it.isFocused) onFocus() },
                ) {
                    if (hero.resolvedType() == "tv") {
                        val season = hero.seasons.map { it.seasonNumber }.filter { it > 0 }.minOrNull() ?: 1
                        viewModel.openDetails(hero)
                        viewModel.openEpisodes(hero, season)
                    } else {
                        viewModel.openDetails(hero)
                        viewModel.startMovie(hero)
                    }
                }
                KinoSecondaryButton("Подробнее", modifier = Modifier.onFocusChanged { if (it.isFocused) onFocus() }) { viewModel.openDetails(hero) }
                if (count > 1) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        HeroArrow("‹") { onIndex((index - 1 + count) % count) }
                        HeroArrow("›") { onIndex((index + 1) % count) }
                    }
                }
            }
            if (count > 1) {
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    repeat(count) { dot ->
                        var dotFocused by remember { mutableStateOf(false) }
                        Box(
                            Modifier.height(if (dotFocused) 6.dp else 3.dp).width(if (dot == index) 30.dp else 18.dp).clip(RoundedCornerShape(3.dp))
                                .background(if (dot == index || dotFocused) KinoAccent else Color(0x66FFFFFF))
                                .onFocusChanged { dotFocused = it.isFocused; if (it.isFocused) onFocus() }
                                .clickable { onIndex(dot) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun HeroArrow(label: String, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Box(
        Modifier.size(36.dp).clip(CircleShape).background(if (focused) KinoAccent else Color(0x9908090B))
            .border(if (focused) 2.dp else 1.dp, if (focused) Color.White else Color(0x44FFFFFF), CircleShape)
            .onFocusChanged { focused = it.isFocused }
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = Color.White, fontSize = 20.sp)
    }
}

@Composable
private fun ContinueRow(items: List<ContinueMedia>, viewModel: MainViewModel, firstFocusRequester: FocusRequester? = null, onFocus: () -> Unit = {}) {
    Column(Modifier.padding(bottom = 28.dp)) {
        SectionHeading("ВАША ИСТОРИЯ", "Продолжить просмотр")
        Spacer(Modifier.height(12.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 48.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(15.dp),
        ) {
            rowItemsIndexed(items, key = { _, item -> "${item.progress.mediaType}:${item.progress.tmdbId}:${item.progress.season}:${item.progress.episode}" }) { index, item ->
                ContinueCard(
                    item,
                    viewModel,
                    modifier = if (index == 0 && firstFocusRequester != null) Modifier.focusRequester(firstFocusRequester) else Modifier,
                    onFocus = onFocus,
                )
            }
        }
    }
}

@Composable
private fun ContinueCard(item: ContinueMedia, viewModel: MainViewModel, modifier: Modifier = Modifier, onFocus: () -> Unit = {}) {
    var focused by remember { mutableStateOf(false) }
    val percent = if (item.progress.duration > 0) (item.progress.position / item.progress.duration).coerceIn(0.0, 1.0) else 0.0
    val episode = if (item.progress.mediaType == "tv") "${item.progress.season} сезон · ${item.progress.episode} серия" else ""
    val minutesLeft = if (item.progress.duration > 0) Math.max(1, ((item.progress.duration - item.progress.position) / 60).toInt()) else 0
    Box(
        modifier.width(350.dp).clip(RoundedCornerShape(10.dp)).background(KinoSurface)
            .border(if (focused) 2.dp else 1.dp, if (focused) KinoAccent else Color(0x1FFFFFFF), RoundedCornerShape(10.dp))
            .onFocusChanged { focused = it.isFocused; if (it.isFocused) onFocus() }.clickable { viewModel.resumeFromContinue(item.progress, item.media) },
    ) {
        Column {
            Box(Modifier.fillMaxWidth().height(174.dp).background(Color(0xFF292B30))) {
                AsyncImage(viewModel.imageUrl(item.media.backdropPath, "w780"), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alpha = .82f)
                Box(Modifier.align(Alignment.Center).size(48.dp).clip(CircleShape).background(Color(0xA608090B)).border(1.dp, Color.White, CircleShape), contentAlignment = Alignment.Center) {
                    Text("▶", color = Color.White, fontSize = 16.sp)
                }
                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(4.dp).background(Color(0xFF55575B))) {
                    Box(Modifier.fillMaxWidth(percent.toFloat()).fillMaxSize().background(KinoAccent))
                }
            }
            Column(Modifier.padding(horizontal = 16.dp, vertical = 13.dp)) {
                Text(item.media.displayTitle, color = KinoText, fontSize = 15.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(4.dp))
                Text(listOfNotNull(episode.takeIf { it.isNotBlank() }, if (minutesLeft > 0) "Осталось $minutesLeft мин" else null).joinToString(" · "), color = KinoMuted, fontSize = 11.sp)
                Spacer(Modifier.height(7.dp))
                Text("Смотреть дальше →", color = KinoAccentSoft, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun HomeCtaCard(viewModel: MainViewModel, focusRequester: FocusRequester? = null, onFocus: () -> Unit = {}) {
    var focused by remember { mutableStateOf(false) }
    Row(
        Modifier.padding(horizontal = 48.dp, vertical = 4.dp).fillMaxWidth().clip(RoundedCornerShape(9.dp)).background(Color(0xFF1E2024))
            .then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier)
            .border(if (focused) 2.dp else 1.dp, if (focused) KinoAccent else Color(0x1AFFFFFF), RoundedCornerShape(9.dp))
            .onFocusChanged { focused = it.isFocused; if (it.isFocused) onFocus() }.clickable { viewModel.openTab(MainTab.RECOMMENDATIONS) }
            .padding(horizontal = 24.dp, vertical = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.size(42.dp).clip(RoundedCornerShape(11.dp)).background(KinoAccent), contentAlignment = Alignment.Center) { Text("✦", color = Color.White, fontSize = 22.sp) }
        Column(Modifier.weight(1f)) {
            Text("ПЕРСОНАЛЬНЫЙ ПОДБОР", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.4.sp)
            Spacer(Modifier.height(4.dp))
            Text("Что посмотреть сегодня?", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
            Text("Опишите настроение — KinoLike предложит пять сильных вариантов", color = KinoMuted, fontSize = 12.sp)
        }
        Text("Подобрать →", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun GenreRow(genres: List<ru.kinolike.tv.data.Genre>, viewModel: MainViewModel, firstFocusRequester: FocusRequester? = null, onFocus: () -> Unit = {}) {
    Column(Modifier.padding(bottom = 30.dp)) {
        SectionHeading(null, "По настроению и жанру")
        Spacer(Modifier.height(12.dp))
        LazyRow(contentPadding = PaddingValues(horizontal = 48.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            rowItemsIndexed(genres.take(12), key = { _, genre -> genre.id }) { index, genre ->
                var focused by remember { mutableStateOf(false) }
                Box(
                    Modifier.clip(RoundedCornerShape(9.dp)).background(Color(0xFF24262B))
                        .then(if (index == 0 && firstFocusRequester != null) Modifier.focusRequester(firstFocusRequester) else Modifier)
                        .border(if (focused) 2.dp else 1.dp, if (focused) KinoAccent else Color(0xFF393B40), RoundedCornerShape(9.dp))
                        .onFocusChanged { focused = it.isFocused; if (it.isFocused) onFocus() }.clickable { viewModel.openCatalog("movie", "popular", genre.id.toString()) }
                        .padding(horizontal = 22.dp, vertical = 18.dp),
                ) {
                    Text(genre.name, color = KinoText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun PremieresScreen(state: ScreenState.Premieres, viewModel: MainViewModel) {
    BackHandler { viewModel.openTab(MainTab.HOME) }
    val contentFocus = remember { FocusRequester() }
    Box(Modifier.fillMaxSize()) {
        when {
            state.busy -> KinoLoading("Загружаем новинки…")
            state.rows.isEmpty() -> KinoErrorState("Новинки временно недоступны", state.error ?: "Нет данных", viewModel::retryPremieres, viewModel::backToHome)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 96.dp, bottom = 60.dp)) {
                item {
                    Column(Modifier.padding(horizontal = 48.dp)) {
                        Text("KINOLIKE", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
                        Spacer(Modifier.height(6.dp))
                        Text("Новинки и премьеры", color = Color.White, fontSize = 44.sp, fontWeight = FontWeight.ExtraBold)
                        Spacer(Modifier.height(10.dp))
                        Text("Фильмы и сериалы с подтверждёнными датами выхода. Дата премьеры не означает доступность видеопотока.", color = KinoMuted, fontSize = 14.sp, lineHeight = 21.sp, modifier = Modifier.widthIn(max = 760.dp))
                        Spacer(Modifier.height(28.dp))
                    }
                }
                rowItemsIndexed(state.rows, key = { _, row -> row.title }) { index, row ->
                    MovieRow(row.title, row.items, viewModel, firstFocusRequester = if (index == 0) contentFocus else null)
                }
            }
        }
        KinoTopBar(state.user, MainTab.PREMIERES, viewModel, onDown = { runCatching { contentFocus.requestFocus() } })
    }
}

@Composable
private fun CatalogScreen(state: ScreenState.Catalog, viewModel: MainViewModel) {
    val contentFocus = remember { FocusRequester() }
    val collections = if (state.mediaType == "tv") listOf("tv" to "Сериалы в тренде", "popular" to "Популярные") else listOf("popular" to "Популярное сейчас", "cinema" to "Сейчас в кино", "upcoming" to "Скоро выйдут", "top" to "Высокий рейтинг")
    Column(Modifier.fillMaxSize().padding(top = 96.dp)) {
        Column(Modifier.padding(horizontal = 48.dp)) {
            Text("НАЙДИТЕ СВОЁ КИНО", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
            Spacer(Modifier.height(5.dp))
            Text(state.title.ifBlank { if (state.mediaType == "tv") "Сериалы" else "Фильмы" }, color = Color.White, fontSize = 42.sp, fontWeight = FontWeight.ExtraBold)
            Spacer(Modifier.height(16.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                collections.forEach { (id, label) ->
                    TvFilterChip(label, state.collection == id && state.genre == null) {
                        viewModel.openCatalog(state.mediaType, id, null)
                    }
                }
            }
            Spacer(Modifier.height(18.dp))
        }
        when {
            state.busy -> KinoLoadingInline("Собираем подборку…")
            state.error != null && state.items.isEmpty() -> KinoErrorState("Не удалось загрузить подборку", state.error, viewModel::retryCatalog, viewModel::backToHome)
            state.items.isEmpty() -> Text("Пока нет фильмов", color = KinoMuted, fontSize = 16.sp, modifier = Modifier.padding(48.dp))
            else -> LazyVerticalGrid(
                columns = GridCells.Adaptive(170.dp),
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 48.dp, end = 48.dp, bottom = 60.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalArrangement = Arrangement.spacedBy(22.dp),
            ) {
                gridItemsIndexed(state.items, key = { _, item -> "${item.resolvedType()}:${item.id}" }) { index, item ->
                    PosterCard(
                        item,
                        viewModel.imageUrl(item.posterPath, "w342"),
                        modifier = if (index == 0) Modifier.focusRequester(contentFocus) else Modifier,
                    ) { viewModel.openDetails(item) }
                }
                if (state.page < state.totalPages) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.Center) {
                            KinoSecondaryButton(if (state.loadingMore) "Загружаем…" else "Показать ещё", enabled = !state.loadingMore) { viewModel.loadMoreCatalog() }
                        }
                    }
                }
            }
        }
    }
    Box(Modifier.fillMaxSize()) { KinoTopBar(state.user, if (state.mediaType == "tv") MainTab.SERIES else MainTab.MOVIES, viewModel, onDown = { runCatching { contentFocus.requestFocus() } }) }
}

@Composable
private fun SearchScreen(state: ScreenState.Search, viewModel: MainViewModel) {
    var query by remember(state.query) { mutableStateOf(state.query) }
    var type by remember(state.type) { mutableStateOf(state.type) }
    val contentFocus = remember { FocusRequester() }
    Column(Modifier.fillMaxSize().padding(top = 96.dp)) {
        Column(Modifier.padding(horizontal = 48.dp)) {
            Text("ОТКРОЙТЕ СВОЁ КИНО", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
            Spacer(Modifier.height(5.dp))
            Text("Поиск", color = Color.White, fontSize = 44.sp, fontWeight = FontWeight.ExtraBold)
            Spacer(Modifier.height(8.dp))
            Text("Фильмы, сериалы и люди, благодаря которым их хочется смотреть.", color = KinoMuted, fontSize = 14.sp)
            Spacer(Modifier.height(20.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TvTextField(query, { query = it }, "Название, имя или фраза…", modifier = Modifier.weight(1f).focusRequester(contentFocus), imeAction = ImeAction.Search, onDone = { viewModel.search(query, type) })
                KinoAccentButton(if (state.busy) "Ищем…" else "Найти", enabled = !state.busy) { viewModel.search(query, type) }
            }
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("multi" to "Все", "movie" to "Фильмы", "tv" to "Сериалы").forEach { (value, label) ->
                    TvFilterChip(label, type == value) {
                        type = value
                        if (query.trim().length >= 2) viewModel.search(query, value)
                    }
                }
            }
            Spacer(Modifier.height(18.dp))
        }
        when {
            state.busy -> KinoLoadingInline("Ищем совпадения…")
            state.error != null -> KinoErrorState("Не удалось выполнить поиск", state.error, viewModel::retrySearch, null)
            state.items.isEmpty() && state.query.length < 2 -> Text("Введите название фильма, сериала или имя актёра", color = KinoMuted, fontSize = 15.sp, modifier = Modifier.padding(48.dp))
            state.items.isEmpty() -> Text("Ничего не найдено. Попробуйте другую фразу.", color = KinoMuted, fontSize = 15.sp, modifier = Modifier.padding(48.dp))
            else -> LazyVerticalGrid(
                columns = GridCells.Adaptive(170.dp),
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 48.dp, end = 48.dp, bottom = 60.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalArrangement = Arrangement.spacedBy(22.dp),
            ) {
                gridItemsIndexed(state.items, key = { _, item -> "${item.resolvedType()}:${item.id}" }) { index, item ->
                    PosterCard(
                        item,
                        viewModel.imageUrl(item.posterPath, "w342"),
                        modifier = if (index == 0) Modifier.focusRequester(contentFocus) else Modifier,
                    ) { viewModel.openDetails(item) }
                }
            }
        }
    }
    Box(Modifier.fillMaxSize()) { KinoTopBar(state.user, MainTab.SEARCH, viewModel, onDown = { runCatching { contentFocus.requestFocus() } }) }
}

@Composable
private fun RecommendationsScreen(state: ScreenState.Recommendations, viewModel: MainViewModel) {
    var prompt by remember(state.prompt) { mutableStateOf(state.prompt) }
    var ratingTarget by remember { mutableStateOf<RecommendedItem?>(null) }
    val contentFocus = remember { FocusRequester() }
    Column(Modifier.fillMaxSize().padding(top = 96.dp)) {
        Column(Modifier.padding(horizontal = 48.dp)) {
            Text("KINOLIKE · AI-ПОДБОР", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
            Spacer(Modifier.height(5.dp))
            Text("Найдите кино под настроение", color = Color.White, fontSize = 40.sp, fontWeight = FontWeight.ExtraBold)
            Spacer(Modifier.height(8.dp))
            Text("Опишите, что хочется увидеть. Подбор сохранит ваши условия и покажет, почему подходит каждый результат.", color = KinoMuted, fontSize = 14.sp, lineHeight = 21.sp)
            Spacer(Modifier.height(18.dp))
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(KinoSurface).border(1.dp, Color(0xFF4A3D41), RoundedCornerShape(12.dp)).padding(18.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(Modifier.size(42.dp).clip(RoundedCornerShape(11.dp)).background(KinoAccent), contentAlignment = Alignment.Center) { Text("✦", color = Color.White, fontSize = 22.sp) }
                TvTextField(prompt, { prompt = it }, "Например, лёгкую романтическую комедию на вечер", modifier = Modifier.weight(1f).focusRequester(contentFocus), onDone = { viewModel.askRecommendations(prompt) })
                KinoAccentButton(if (state.asking) "Подбираем…" else "Подобрать", enabled = !state.asking) { viewModel.askRecommendations(prompt) }
            }
            if (!state.notice.isNullOrBlank()) {
                Spacer(Modifier.height(10.dp))
                Text(state.notice, color = KinoMuted, fontSize = 12.sp)
            }
            if (state.error != null) {
                Spacer(Modifier.height(10.dp))
                Text(state.error, color = Color(0xFFFFB1AB), fontSize = 13.sp)
            }
            Spacer(Modifier.height(20.dp))
        }
        when {
            state.busy -> KinoLoadingInline("Готовим персональную подборку…")
            state.items.isEmpty() -> Text("Подходящих тайтлов не найдено. Попробуйте изменить запрос или обновить подборку.", color = KinoMuted, fontSize = 15.sp, modifier = Modifier.padding(48.dp))
            else -> LazyVerticalGrid(
                columns = GridCells.Adaptive(210.dp),
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 48.dp, end = 48.dp, bottom = 60.dp),
                horizontalArrangement = Arrangement.spacedBy(15.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                gridItems(state.items, key = { "${it.media.resolvedType()}:${it.media.id}" }) { item ->
                    RecommendationCard(item, viewModel, onWatched = { ratingTarget = item })
                }
            }
        }
    }
    Box(Modifier.fillMaxSize()) { KinoTopBar(state.user, MainTab.RECOMMENDATIONS, viewModel, onDown = { runCatching { contentFocus.requestFocus() } }) }
    ratingTarget?.let { target ->
        TvRatingDialog(
            title = "Оценка ${if (target.media.resolvedType() == "tv") "сериала" else "фильма"}",
            subtitle = target.media.displayTitle,
            submitLabel = "Отметить просмотренным",
            onClose = { ratingTarget = null },
            onSubmit = { rating, notes ->
                viewModel.recommendationFeedback(target, "watched", rating = rating, notes = notes)
                ratingTarget = null
            },
        )
    }
}

@Composable
private fun RecommendationCard(item: RecommendedItem, viewModel: MainViewModel, onWatched: () -> Unit) {
    val media = item.media
    Column(
        Modifier.clip(RoundedCornerShape(10.dp)).background(KinoSurface).border(1.dp, Color(0xFF393B42), RoundedCornerShape(10.dp)).padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        var posterFocused by remember { mutableStateOf(false) }
        Box(
            Modifier.fillMaxWidth().height(255.dp).clip(RoundedCornerShape(8.dp)).background(Color(0xFF292B30))
                .border(if (posterFocused) 2.dp else 0.dp, if (posterFocused) KinoAccent else Color.Transparent, RoundedCornerShape(8.dp))
                .onFocusChanged { posterFocused = it.isFocused }
                .clickable { viewModel.openDetails(media) },
        ) {
            AsyncImage(viewModel.imageUrl(media.posterPath, "w342"), media.displayTitle, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        Text(media.displayTitle, color = KinoText, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text("${media.year.ifBlank { "—" }} · ${if (media.resolvedType() == "tv") "сериал" else "фильм"}", color = KinoMuted, fontSize = 11.sp)
        Text(item.reason.ifBlank { "Рекомендуем посмотреть" }, color = KinoMuted, fontSize = 11.sp, lineHeight = 15.sp, maxLines = 3, overflow = TextOverflow.Ellipsis, minLines = 3)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            SmallAction("Хочу") { viewModel.recommendationFeedback(item, "want_to_watch") }
            SmallAction("Смотрел") { onWatched() }
            SmallAction("Не интересно") { viewModel.recommendationFeedback(item, "not_interested") }
            SmallAction("Скрыть") { viewModel.recommendationFeedback(item, "hide") }
        }
    }
}

@Composable
private fun ListsScreen(state: ScreenState.Lists, viewModel: MainViewModel) {
    var ratingTarget by remember { mutableStateOf<ListItemDto?>(null) }
    val scope = rememberCoroutineScope()
    val contentFocus = remember { FocusRequester() }
    val isWatched = state.status == "watched"
    BackHandler { viewModel.openTab(MainTab.PROFILE) }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().padding(top = 96.dp)) {
            Column(Modifier.padding(horizontal = 48.dp)) {
                Text("ВАША КОЛЛЕКЦИЯ · KINOLIKE", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
                Spacer(Modifier.height(5.dp))
                Text(if (isWatched) "Просмотрено" else "Хочу посмотреть", color = Color.White, fontSize = 42.sp, fontWeight = FontWeight.ExtraBold)
                Spacer(Modifier.height(8.dp))
                Text(if (isWatched) "Истории, которые вы уже посмотрели. Оценки и заметки всегда под рукой." else "Сохранённые фильмы и сериалы для следующего вечера.", color = KinoMuted, fontSize = 14.sp)
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TvFilterChip("Хочу посмотреть", !isWatched) { viewModel.openList("want_to_watch") }
                    TvFilterChip("Просмотрено", isWatched) { viewModel.openList("watched") }
                    TvFilterChip("← Профиль", false) { viewModel.openTab(MainTab.PROFILE) }
                }
                Spacer(Modifier.height(18.dp))
            }
            when {
                state.busy -> KinoLoadingInline("Загружаем список…")
                state.error != null -> KinoErrorState("Не удалось загрузить список", state.error, viewModel::retryList, { viewModel.openTab(MainTab.PROFILE) })
                state.items.isEmpty() -> Text(if (isWatched) "Пока ничего не просмотрено" else "Список пока пуст", color = KinoMuted, fontSize = 16.sp, modifier = Modifier.padding(48.dp))
                else -> LazyVerticalGrid(
                    columns = GridCells.Adaptive(180.dp),
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = 48.dp, end = 48.dp, bottom = 60.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalArrangement = Arrangement.spacedBy(20.dp),
                ) {
                    gridItemsIndexed(state.items, key = { _, dto -> dto.id }) { index, dto ->
                        ListCard(dto, viewModel, isWatched, modifier = if (index == 0) Modifier.focusRequester(contentFocus) else Modifier, onWatched = { ratingTarget = dto }, onRemove = {
                            scope.launch { runCatching { viewModel.removeListItem(dto.id) } }
                        })
                    }
                }
            }
        }
        KinoTopBar(state.user, if (isWatched) MainTab.WATCHED else MainTab.WANT, viewModel, onDown = { runCatching { contentFocus.requestFocus() } })
    }
    ratingTarget?.let { target ->
        TvRatingDialog(
            title = "Оценка ${if (target.mediaType == "tv") "сериала" else "фильма"}",
            subtitle = target.toMediaItem().displayTitle,
            submitLabel = "Отметить просмотренным",
            onClose = { ratingTarget = null },
            onSubmit = { rating, notes ->
                viewModel.markListWatched(target.id, rating, notes)
                ratingTarget = null
            },
        )
    }
}

@Composable
private fun ListCard(dto: ListItemDto, viewModel: MainViewModel, isWatched: Boolean, modifier: Modifier = Modifier, onWatched: () -> Unit, onRemove: () -> Unit) {
    val media = dto.toMediaItem()
    Column(
        modifier.clip(RoundedCornerShape(10.dp)).background(KinoSurface).border(1.dp, Color(0xFF393B42), RoundedCornerShape(10.dp)).padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        var posterFocused by remember { mutableStateOf(false) }
        Box(
            Modifier.fillMaxWidth().height(255.dp).clip(RoundedCornerShape(8.dp)).background(Color(0xFF292B30))
                .border(if (posterFocused) 2.dp else 0.dp, if (posterFocused) KinoAccent else Color.Transparent, RoundedCornerShape(8.dp))
                .onFocusChanged { posterFocused = it.isFocused }
                .clickable { viewModel.openDetails(media) },
        ) {
            AsyncImage(viewModel.imageUrl(media.posterPath, "w342"), media.displayTitle, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        Text(media.displayTitle, color = KinoText, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis, minLines = 2)
        Text("${media.year.ifBlank { "—" }} · ${if (media.mediaType == "tv") "сериал" else "фильм"}", color = KinoMuted, fontSize = 11.sp)
        if (isWatched) {
            Text(if (dto.rating != null) "★ ${dto.rating}/10" else "Без оценки", color = KinoGold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            if (!dto.notes.isNullOrBlank()) Text(dto.notes, color = KinoMuted, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (!isWatched) SmallAction("Просмотрено") { onWatched() }
            SmallAction("Удалить") { onRemove() }
        }
    }
}

@Composable
private fun ProfileScreen(state: ScreenState.Profile, viewModel: MainViewModel) {
    BackHandler { viewModel.openTab(MainTab.HOME) }
    val contentFocus = remember { FocusRequester() }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 96.dp, bottom = 60.dp)) {
            item {
                Column(Modifier.padding(horizontal = 48.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                        Box(Modifier.size(96.dp).clip(RoundedCornerShape(22.dp)).background(Brush.linearGradient(listOf(Color(0xFFBE5B56), Color(0xFF272A36)))), contentAlignment = Alignment.Center) {
                            Text(state.user.username.take(1).uppercase().ifBlank { "?" }, color = Color.White, fontSize = 42.sp, fontWeight = FontWeight.ExtraBold)
                        }
                        Column {
                            Text("ВАШЕ ПРОСТРАНСТВО · KINOLIKE", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
                            Spacer(Modifier.height(5.dp))
                            Text(state.user.username, color = Color.White, fontSize = 42.sp, fontWeight = FontWeight.ExtraBold)
                            Spacer(Modifier.height(4.dp))
                            Text(state.user.email, color = KinoMuted, fontSize = 13.sp)
                        }
                    }
                    Spacer(Modifier.height(28.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        StatCard("Фильмов", state.stats?.movies ?: 0)
                        StatCard("Сериалов", state.stats?.tv ?: 0)
                        StatCard("Средняя оценка", (state.stats?.avgRating ?: 0.0).let { if (it > 0) "%.1f".format(it) else "—" })
                    }
                    Spacer(Modifier.height(26.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        KinoPrimaryButton("Хочу посмотреть", modifier = Modifier.focusRequester(contentFocus)) { viewModel.openList("want_to_watch") }
                        KinoPrimaryButton("Просмотрено") { viewModel.openList("watched") }
                        KinoSecondaryButton("Обновить") { viewModel.retryProfile() }
                    }
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        KinoSecondaryButton("Сменить сервер") { viewModel.changeServer() }
                        KinoSecondaryButton("Выйти") { viewModel.logout() }
                    }
                    if (state.error != null) {
                        Spacer(Modifier.height(12.dp))
                        Text(state.error, color = Color(0xFFFFB1AB), fontSize = 13.sp)
                    }
                }
            }
        }
        KinoTopBar(state.user, MainTab.PROFILE, viewModel, onDown = { runCatching { contentFocus.requestFocus() } })
    }
}

@Composable
private fun StatCard(label: String, value: Any) {
    Column(
        Modifier.width(180.dp).clip(RoundedCornerShape(8.dp)).background(KinoSurfaceElevated).border(1.dp, Color(0xFF45464B), RoundedCornerShape(8.dp)).padding(horizontal = 18.dp, vertical = 16.dp),
    ) {
        Text(value.toString(), color = Color.White, fontSize = 32.sp, fontWeight = FontWeight.ExtraBold)
        Spacer(Modifier.height(4.dp))
        Text(label, color = KinoMuted, fontSize = 12.sp)
    }
}

@Composable
private fun DetailsScreen(state: ScreenState.Details, viewModel: MainViewModel) {
    val media = state.item ?: state.initial
    var showRating by remember(media.id, media.resolvedType()) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val contentFocus = remember { FocusRequester() }
    BackHandler { viewModel.backToHome() }
    Box(Modifier.fillMaxSize()) {
        when {
            state.item == null && state.busy -> KinoLoading("Загружаем информацию…")
            state.item == null && state.error != null -> KinoErrorState("Не удалось загрузить информацию", state.error, viewModel::retryDetails, viewModel::backToHome)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 60.dp)) {
                item { DetailsHero(state, media, viewModel, scope, contentFocus) }
                item {
                    Column(Modifier.padding(horizontal = 48.dp)) {
                        Spacer(Modifier.height(6.dp))
                        DetailsIntro(media)
                        Spacer(Modifier.height(22.dp))
                        CollectionPanel(state, media, viewModel, scope, onRate = { showRating = true })
                        if (state.listItem?.status == "watched" && state.listItem?.rating != null) {
                            Spacer(Modifier.height(16.dp))
                            RatingSummary(state.listItem!!, onEdit = { showRating = true })
                        }
                    }
                }
                if (media.resolvedType() == "tv" && media.seasons.isNotEmpty()) {
                    item {
                        Column(Modifier.padding(top = 26.dp)) {
                            SectionHeading("СЕЗОНЫ", "Выберите сезон")
                            Spacer(Modifier.height(12.dp))
                            LazyRow(contentPadding = PaddingValues(horizontal = 48.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                rowItems(media.seasons.filter { it.seasonNumber > 0 }, key = { it.id }) { season ->
                                    SeasonCard(season.name, "${season.episodeCount} серий") { viewModel.openEpisodes(media, season.seasonNumber) }
                                }
                            }
                        }
                    }
                }
                val cast = media.credits?.cast.orEmpty().take(16)
                if (cast.isNotEmpty()) {
                    item {
                        Column(Modifier.padding(top = 26.dp)) {
                            SectionHeading("ЛЮДИ В КАДРЕ", "Актёрский состав")
                            Spacer(Modifier.height(12.dp))
                            LazyRow(contentPadding = PaddingValues(horizontal = 48.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                rowItems(cast, key = { it.id }) { person ->
                                    ActorCard(person, viewModel.imageUrl(person.profilePath, "w185"))
                                }
                            }
                        }
                    }
                }
                if (state.similar.isNotEmpty()) {
                    item {
                        Spacer(Modifier.height(10.dp))
                        MovieRow(if (media.resolvedType() == "tv") "Похожие сериалы" else "Похожие фильмы", state.similar, viewModel, kicker = "ДЛЯ СЛЕДУЮЩЕГО ВЕЧЕРА")
                    }
                }
            }
        }
        if (state.item != null) KinoTopBar(state.user, null, viewModel, onDown = { runCatching { contentFocus.requestFocus() } })
    }
    if (showRating) {
        TvRatingDialog(
            title = "Оценка ${if (media.resolvedType() == "tv") "сериала" else "фильма"}",
            subtitle = media.displayTitle,
            initialRating = state.listItem?.rating ?: 0,
            initialNotes = state.listItem?.notes.orEmpty(),
            onClose = { showRating = false },
            onSubmit = { rating, notes ->
                viewModel.saveDetailsWatched(media, rating, notes)
                showRating = false
            },
        )
    }
}

@Composable
private fun DetailsHero(state: ScreenState.Details, media: MediaItem, viewModel: MainViewModel, scope: kotlinx.coroutines.CoroutineScope, contentFocus: FocusRequester) {
    Box(Modifier.fillMaxWidth().height(600.dp).background(Color(0xFF141518))) {
        AsyncImage(viewModel.imageUrl(media.backdropPath, "w1280"), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(listOf(Color(0xF2090A0C), Color(0xB3090A0C), Color(0x26090A0C)))))
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Transparent, Color(0x22090A0C), KinoBackground))))
        Column(Modifier.align(Alignment.BottomStart).padding(start = 48.dp, end = 48.dp, bottom = 42.dp).fillMaxWidth(.68f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.size(27.dp).clip(RoundedCornerShape(8.dp, 8.dp, 8.dp, 2.dp)).background(KinoAccent), contentAlignment = Alignment.Center) {
                    Text("K", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.ExtraBold)
                }
                Text("${if (media.resolvedType() == "tv") "СЕРИАЛ" else "ФИЛЬМ"} • KINOLIKE", color = Color(0xFFE6E6E8), fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.5.sp)
            }
            Spacer(Modifier.height(12.dp))
            Text(media.displayTitle, color = Color.White, fontSize = 48.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 51.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val original = media.originalTitle ?: media.originalName
            if (!original.isNullOrBlank() && original != media.displayTitle) {
                Spacer(Modifier.height(5.dp))
                Text(original, color = Color(0xFFD0D0D3), fontSize = 13.sp)
            }
            Spacer(Modifier.height(14.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (media.year.isNotBlank()) Text(media.year, color = Color(0xFFEDEDEE), fontSize = 13.sp, fontWeight = FontWeight.Bold)
                if (media.runtime != null && media.resolvedType() == "movie") Text("${media.runtime} мин", color = Color(0xFFEDEDEE), fontSize = 13.sp, fontWeight = FontWeight.Bold)
                if (media.numberOfSeasons != null && media.resolvedType() == "tv") Text("${media.numberOfSeasons} сез.", color = Color(0xFFEDEDEE), fontSize = 13.sp, fontWeight = FontWeight.Bold)
                if (media.voteAverage > 0) Text("★ %.1f TMDB".format(media.voteAverage), color = KinoGold, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                if (media.imdbRating != null && media.imdbRating > 0) Text("★ %.1f IMDb".format(media.imdbRating), color = KinoGold, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            }
            if (media.genres.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    media.genres.take(5).forEach { genre ->
                        Box(Modifier.clip(RoundedCornerShape(5.dp)).background(Color(0x591B1C20)).border(1.dp, Color(0x3BFFFFFF), RoundedCornerShape(5.dp)).padding(horizontal = 9.dp, vertical = 5.dp)) {
                            Text(genre.name, color = Color(0xFFE4E4E6), fontSize = 11.sp)
                        }
                    }
                }
            }
            if (!media.overview.isNullOrBlank()) {
                Spacer(Modifier.height(14.dp))
                Text(media.overview, color = Color(0xFFD0D1D5), fontSize = 14.sp, lineHeight = 22.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(18.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                KinoPrimaryButton(if (media.resolvedType() == "tv") "Смотреть сериал" else "Смотреть", enabled = !state.busy, modifier = Modifier.focusRequester(contentFocus)) {
                    if (media.resolvedType() == "tv") {
                        val season = media.seasons.map { it.seasonNumber }.filter { it > 0 }.minOrNull() ?: 1
                        viewModel.openEpisodes(media, season)
                    } else {
                        viewModel.startMovie(media)
                    }
                }
                KinoSecondaryButton(if (state.listItem?.status == "want_to_watch") "В избранном" else "В избранное", enabled = !state.busy) {
                    scope.launch { runCatching { viewModel.setDetailsStatus(media, "want_to_watch") } }
                }
                KinoSecondaryButton("← Назад") { viewModel.backToHome() }
            }
            if (state.busy) {
                Spacer(Modifier.height(10.dp))
                Text("Загружаем полную информацию…", color = KinoMuted, fontSize = 12.sp)
            }
            if (state.playbackError != null) {
                Spacer(Modifier.height(10.dp))
                Text(state.playbackError, color = Color(0xFFFFB1AB), fontSize = 13.sp)
            }
        }
    }
}

@Composable
private fun DetailsIntro(media: MediaItem) {
    Column(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        Text("О ПРОИЗВЕДЕНИИ", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.8.sp)
        Spacer(Modifier.height(6.dp))
        Text(if (media.resolvedType() == "tv") "История продолжается" else "О фильме", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(10.dp))
        Text(media.overview?.takeIf { it.isNotBlank() } ?: "Описание пока недоступно.", color = Color(0xFFC5C6CA), fontSize = 14.sp, lineHeight = 24.sp, modifier = Modifier.widthIn(max = 900.dp))
    }
}

@Composable
private fun CollectionPanel(state: ScreenState.Details, media: MediaItem, viewModel: MainViewModel, scope: kotlinx.coroutines.CoroutineScope, onRate: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(KinoSurface).border(1.dp, Color(0xFF35363C), RoundedCornerShape(10.dp)).padding(horizontal = 22.dp, vertical = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column {
            Text("ВАША КОЛЛЕКЦИЯ", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
            Spacer(Modifier.height(5.dp))
            Text("Статус ${if (media.resolvedType() == "tv") "сериала" else "фильма"}", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            StatusButton("Хочу посмотреть", state.listItem?.status == "want_to_watch") {
                scope.launch { runCatching { viewModel.setDetailsStatus(media, "want_to_watch") } }
            }
            StatusButton("Просмотрено", state.listItem?.status == "watched") { onRate() }
            StatusButton("Не интересно", state.listItem?.status == "not_interested") {
                scope.launch { runCatching { viewModel.setDetailsStatus(media, "not_interested") } }
            }
        }
    }
}

@Composable
private fun StatusButton(label: String, active: Boolean, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Box(
        Modifier.clip(RoundedCornerShape(7.dp))
            .background(if (active) Color(0xFF743936) else Color(0xFF303136))
            .border(if (focused) 2.dp else 1.dp, if (focused || active) KinoAccent else Color(0xFF4A4B51), RoundedCornerShape(7.dp))
            .onFocusChanged { focused = it.isFocused }.clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        Text(label, color = Color(0xFFE9E9EA), fontSize = 13.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun RatingSummary(item: ListItemDto, onEdit: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Color(0xFF1C1D21)).border(1.dp, Color(0xFF35363C), RoundedCornerShape(10.dp)).padding(horizontal = 22.dp, vertical = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(Modifier.weight(1f)) {
            Text("ВАША ОЦЕНКА", color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
            Spacer(Modifier.height(5.dp))
            Text("★ ${item.rating}/10", color = KinoGold, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold)
            if (!item.notes.isNullOrBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(item.notes, color = KinoMuted, fontSize = 12.sp, lineHeight = 18.sp)
            }
        }
        KinoSecondaryButton("Изменить оценку", onClick = onEdit)
    }
}

@Composable
private fun SeasonCard(title: String, subtitle: String, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Box(
        Modifier.clip(RoundedCornerShape(12.dp)).background(if (focused) Color(0xFF202838) else KinoSurface)
            .border(if (focused) 2.dp else 1.dp, if (focused) KinoAccent else Color(0xFF35363C), RoundedCornerShape(12.dp))
            .onFocusChanged { focused = it.isFocused }.clickable(onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp),
    ) {
        Column {
            Text(title, color = KinoText, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            Text(subtitle, color = KinoMuted, fontSize = 13.sp)
        }
    }
}

@Composable
private fun ActorCard(person: ru.kinolike.tv.data.CastMember, imageUrl: String?) {
    Column(Modifier.width(126.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.width(126.dp).height(164.dp).clip(RoundedCornerShape(8.dp)).background(Color(0xFF292A30)), contentAlignment = Alignment.Center) {
            if (!imageUrl.isNullOrBlank()) AsyncImage(imageUrl, person.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else Text(person.name.take(1), color = KinoMuted, fontSize = 28.sp)
        }
        Text(person.name, color = KinoText, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (!person.character.isNullOrBlank()) Text(person.character, color = KinoMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun TvFilterChip(label: String, selected: Boolean, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Box(
        Modifier.clip(RoundedCornerShape(6.dp)).background(if (selected) Color(0xFF963F3B) else Color(0xFF26272C))
            .border(if (focused) 2.dp else 1.dp, if (focused || selected) KinoAccent else Color(0xFF484A50), RoundedCornerShape(6.dp))
            .onFocusChanged { focused = it.isFocused }.clickable(onClick = onClick)
            .padding(horizontal = 15.dp, vertical = 10.dp),
    ) {
        Text(label, color = if (selected) Color.White else Color(0xFFC9CBD0), fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun SmallAction(label: String, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Box(
        Modifier.clip(RoundedCornerShape(6.dp)).background(if (focused) Color(0xFF79413E) else Color(0xFF303138))
            .border(if (focused) 1.dp else 0.dp, if (focused) KinoAccent else Color.Transparent, RoundedCornerShape(6.dp))
            .onFocusChanged { focused = it.isFocused }.clickable(onClick = onClick)
            .padding(horizontal = 9.dp, vertical = 7.dp),
    ) {
        Text(label, color = Color(0xFFDADBE0), fontSize = 10.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun KinoLoadingInline(message: String) {
    Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
        Text(message, color = KinoMuted, fontSize = 16.sp)
    }
}

