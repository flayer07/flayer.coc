const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

// GET /api/reviews?limit=100&offset=0 — только одобренные
router.get('/', async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 50, 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const { rows } = await pool.query(
      `SELECT id, rating, text, created_at FROM reviews
       WHERE status='approved' ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    const stats = (await pool.query(
      `SELECT COUNT(*)::int AS total,
              COALESCE(ROUND(AVG(rating)::numeric,2),0)::float AS avg
       FROM reviews WHERE status='approved'`
    )).rows[0];
    res.json({ reviews: rows, total: stats.total, average: stats.avg });
  } catch (e) {
    console.error('[reviews] list', e);
    res.status(500).json({ error: 'Ошибка загрузки отзывов' });
  }
});

// POST /api/reviews — оставить отзыв (уходит на модерацию)
router.post('/', auth, async (req, res) => {
  const rating = Number(req.body.rating);
  const text = String(req.body.text || '').trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: 'Оценка от 1 до 5' });
  }
  if (text.length < 5 || text.length > 1000) {
    return res.status(400).json({ error: 'Текст отзыва 5–1000 символов' });
  }
  try {
    const id = 'rv' + Date.now() + crypto.randomBytes(3).toString('hex');
    await pool.query(
      `INSERT INTO reviews (id, user_id, author_display, rating, text, status, created_at)
       VALUES ($1,$2,'Пользователь',$3,$4,'pending',$5)`,
      [id, req.user.id, rating, text, Date.now()]
    );
    res.json({ ok: true, message: 'Отзыв отправлен на модерацию' });
  } catch (e) {
    console.error('[reviews] submit', e);
    res.status(500).json({ error: 'Ошибка отправки' });
  }
});

module.exports = router;