const db = require('../db/database');
const config = require('../services/recommendationConfig');

const RecommendationModel = {
  async getCached(userId) {
    const { rows } = await db.query(
      `SELECT r.*,
              mm.imdb_id, mm.imdb_rating, mm.imdb_votes,
              jsonb_strip_nulls(COALESCE(mm.data, '{}'::jsonb) || jsonb_build_object(
                'imdb_id', mm.imdb_id,
                'imdb_rating', mm.imdb_rating,
                'imdb_votes', mm.imdb_votes
              )) AS details
       FROM recommendations r
       LEFT JOIN media_metadata mm ON mm.tmdb_id = r.tmdb_id AND mm.media_type = r.media_type
       WHERE r.user_id = $1 AND r.expires_at > NOW()
         AND r.structured_reasons->>'evidenceVersion' = $2
         AND NOT EXISTS (
           SELECT 1 FROM user_lists ul
           WHERE ul.user_id = r.user_id
             AND ul.tmdb_id = r.tmdb_id
             AND ul.media_type = r.media_type
             AND ul.status IN ('watched', 'not_interested', 'want_to_watch')
         )
         AND NOT EXISTS (
           SELECT 1 FROM phantom_watch_positions p
           WHERE p.user_id=r.user_id AND p.tmdb_id=r.tmdb_id AND p.media_type=r.media_type
             AND (p.position_seconds > 5 OR p.completed_at IS NOT NULL)
         )
         AND NOT EXISTS (
           SELECT 1 FROM jellyfin_watch_positions j
           WHERE j.user_id=r.user_id AND j.tmdb_id=r.tmdb_id AND j.media_type=r.media_type
             AND j.position_seconds > 5
         )
         AND NOT EXISTS (
           SELECT 1 FROM recommendation_feedback rf
           WHERE rf.user_id=r.user_id AND rf.tmdb_id=r.tmdb_id AND rf.media_type=r.media_type
             AND rf.action IN ('hide', 'not_interested')
         )
       ORDER BY r.score DESC`,
      [userId, String(config.REASON_EVIDENCE_VERSION)]
    );
    return rows;
  },

  async save(userId, recommendations, ttlHours = 24) {
    // Дедупликация по tmdb_id + media_type
    const seen = new Set();
    const unique = recommendations.filter(rec => {
      const key = `${rec.tmdb_id}:${rec.media_type}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM recommendations WHERE user_id = $1', [userId]);
      for (const rec of unique) {
        await client.query(
          `INSERT INTO recommendations (user_id, tmdb_id, media_type, reason, score, matched_movies, score_components, structured_reasons, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + INTERVAL '1 hour' * $9)`,
          [userId, rec.tmdb_id, rec.media_type, rec.reason, rec.score, JSON.stringify(rec.matched_movies || []), JSON.stringify(rec.score_components || {}), JSON.stringify(rec.structured_reasons || {}), ttlHours]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async clearCache(userId) {
    return db.query('DELETE FROM recommendations WHERE user_id = $1', [userId]);
  }
};

module.exports = RecommendationModel;
