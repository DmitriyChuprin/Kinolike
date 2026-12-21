const db = require('../db/database');

const SUPPORTED_STATUSES = new Set(['want_to_watch', 'watched', 'not_interested']);

function assertSupportedStatus(status) {
  if (!SUPPORTED_STATUSES.has(status)) {
    const error = new Error(`Недопустимый статус коллекции: ${status}`);
    error.code = 'UNSUPPORTED_STATUS';
    throw error;
  }
}

const ListItemModel = {
  async findAll(userId, { status, media_type, sort } = {}) {
    let query = 'SELECT * FROM user_lists WHERE user_id = $1';
    const params = [userId];
    let idx = 2;

    if (status) {
      query += ` AND status = $${idx++}`;
      params.push(status);
    }
    if (media_type) {
      query += ` AND media_type = $${idx++}`;
      params.push(media_type);
    }

    const sortMap = {
      'added_at': 'added_at DESC',
      'added_at_asc': 'added_at ASC',
      'rating': 'rating DESC',
      'rating_asc': 'rating ASC',
      'updated_at': 'updated_at DESC',
      'watched_at': 'watched_at DESC',
    };
    query += ` ORDER BY ${sortMap[sort] || 'added_at DESC'}`;

    const { rows } = await db.query(query, params);
    return rows;
  },

  // Список с метаданными из media_metadata (один SQL-запрос вместо N HTTP)
  async findAllWithMetadata(userId, { status, media_type, sort, compact = false } = {}) {
    const detailsExpression = compact
      ? `jsonb_strip_nulls(jsonb_build_object(
           'id', mm.tmdb_id,
           'title', mm.data->>'title',
           'name', mm.data->>'name',
           'release_date', mm.data->>'release_date',
           'first_air_date', mm.data->>'first_air_date',
           'poster_path', mm.poster_path,
           'vote_average', mm.data->'vote_average',
           'vote_count', mm.data->'vote_count'
         ))`
      : `jsonb_strip_nulls(COALESCE(mm.data, '{}'::jsonb) || jsonb_build_object(
           'imdb_id', mm.imdb_id,
           'imdb_rating', mm.imdb_rating,
           'imdb_votes', mm.imdb_votes
         ))`;
    const directorExpression = compact
      ? `'[]'::json`
      : `(SELECT json_agg(md2.name ORDER BY md2.name)
          FROM media_directors md2 WHERE md2.media_metadata_id = mm.id)`;
    const actorExpression = compact
      ? `'[]'::json`
      : `(SELECT json_agg(ma.name ORDER BY ma.sort_order)
          FROM media_actors ma WHERE ma.media_metadata_id = mm.id)`;
    let query = `
      SELECT ul.*,
             mm.id as media_id,
             ${detailsExpression} as details,
             mm.imdb_id,
             mm.imdb_rating,
             mm.imdb_votes,
             mm.release_year,
             mm.locale,
             mm.title as media_title,
             mm.poster_path,
             mm.overview,
             COALESCE(
               (SELECT json_agg(g.name ORDER BY g.name)
                FROM media_genres mg JOIN genres g ON g.id = mg.genre_id
                WHERE mg.media_metadata_id = mm.id),
               '[]'::json
             ) as genre_names,
             COALESCE(
               ${directorExpression},
               '[]'::json
             ) as director_names,
             COALESCE(
               ${actorExpression},
               '[]'::json
             ) as actor_names
      FROM user_lists ul
      LEFT JOIN media_metadata mm
        ON mm.tmdb_id = ul.tmdb_id AND mm.media_type = ul.media_type
      WHERE ul.user_id = $1
    `;
    const params = [userId];
    let idx = 2;

    if (status) {
      query += ` AND ul.status = $${idx++}`;
      params.push(status);
    }
    if (media_type) {
      query += ` AND ul.media_type = $${idx++}`;
      params.push(media_type);
    }

    const sortMap = {
      'added_at': 'ul.added_at DESC',
      'added_at_asc': 'ul.added_at ASC',
      'rating': 'ul.rating DESC',
      'rating_asc': 'ul.rating ASC',
      'updated_at': 'ul.updated_at DESC',
      'watched_at': 'ul.watched_at DESC',
    };
    query += ` ORDER BY ${sortMap[sort] || 'ul.added_at DESC'}`;

    const { rows } = await db.query(query, params);
    return rows;
  },

  async findById(id) {
    const { rows } = await db.query('SELECT * FROM user_lists WHERE id = $1', [id]);
    return rows[0] || null;
  },

  async findByTmdb(userId, tmdbId, mediaType) {
    const { rows } = await db.query(
      'SELECT * FROM user_lists WHERE user_id = $1 AND tmdb_id = $2 AND media_type = $3',
      [userId, tmdbId, mediaType]
    );
    return rows[0] || null;
  },

  async create(userId, { tmdb_id, media_type, status = 'want_to_watch', source = 'user' }) {
    assertSupportedStatus(status);
    const { rows, rowCount } = await db.query(
      'INSERT INTO user_lists (user_id, tmdb_id, media_type, status, source) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [userId, tmdb_id, media_type, status, source === 'batch' ? 'batch' : 'user']
    );
    return { lastInsertRowid: rows[0].id, changes: rowCount };
  },

  // Пакетная разметка (скрытие франшизы): не перетирает пользовательские
  // записи и их оценки, а массовые отметки помечает source='batch'.
  async createBatch(userId, items) {
    if (!items?.length) return { changes: 0 };
    items.forEach((item) => assertSupportedStatus(item.status || 'watched'));
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      let changes = 0;
      for (const item of items) {
        const result = await client.query(`
          INSERT INTO user_lists (user_id, tmdb_id, media_type, status, source, watched_at)
          VALUES ($1, $2, $3, $4, 'batch', CASE WHEN $4 = 'watched' THEN CURRENT_TIMESTAMP ELSE NULL END)
          ON CONFLICT (user_id, tmdb_id, media_type) DO UPDATE SET
            status = CASE WHEN user_lists.source = 'batch' THEN EXCLUDED.status ELSE user_lists.status END,
            watched_at = COALESCE(user_lists.watched_at, EXCLUDED.watched_at),
            updated_at = CURRENT_TIMESTAMP`, [userId, item.tmdb_id, item.media_type, item.status || 'watched']);
        changes += result.rowCount;
      }
      await client.query('COMMIT');
      return { changes };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async update(id, { status, rating, notes, watched_at }) {
    const fields = [];
    const values = [];
    let idx = 1;

    if (status !== undefined) { assertSupportedStatus(status); fields.push(`status = $${idx++}`); values.push(status); }
    if (rating !== undefined) { fields.push(`rating = $${idx++}`); values.push(rating); }
    if (notes !== undefined) { fields.push(`notes = $${idx++}`); values.push(notes); }
    if (watched_at !== undefined) { fields.push(`watched_at = $${idx++}`); values.push(watched_at); }

    if (fields.length === 0) return null;

    fields.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);

    return db.query(`UPDATE user_lists SET ${fields.join(', ')} WHERE id = $${idx}`, values);
  },

  async delete(id) {
    return db.query('DELETE FROM user_lists WHERE id = $1', [id]);
  },

  async getCountsByStatus(userId) {
    const { rows } = await db.query(
      'SELECT status, COUNT(*) as count FROM user_lists WHERE user_id = $1 GROUP BY status',
      [userId]
    );
    return rows;
  },

  async exportAll(userId) {
    const { rows } = await db.query(
      'SELECT * FROM user_lists WHERE user_id = $1 ORDER BY added_at DESC',
      [userId]
    );
    return rows;
  },

  async importAll(userId, items) {
    items.forEach((item) => assertSupportedStatus(item.status || 'want_to_watch'));
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM user_lists WHERE user_id = $1', [userId]);
      for (const item of items) {
        await client.query(
          'INSERT INTO user_lists (user_id, tmdb_id, media_type, status, rating, notes, added_at, watched_at, source) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
          [
            userId,
            item.tmdb_id,
            item.media_type,
            item.status || 'want_to_watch',
            item.rating || null,
            item.notes || null,
            item.added_at || new Date().toISOString(),
            item.watched_at || null,
            item.source === 'batch' ? 'batch' : 'user'
          ]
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

  async invalidateRecommendations(userId) {
    return db.query('DELETE FROM recommendations WHERE user_id = $1', [userId]);
  }
};

module.exports = ListItemModel;
