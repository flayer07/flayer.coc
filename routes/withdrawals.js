const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

router.post('/', auth, async (req, res) => {
  const amount = Number(req.body.amount);
  const bank = String(req.body.bank || '').trim();
  const card = String(req.body.card || '').trim();
  const country = String(req.body.country || '').trim();

  if (!Number.isFinite(amount) || amount < 500) return res.status(400).json({ error: 'Минимум 500 ₽' });
  if (!bank) return res.status(400).json({ error: 'Выберите банк' });
  if (card.replace(/\D/g,'').length < 10) return res.status(400).json({ error: 'Некорректные реквизиты' });

  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const u = (await c.query('SELECT balance FROM users WHERE id=$1 FOR UPDATE', [req.user.id])).rows[0];
    if (!u) throw new Error('Пользователь не найден');
    if (Number(u.balance) < amount) throw new Error('Недостаточно средств');

    const id = 'w' + Date.now() + crypto.randomBytes(2).toString('hex');
    await c.query(
      `INSERT INTO withdrawals (id, user_id, amount, bank, card_number, country, status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',$7)`,
      [id, req.user.id, amount, bank, card, country || null, Date.now()]
    );
    await c.query('UPDATE users SET balance = balance - $1 WHERE id=$2', [amount, req.user.id]);
    await c.query('COMMIT');
    res.json({ ok: true, id });
  } catch (e) {
    await c.query('ROLLBACK');
    res.status(400).json({ error: e.message });
  } finally { c.release(); }
});

module.exports = router;
