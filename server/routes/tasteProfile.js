const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const service = require('../services/tasteProfile');
const RecommendationModel = require('../models/recommendation');
const { scheduleGeneration } = require('../services/backgroundRecommendations');

const router = express.Router();
router.use(authMiddleware);

router.get('/', async (req, res) => {
  try { res.json({ profile: await service.getTasteProfile(req.user.id, { refresh: req.query.refresh === 'true' }) }); }
  catch (error) { console.error('[Taste Profile]', error); res.status(500).json({ error: 'Не удалось построить профиль вкуса' }); }
});

router.get('/preferences', async (req, res) => {
  try { res.json({ preferences: await service.getPreferences(req.user.id) }); }
  catch (error) { console.error('[Taste Profile]', error); res.status(500).json({ error: 'Не удалось получить настройки' }); }
});

router.put('/preferences', async (req, res) => {
  try {
    const preferences = await service.savePreferences(req.user.id, req.body || {});
    await RecommendationModel.clearCache(req.user.id);
    scheduleGeneration(req.user.id);
    res.json({ preferences });
  }
  catch (error) { res.status(400).json({ error: error.message || 'Некорректные настройки' }); }
});

module.exports = router;

