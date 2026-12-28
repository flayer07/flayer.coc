const express = require('express');
const { pool } = require('../db');
const router = express.Router();

router.get('/:id/profile', async (req, res) => {
  try {
    const user = (await pool.query(
      "SELECT id, name, login, avatar, deals, created_at FROM users WHERE id=$1",
      [req.params.id]
    )).rows[0];

    if (!user) return res.status(404).json({ error: 'Юзер не найден' });

    const days = Math.floor((Date.now() - Number(user.created_at)) / 86400000);

    const products = (await pool.query(
      "SELECT * FROM products WHERE seller_id=$1 AND status='active'",
      [req.params.id]
    )).rows;

    res.json({
      user: {
        ...user,
        deals_count: user.deals || 0,
        rating: 5.0,
        days_on_platform: days
      },
      products
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Ошибка профиля' }); }
});

module.exports = router;
