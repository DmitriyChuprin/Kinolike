const express = require('express');
const router = express.Router();
const { optionalAuth, authMiddleware } = require('../middleware/auth');
const tmdbService = require('../services/tmdb');
const { getDynamicHero, selectDynamicHero, visibleForUser, watchedForUser } = require('../services/dynamicHero');
const { getNewEpisodes } = require('../services/newEpisodes');
const { SECTIONS, getPremiereSection, visibleForUser: visiblePremieresForUser } = require('../services/premieres');
const db = require('../db/database');

router.get('/new-episodes', authMiddleware, async (req, res) => {
  try {
    res.json({ items: await getNewEpisodes(req.user.id, new Date(), String(req.query.timezone || 'UTC')) });
  } catch (err) {
    console.error('[Home] New episodes unavailable:', err.message);
    res.status(500).json({ error: 'Не удалось получить новые серии' });
  }
});

// Shared daily Kino-first source; only local reads personalize the seven slides.
router.get('/featured', optionalAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const viewerId = req.user?.id || null;
  try {
    const data = await getDynamicHero();
    let results = data.results || [];
    if (req.user?.id) {
      results = visibleForUser(results, await watchedForUser(req.user.id));
    } else {
      results = selectDynamicHero(results, { limit: 7 });
    }
    res.json({ ...data, results, viewerId });
  } catch (err) {
    console.error('[Home] Featured movies unavailable:', err.message);
    // The frontend retains its normal TMDB fallback; a failed enhancement must
    // never prevent the rest of the home page from rendering.
    res.json({ results: [], unavailable: true, viewerId });
  }
});

router.get('/premieres/:section', optionalAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const section = String(req.params.section);
  if (!SECTIONS.has(section)) return res.status(400).json({ error: 'Неизвестный раздел новинок' });
  try {
    const data = await getPremiereSection(section);
    const watched = req.user?.id ? await watchedForUser(req.user.id) : [];
    res.json({ ...data, items: visiblePremieresForUser(data.items, watched, section) });
  } catch (err) {
    console.error('[Home] Premieres unavailable:', err.message);
    res.json({ items: [], unavailable: true });
  }
});

// The curated TMDB list is shared and cached; this small per-user query only
// removes completed titles. "want_to_watch" deliberately remains visible.
router.get('/russian-new', optionalAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const data = await tmdbService.getRussianNew();
    let watched = new Set();
    if (req.user?.id) {
      const { rows } = await db.query(
        `SELECT tmdb_id, media_type FROM user_lists WHERE user_id = $1 AND status = 'watched'`,
        [req.user.id],
      );
      watched = new Set(rows.map((item) => `${item.media_type}:${item.tmdb_id}`));
    }
    res.json({ ...data, results: data.results.filter((item) => !watched.has(`${item.media_type}:${item.id}`)) });
  } catch (err) {
    // A home-page enhancement must never make the page unavailable.
    console.error('[Home] Russian new releases unavailable:', err.message);
    res.json({ results: [], unavailable: true });
  }
});

module.exports = router;
