package ru.kinolike.tv.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Typography
import androidx.tv.material3.darkColorScheme
import ru.kinolike.tv.R

val KinoBackground = Color(0xFF101113)
val KinoSurface = Color(0xFF202125)
val KinoSurfaceElevated = Color(0xFF25262B)
val KinoBorder = Color(0xFF35363C)
val KinoAccent = Color(0xFFE4524D)
val KinoAccentSoft = Color(0xFFEF7971)
val KinoText = Color(0xFFF5F5F6)
val KinoMuted = Color(0xFFB2B3B8)
val KinoFaint = Color(0xFF85878D)
val KinoGold = Color(0xFFEFB95B)

val KinoFontFamily = FontFamily(
    Font(R.font.manrope, FontWeight.Normal),
    Font(R.font.manrope, FontWeight.Medium),
    Font(R.font.manrope, FontWeight.SemiBold),
    Font(R.font.manrope, FontWeight.Bold),
    Font(R.font.manrope, FontWeight.ExtraBold),
)

private val KinoTypography = Typography().let { base ->
    base.copy(
        displayLarge = base.displayLarge.copy(fontFamily = KinoFontFamily),
        displayMedium = base.displayMedium.copy(fontFamily = KinoFontFamily),
        displaySmall = base.displaySmall.copy(fontFamily = KinoFontFamily),
        headlineLarge = base.headlineLarge.copy(fontFamily = KinoFontFamily),
        headlineMedium = base.headlineMedium.copy(fontFamily = KinoFontFamily),
        headlineSmall = base.headlineSmall.copy(fontFamily = KinoFontFamily),
        titleLarge = base.titleLarge.copy(fontFamily = KinoFontFamily),
        titleMedium = base.titleMedium.copy(fontFamily = KinoFontFamily),
        titleSmall = base.titleSmall.copy(fontFamily = KinoFontFamily),
        bodyLarge = base.bodyLarge.copy(fontFamily = KinoFontFamily),
        bodyMedium = base.bodyMedium.copy(fontFamily = KinoFontFamily),
        bodySmall = base.bodySmall.copy(fontFamily = KinoFontFamily),
        labelLarge = base.labelLarge.copy(fontFamily = KinoFontFamily),
        labelMedium = base.labelMedium.copy(fontFamily = KinoFontFamily),
        labelSmall = base.labelSmall.copy(fontFamily = KinoFontFamily),
    )
}

@Composable
fun KinoLikeTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = KinoAccent,
            onPrimary = Color.White,
            background = KinoBackground,
            onBackground = KinoText,
            surface = KinoSurface,
            onSurface = KinoText,
        ),
        typography = KinoTypography,
        content = content,
    )
}
