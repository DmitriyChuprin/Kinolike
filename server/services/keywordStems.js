// Грубое отсечение окончаний у ключевых слов запроса: «врачи» → «врач»,
// «медицина» → «медицин». Нужно и для поиска кандидатов по описанию (aiSearch),
// и для оценки совпадения текста с темой запроса (queryRanking), чтобы «врачи»
// находились в «команде врачей».

const KEYWORD_STOPWORDS = new Set([
  'про', 'для', 'что', 'как', 'это', 'или', 'без', 'над', 'под', 'при', 'после',
  'фильм', 'фильмы', 'сериал', 'сериалы', 'кино', 'смотреть', 'вечер', 'вечером', 'утром',
]);

function keywordStem(word) {
  const lower = String(word || '').toLowerCase().trim();
  if (lower.length < 4) return '';
  return lower.replace(/(?:ой|ый|ий|[аяыиуюеоёьй])$/u, '');
}

function keywordStems(keywords = []) {
  const stems = (keywords || [])
    .map((word) => String(word).toLowerCase().trim())
    .filter((word) => word.length >= 4 && !KEYWORD_STOPWORDS.has(word))
    .map(keywordStem)
    .filter((word) => word.length >= 4);
  return [...new Set(stems)];
}

function matchesKeyword(text, word) {
  const lower = String(word || '').toLowerCase().trim();
  if (!lower || !text) return false;
  if (text.includes(lower)) return true;
  const stem = keywordStem(lower);
  return stem.length >= 4 && text.includes(stem);
}

module.exports = { KEYWORD_STOPWORDS, keywordStem, keywordStems, matchesKeyword };
