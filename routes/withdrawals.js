const express = require('express');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

router.post('/', auth, async (req, res) => {
  const { amount, bank, card } = req.body;
  const amountNum = Number(amount);

  if (!amountNum || amountNum < 500) return res.status(400).json({ error: 'Минимальная сумма 500 ₽' });
  if (!card || card.length < 16) return res.status(400).json({ error: 'Введите корректный номер карты' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Проверяем баланс
    const user = (await client.query('SELECT balance FROM users WHERE id=$1 FOR UPDATE', [req.user.id])).rows[0];
    if (Number(user.balance) < amountNum) throw new Error('Недостаточно средств');

    // Списываем баланс СРАЗУ (чтобы нельзя было вывести дважды)
    await client.query('UPDATE users SET balance = balance - $1 WHERE id=$2', [amountNum, req.user.id]);

    // Создаем заявку (админ увидит её в панели)
    const id = 'w' + Date.now();
    await client.query(
      `INSERT INTO withdrawals (id, user_id, amount, bank, card_number, status, created_at) 
       VALUES ($1, $2, $3, $4, $5, 'pending', $6)`,
      [id, req.user.id, amountNum, bank, card, Date.now()]
    );

    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(400).json({ error: e.message });
  } finally { client.release(); }
});

module.exports = router;