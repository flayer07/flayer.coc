const express = require('express');
const { pool } = require('../db');
const router = express.Router();

// Публичный профиль (для просмотра другими)
router.get('/:id/profile', async (req, res) => {
  try {
    const user = (await pool.query(
      "SELECT id, name, login, avatar, rating, deals_count, created_at FROM users WHERE id=$1", 
      [req.params.id]
    )).rows[0];
    
    if (!user) return res.status(404).json({ error: 'Юзер не найден' });

    // Считаем дни на платформе
    const days = Math.floor((Date.now() - Number(user.created_at)) / (1000 * 60 * 60 * 24));

    // Получаем товары продавца
    const products = (await pool.query(
      "SELECT * FROM products WHERE seller_id=$1 AND status='active'", 
      [req.params.id]
    )).rows;

    res.json({ user: { ...user, days_on_platform: days }, products });
  } catch (e) { res.status(500).json({ error: 'Ошибка профиля' }); }
});

module.exports = router;