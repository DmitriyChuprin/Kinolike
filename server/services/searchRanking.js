function normalize(value) {
  // Strip accents only from Latin/Cyrillic base letters. Marks in scripts such
  // as Telugu are part of the word and must not turn a title into a number.
  return String(value || '').normalize('NFKD')
    .replace(/([\p{Script=Latin}\p{Script=Cyrillic}])\p{M}+/gu, '$1')
    .normalize('NFC').toLocaleLowerCase('ru-RU')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim().replace(/\s+/gu, ' ');
}

function literal(value) {
  return String(value || '').normalize('NFC').toLocaleLowerCase('ru-RU')
    .trim().replace(/\s+/gu, ' ');
}

const latinKeys = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const russianKeys = 'йцукенгшщзхъфывапролджэячсмитьбю';
const latinToRussianKeys = new Map([...latinKeys].map((key, index) => [key, russianKeys[index]]));
const russianToLatinKeys = new Map([...russianKeys].map((key, index) => [key, latinKeys[index]]));
const translitPairs = [
  ['shch', 'щ'], ['sch', 'щ'], ['yo', 'ё'], ['yu', 'ю'], ['ya', 'я'],
  ['zh', 'ж'], ['kh', 'х'], ['ts', 'ц'], ['ch', 'ч'], ['sh', 'ш'],
  ['a', 'а'], ['b', 'б'], ['v', 'в'], ['g', 'г'], ['d', 'д'], ['e', 'е'],
  ['z', 'з'], ['i', 'и'], ['j', 'й'], ['k', 'к'], ['l', 'л'], ['m', 'м'],
  ['n', 'н'], ['o', 'о'], ['p', 'п'], ['r', 'р'], ['s', 'с'], ['t', 'т'],
  ['u', 'у'], ['f', 'ф'], ['h', 'х'], ['c', 'к'], ['y', 'ы'], ['x', 'кс'],
];
const cyrillicToLatin = new Map(translitPairs.map(([latin, russian]) => [russian, latin]));

function queryVariants(query) {
  const value = String(query || '').trim().toLocaleLowerCase('ru-RU');
  const variants = [value];
  if (/[a-z]/i.test(value) && !/[а-яё]/i.test(value)) {
    variants.push(value.replace(/shch|sch|yo|yu|ya|zh|kh|ts|ch|sh|[a-z]/g, chunk => translitPairs.find(([latin]) => latin === chunk)?.[1] || chunk));
    variants.push([...value].map(char => latinToRussianKeys.get(char) || char).join(''));
  } else if (/[а-яё]/i.test(value) && !/[a-z]/i.test(value)) {
    variants.push([...value].map(char => cyrillicToLatin.get(char) || char).join(''));
    variants.push([...value].map(char => russianToLatinKeys.get(char) || char).join(''));
  }
  return [...new Set(variants.filter(item => item.length >= 2))];
}

function titleAndYear(query) {
  const match = String(query || '').trim().match(/^(\S(?:.*\S)?)\s+([12]\d{3})$/);
  if (!match) return null;
  const year = Number(match[2]);
  // A future number such as "Blade Runner 2049" is part of the title.
  if (year < 1888 || year > new Date().getUTCFullYear() + 1) return null;
  return { title: match[1].trim(), year: String(year) };
}

function editDistanceAtMostTwo(left, right) {
  if (Math.abs(left.length - right.length) > 2) return 3;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1));
    }
    if (Math.min(...current) > 2) return 3;
    previous = current;
  }
  return previous[right.length];
}

function relevance(item, variants) {
  const names = [item.title, item.name, item.original_title, item.original_name, ...(item.also_known_as || [])]
    .filter(Boolean).map(value => ({ normalized: normalize(value), literal: literal(value) }));
  const needles = variants.map((value, index) => ({ normalized: normalize(value), literal: literal(value), index }));
  let best = 0;
  for (const { normalized: variant, literal: exact, index } of needles) for (const name of names) {
    if (!variant || !name.normalized) continue;
    if (name.literal === exact) best = Math.max(best, index === 0 ? 1200 : 900);
    else if (name.normalized === variant) best = Math.max(best, index === 0 ? 1000 : 850);
    else if (name.normalized.startsWith(variant)) best = Math.max(best, index === 0 ? 700 : 650);
    else if (name.normalized.includes(variant)) best = Math.max(best, index === 0 ? 500 : 450);
    else if (variant.length >= 4) {
      const distance = editDistanceAtMostTwo(name.normalized, variant);
      if (distance <= 2) best = Math.max(best, 300 - distance * 50);
    }
  }
  return best;
}

function rankResults(items, query) {
  const variants = queryVariants(query);
  const seen = new Set();
  return items.filter(item => {
    const type = item.media_type || (item.known_for_department ? 'person' : item.title ? 'movie' : 'tv');
    const key = `${type}:${Number(item.id)}`;
    if (!Number(item.id) || seen.has(key)) return false;
    item.media_type = type;
    seen.add(key);
    return true;
  }).map((item, index) => ({ item, index, score: relevance(item, variants) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(entry => entry.item);
}

module.exports = { normalize, queryVariants, titleAndYear, relevance, rankResults };
