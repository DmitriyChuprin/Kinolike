// «Острова вкуса»: вместо одного усреднённого вектора профиля лайки и дизлайки
// кластеризуются раздельно, а скор кандидата — близость к лучшему любимому
// острову минус штраф за близость к ближайшему анти-острову.
const config = require('./recommendationConfig');

const FEATURE_WEIGHTS = {
  genres: 3,
  keywords: 2,
  collections: 2,
  directors: 2.5,
  actors: 1.2,
  countries: 0.8,
  decades: 0.8,
};

function featureVector(movie) {
  const vector = new Map();
  if (!movie) return vector;
  for (const [feature, weight] of Object.entries(FEATURE_WEIGHTS)) {
    for (const value of movie[feature] || []) {
      const key = `${feature.slice(0, 4)}:${value}`;
      vector.set(key, (vector.get(key) || 0) + weight);
    }
  }
  const norm = Math.sqrt([...vector.values()].reduce((sum, value) => sum + value * value, 0)) || 1;
  return new Map([...vector].map(([key, value]) => [key, value / norm]));
}

function cosine(a, b) {
  let dot = 0;
  for (const [key, value] of a) {
    const other = b.get(key);
    if (other) dot += value * other;
  }
  return dot;
}

function centroid(points) {
  const sum = new Map();
  for (const point of points) {
    for (const [key, value] of point) sum.set(key, (sum.get(key) || 0) + value);
  }
  const count = points.length || 1;
  const norm = Math.sqrt([...sum.values()].reduce((acc, value) => acc + (value / count) ** 2, 0)) || 1;
  return new Map([...sum].map(([key, value]) => [key, (value / count) / norm]));
}

function seededRandom(seed = 42) {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
}

function kmeans(points, k, iterations = 10) {
  if (!points.length) return [];
  if (points.length <= k) return points.map(point => centroid([point]));
  const rand = seededRandom();
  const shuffled = [...points].map(point => ({ point, order: rand() })).sort((a, b) => a.order - b.order).map(item => item.point);
  let centers = shuffled.slice(0, k).map(point => centroid([point]));
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const buckets = Array.from({ length: k }, () => []);
    for (const point of points) {
      let best = 0;
      let bestSimilarity = -Infinity;
      centers.forEach((center, index) => {
        const similarity = cosine(point, center);
        if (similarity > bestSimilarity) { bestSimilarity = similarity; best = index; }
      });
      buckets[best].push(point);
    }
    centers = buckets.map((bucket, index) => (bucket.length ? centroid(bucket) : centers[index]));
  }
  return centers;
}

function buildIslands(likedMovies = [], dislikedMovies = []) {
  const maxClusters = Number(config.ISLAND_MAX_CLUSTERS) || 6;
  const positive = likedMovies.map(featureVector).filter(vector => vector.size);
  const negative = dislikedMovies.map(featureVector).filter(vector => vector.size);
  const positiveK = Math.max(2, Math.min(maxClusters, Math.round(Math.sqrt(positive.length) / 2) || 2));
  const negativeK = Math.max(1, Math.min(4, Math.round(Math.sqrt(negative.length)) || 1));
  return {
    positive: positive.length ? kmeans(positive, positiveK) : [],
    negative: negative.length ? kmeans(negative, negativeK) : [],
  };
}

function islandScore(candidate, islands) {
  if (!islands) return 0;
  const vector = featureVector(candidate);
  if (!vector.size) return 0;
  const best = centers => (centers?.length ? Math.max(...centers.map(center => cosine(vector, center))) : 0);
  const positive = best(islands.positive);
  const negative = best(islands.negative);
  return Math.max(0, Math.min(1, positive - 0.5 * negative));
}

module.exports = { FEATURE_WEIGHTS, featureVector, cosine, kmeans, buildIslands, islandScore };
