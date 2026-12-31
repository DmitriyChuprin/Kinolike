package ru.kinolike.tv.ui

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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import ru.kinolike.tv.data.MediaItem
import ru.kinolike.tv.data.RecommendedItem
import ru.kinolike.tv.data.User

@Composable
fun KinoTopBar(
    user: User,
    activeTab: MainTab?,
    viewModel: MainViewModel,
    focusRequester: FocusRequester? = null,
    onFocus: () -> Unit = {},
    onDown: (() -> Unit)? = null,
) {
    val internalFocus = remember { FocusRequester() }
    val initialFocus = focusRequester ?: internalFocus
    LaunchedEffect(activeTab) {
        delay(120)
        runCatching { initialFocus.requestFocus() }
    }
    Row(
        Modifier.fillMaxWidth().height(76.dp)
            .background(Brush.verticalGradient(listOf(Color(0xF20C0D10), Color(0xB30C0D10), Color.Transparent)))
            .onPreviewKeyEvent { event ->
                if (onDown != null && event.type == KeyEventType.KeyDown && event.key == Key.DirectionDown) {
                    onDown()
                    true
                } else false
            }
            .padding(horizontal = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(26.dp),
    ) {
        BrandMark(onFocus = onFocus) { viewModel.openTab(MainTab.HOME) }
        Row(horizontalArrangement = Arrangement.spacedBy(22.dp), verticalAlignment = Alignment.CenterVertically) {
            listOf(
                MainTab.HOME to "Главная",
                MainTab.PREMIERES to "Новинки",
                MainTab.MOVIES to "Фильмы",
                MainTab.SERIES to "Сериалы",
                MainTab.RECOMMENDATIONS to "Для вас",
            ).forEachIndexed { index, (tab, label) ->
                TopNavItem(
                    label = label,
                    active = activeTab == tab,
                    modifier = if (index == 0) Modifier.focusRequester(initialFocus) else Modifier,
                    onFocus = onFocus,
                    onClick = { viewModel.openTab(tab) },
                )
            }
        }
        Spacer(Modifier.weight(1f))
        var searchFocused by remember { mutableStateOf(false) }
        Box(
            Modifier.width(250.dp).height(40.dp).clip(RoundedCornerShape(10.dp))
                .background(if (searchFocused) Color(0xD92A2325) else Color(0x6B0B0C0F))
                .border(if (searchFocused) 2.dp else 1.dp, if (searchFocused) KinoAccent else Color(0x33FFFFFF), RoundedCornerShape(10.dp))
                .onFocusChanged { searchFocused = it.isFocused; if (it.isFocused) onFocus() }
                .clickable { viewModel.openTab(MainTab.SEARCH) }.padding(horizontal = 14.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            Text("Поиск фильмов, сериалов…", color = if (searchFocused) Color.White else KinoMuted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        var profileFocused by remember { mutableStateOf(false) }
        Row(
            Modifier.height(40.dp).clip(RoundedCornerShape(20.dp))
                .background(if (profileFocused) Color(0xD92A2325) else Color(0x6B0B0C0F))
                .border(if (profileFocused) 2.dp else 1.dp, if (profileFocused) KinoAccent else Color(0x33FFFFFF), RoundedCornerShape(20.dp))
                .onFocusChanged { profileFocused = it.isFocused; if (it.isFocused) onFocus() }
                .clickable { viewModel.openTab(MainTab.PROFILE) }.padding(start = 5.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.size(30.dp).clip(CircleShape).background(KinoAccent), contentAlignment = Alignment.Center) {
                Text(user.username.take(1).uppercase().ifBlank { "?" }, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            }
            Text(user.username, color = KinoText, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
fun BrandMark(onFocus: () -> Unit = {}, onClick: () -> Unit = {}) {
    var focused by remember { mutableStateOf(false) }
    Row(
        Modifier.onFocusChanged { focused = it.isFocused; if (it.isFocused) onFocus() }
            .border(if (focused) 1.dp else 0.dp, if (focused) KinoAccent else Color.Transparent, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Box(Modifier.size(31.dp).clip(RoundedCornerShape(9.dp, 9.dp, 9.dp, 3.dp)).background(KinoAccent), contentAlignment = Alignment.Center) {
            Text("K", color = Color.White, fontSize = 21.sp, fontWeight = FontWeight.ExtraBold)
        }
        Text("KinoLike", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold)
    }
}

@Composable
private fun TopNavItem(label: String, active: Boolean, modifier: Modifier = Modifier, onFocus: () -> Unit = {}, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Box(
        modifier.clip(RoundedCornerShape(6.dp))
            .background(if (focused) Color(0x33E4524D) else Color.Transparent)
            .border(if (focused) 1.dp else 0.dp, if (focused) KinoAccent else Color.Transparent, RoundedCornerShape(6.dp))
            .onFocusChanged { focused = it.isFocused; if (it.isFocused) onFocus() }
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 8.dp),
    ) {
        Text(label, color = if (active || focused) Color.White else Color(0xFFCED0D5), fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun SectionHeading(kicker: String? = null, title: String, action: String? = null, onAction: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 48.dp),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column {
            if (!kicker.isNullOrBlank()) Text(kicker, color = KinoAccentSoft, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.6.sp)
            Text(title, color = Color(0xFFFAFAFA), fontSize = 24.sp, fontWeight = FontWeight.Bold)
        }
        if (action != null && onAction != null) {
            var focused by remember { mutableStateOf(false) }
            Box(
                Modifier.onFocusChanged { focused = it.isFocused }
                    .border(if (focused) 1.dp else 0.dp, if (focused) KinoAccent else Color.Transparent, RoundedCornerShape(6.dp))
                    .clickable(onClick = onAction).padding(6.dp),
            ) {
                Text(action, color = if (focused) Color.White else KinoMuted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
fun MovieRow(title: String, items: List<MediaItem>, viewModel: MainViewModel, kicker: String? = null, action: String? = null, actionTab: MainTab? = null, firstFocusRequester: FocusRequester? = null, onFocus: () -> Unit = {}) {
    if (items.isEmpty()) return
    Column(Modifier.padding(bottom = 26.dp)) {
        SectionHeading(kicker, title, action, actionTab?.let { tab -> { viewModel.openTab(tab) } })
        Spacer(Modifier.height(12.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 48.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            itemsIndexed(items, key = { _, item -> "${item.resolvedType()}:${item.id}" }) { index, item ->
                PosterCard(
                    item,
                    viewModel.imageUrl(item.posterPath, "w342"),
                    modifier = if (index == 0 && firstFocusRequester != null) Modifier.focusRequester(firstFocusRequester) else Modifier,
                    onFocus = onFocus,
                ) { viewModel.openDetails(item) }
            }
        }
    }
}

@Composable
fun RecommendedRow(title: String, items: List<RecommendedItem>, viewModel: MainViewModel, firstFocusRequester: FocusRequester? = null, onFocus: () -> Unit = {}) {
    if (items.isEmpty()) return
    Column(Modifier.padding(bottom = 26.dp)) {
        SectionHeading("ПЕРСОНАЛЬНАЯ ПОДБОРКА", title, "Смотреть все", { viewModel.openTab(MainTab.RECOMMENDATIONS) })
        Spacer(Modifier.height(12.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 48.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            itemsIndexed(items, key = { _, item -> "${item.media.resolvedType()}:${item.media.id}" }) { index, item ->
                PosterCard(
                    item.media,
                    viewModel.imageUrl(item.media.posterPath, "w342"),
                    footer = item.reason.takeIf { it.isNotBlank() },
                    modifier = if (index == 0 && firstFocusRequester != null) Modifier.focusRequester(firstFocusRequester) else Modifier,
                    onFocus = onFocus,
                ) { viewModel.openDetails(item.media) }
            }
        }
    }
}

@Composable
fun PosterCard(item: MediaItem, posterUrl: String?, footer: String? = null, modifier: Modifier = Modifier, onFocus: () -> Unit = {}, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Column(
        modifier.width(170.dp)
            .onFocusChanged { focused = it.isFocused; if (it.isFocused) onFocus() }
            .clickable(onClick = onClick)
            .padding(2.dp),
    ) {
        Box(
            Modifier.width(166.dp).height(249.dp).clip(RoundedCornerShape(9.dp)).background(Color(0xFF292B30))
                .border(if (focused) 3.dp else 0.dp, if (focused) KinoAccent else Color.Transparent, RoundedCornerShape(9.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (!posterUrl.isNullOrBlank()) {
                AsyncImage(posterUrl, item.displayTitle, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            } else {
                Text("Нет постера", color = KinoMuted, fontSize = 13.sp)
            }
        }
        Spacer(Modifier.height(9.dp))
        Text(item.displayTitle, color = KinoText, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 17.sp)
        Spacer(Modifier.height(3.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (item.year.isNotBlank()) Text(item.year, color = KinoMuted, fontSize = 11.sp)
            if (item.voteAverage > 0) Text("★ %.1f".format(item.voteAverage), color = KinoAccent, fontSize = 11.sp, fontWeight = FontWeight.Bold)
        }
        if (!footer.isNullOrBlank()) {
            Spacer(Modifier.height(3.dp))
            Text(footer, color = KinoMuted, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 14.sp)
        }
    }
}

@Composable
fun KinoPrimaryButton(label: String, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Button(modifier = modifier, onClick = onClick, enabled = enabled, colors = ButtonDefaults.colors(containerColor = Color(0xFFF5F5F6), contentColor = Color(0xFF111111), disabledContainerColor = Color(0xFF6F7177), disabledContentColor = Color(0xFFD0D0D0))) {
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold)
    }
}

@Composable
fun KinoSecondaryButton(label: String, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Button(modifier = modifier, onClick = onClick, enabled = enabled, colors = ButtonDefaults.colors(containerColor = Color(0xB34C4F55), contentColor = Color.White, disabledContainerColor = Color(0xFF33353A), disabledContentColor = KinoMuted)) {
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold)
    }
}

@Composable
fun KinoAccentButton(label: String, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Button(modifier = modifier, onClick = onClick, enabled = enabled, colors = ButtonDefaults.colors(containerColor = KinoAccent, contentColor = Color.White, disabledContainerColor = Color(0xFF6A3534), disabledContentColor = Color(0xFFE0B0AD))) {
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold)
    }
}

@Composable
fun TvTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    keyboardType: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Done,
    onDone: () -> Unit = {},
) {
    var focused by remember { mutableStateOf(false) }
    val focusManager = LocalFocusManager.current
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = TextStyle(color = KinoText, fontSize = 16.sp, fontWeight = FontWeight.Medium),
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType, imeAction = imeAction),
        keyboardActions = KeyboardActions(onDone = { focusManager.clearFocus(); onDone() }),
        modifier = modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused }
            .clip(RoundedCornerShape(8.dp)).background(Color(0xFF23252A))
            .border(if (focused) 2.dp else 1.dp, if (focused) KinoAccent else Color(0xFF55575E), RoundedCornerShape(8.dp))
            .padding(horizontal = 14.dp, vertical = 13.dp),
        decorationBox = { field ->
            Box {
                if (value.isEmpty()) Text(placeholder, color = KinoFaint, fontSize = 15.sp)
                field()
            }
        },
    )
}

@Composable
fun KinoLoading(message: String = "Загружаем…") {
    Column(
        Modifier.fillMaxSize().background(KinoBackground),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        BrandMark()
        Spacer(Modifier.height(18.dp))
        Text(message, color = KinoMuted, fontSize = 16.sp)
    }
}

@Composable
fun KinoErrorState(title: String, message: String, onRetry: () -> Unit, onBack: (() -> Unit)? = null) {
    Box(Modifier.fillMaxSize().background(KinoBackground), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 760.dp).clip(RoundedCornerShape(14.dp))
                .background(KinoSurface).border(1.dp, KinoBorder, RoundedCornerShape(14.dp)).padding(36.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(title, color = KinoText, fontSize = 26.sp, fontWeight = FontWeight.ExtraBold)
            Spacer(Modifier.height(10.dp))
            Text(message, color = KinoMuted, fontSize = 15.sp, lineHeight = 22.sp)
            Spacer(Modifier.height(20.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                KinoAccentButton("Повторить", onClick = onRetry)
                if (onBack != null) KinoSecondaryButton("Назад", onClick = onBack)
            }
        }
    }
}

@Composable
fun TvRatingDialog(
    title: String,
    subtitle: String? = null,
    initialRating: Int = 0,
    initialNotes: String = "",
    submitLabel: String = "Сохранить оценку",
    onClose: () -> Unit,
    onSubmit: suspend (Int, String) -> Unit,
) {
    var rating by remember { mutableStateOf(initialRating) }
    var notes by remember { mutableStateOf(initialNotes) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Box(Modifier.fillMaxSize().background(Color(0xC2000000)), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 620.dp).clip(RoundedCornerShape(13.dp))
                .background(Color(0xFF1A1B1F)).border(1.dp, Color(0xFF3B3D43), RoundedCornerShape(13.dp)).padding(30.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Column {
                Text(title, color = Color.White, fontSize = 27.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 31.sp)
                if (!subtitle.isNullOrBlank()) {
                    Spacer(Modifier.height(7.dp))
                    Text(subtitle, color = KinoAccentSoft, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                }
            }
            Text("Ваша оценка", color = KinoMuted, fontSize = 12.sp)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (1..10).forEach { number ->
                    var focused by remember { mutableStateOf(false) }
                    Box(
                        Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(7.dp))
                            .background(when { number == rating -> KinoAccent; number < rating -> Color(0xFF743936); else -> Color(0xFF25262B) })
                            .border(if (focused) 2.dp else 1.dp, if (focused) Color.White else if (number <= rating) KinoAccent else Color(0xFF4A4C52), RoundedCornerShape(7.dp))
                            .onFocusChanged { focused = it.isFocused }
                            .clickable(enabled = !busy) { rating = number },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(number.toString(), color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold)
                    }
                }
            }
            Text(if (rating > 0) "$rating / 10" else "Выберите оценку от 1 до 10", color = if (rating > 0) Color.White else KinoMuted, fontSize = 12.sp)
            TvTextField(value = notes, onValueChange = { notes = it }, placeholder = "Заметка / отзыв (необязательно)", modifier = Modifier.fillMaxWidth())
            if (error != null) Text(error ?: "", color = Color(0xFFFFB1AB), fontSize = 12.sp)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                KinoSecondaryButton("Отмена", enabled = !busy, onClick = onClose)
                Spacer(Modifier.width(10.dp))
                KinoAccentButton(if (busy) "Сохраняем…" else submitLabel, enabled = rating > 0 && !busy, onClick = {
                    if (rating <= 0 || busy) return@KinoAccentButton
                    busy = true; error = null
                    scope.launch {
                        try { onSubmit(rating, notes) } catch (cause: Throwable) { error = cause.message ?: "Не удалось сохранить оценку" } finally { busy = false }
                    }
                })
            }
        }
    }
}
