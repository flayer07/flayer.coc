const express = require('express');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

// Активировать промокод
router.post('/redeem', auth, async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: 'Введите код' });
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const promo = (await client.query('SELECT * FROM promocodes WHERE code=$1', [code.toUpperCase()])).rows[0];
    if (!promo) throw new Error('Неверный код');
    
    // Проверка на использование (нужна таблица promo_uses)
    const used = (await client.query('SELECT * FROM promo_uses WHERE user_id=$1 AND code=$2', [req.user.id, code.toUpperCase()])).rows[0];
    if (used) throw new Error('Уже использован');
    
    await client.query('INSERT INTO promo_uses (id, user_id, code, used_at) VALUES ($1,$2,$3,$4)', ['pu'+Date.now(), req.user.id, code.toUpperCase(), Date.now()]);
    await client.query('UPDATE users SET balance = balance + $1 WHERE id=$2', [promo.amount, req.user.id]);
    await client.query('COMMIT');
    res.json({ ok: true, amount: promo.amount });
  } catch (e) { await client.query('ROLLBACK'); res.status(400).json({ error: e.message }); } finally { client.release(); }
});

module.exports = router;