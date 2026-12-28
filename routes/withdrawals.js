const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

const SECRET = process.env.JWT_SECRET;

const adminAuth = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Доступ запрещен. Только для админа.' });
  }
  next();
};

router.get('/dashboard', auth, adminAuth, async (req, res) => {
  try {
    const [users, disputes, topups, withdrawals, reviews] = await Promise.all([
      pool.query("SELECT COUNT(*) FROM users WHERE role='user'"),
      pool.query("SELECT COUNT(*) FROM orders WHERE status='DISPUTED'"),
      pool.query("SELECT COUNT(*) FROM topups WHERE status='pending'"),
      pool.query("SELECT COUNT(*) FROM withdrawals WHERE status='pending'"),
      pool.query("SELECT COUNT(*) FROM reviews WHERE status='pending'")
    ]);
    res.json({
      users: users.rows[0].count,
      disputes: disputes.rows[0].count,
      topups: topups.rows[0].count,
      withdrawals: withdrawals.rows[0].count,
      reviewsPending: reviews.rows[0].count
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Ошибка базы' }); }
});

router.get('/users', auth, adminAuth, async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT id, login, name, balance, role, is_blocked, is_frozen, avatar FROM users ORDER BY created_at DESC");
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.get('/users/:id', auth, adminAuth, async (req, res) => {
  try {
    const user = (await pool.query("SELECT * FROM users WHERE id=$1", [req.params.id])).rows[0];
    if (!user) return res.status(404).json({ error: 'Юзер не найден' });
    const orders = (await pool.query("SELECT * FROM orders WHERE buyer_id=$1 OR seller_id=$1 ORDER BY created_at DESC", [req.params.id])).rows;
    const products = (await pool.query("SELECT * FROM products WHERE seller_id=$1", [req.params.id])).rows;
    res.json({ user, orders, products });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/users/:id/ban', auth, adminAuth, async (req, res) => {
  try { await pool.query("UPDATE users SET is_blocked = NOT is_blocked WHERE id=$1", [req.params.id]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/users/:id/freeze', auth, adminAuth, async (req, res) => {
  try { await pool.query("UPDATE users SET is_frozen = NOT is_frozen WHERE id=$1", [req.params.id]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/users/:id/money', auth, adminAuth, async (req, res) => {
  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount === 0) return res.status(400).json({ error: 'Неверная сумма' });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("UPDATE users SET balance = balance + $1 WHERE id=$2", [amount, req.params.id]);
    await c.query("INSERT INTO notifications (id, user_id, title, text, created_at) VALUES ($1,$2,$3,$4,$5)",
      [crypto.randomUUID(), req.params.id, 'Начисление', `Админ начислил вам ${amount} ₽`, Date.now()]);
    await c.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); res.status(500).json({ error: 'Ошибка' }); }
  finally { c.release(); }
});

router.post('/users/:id/pwd', auth, adminAuth, async (req, res) => {
  const { pwd } = req.body;
  if (!pwd || pwd.length < 4) return res.status(400).json({ error: 'Короткий пароль' });
  try {
    const hash = await bcrypt.hash(pwd, 10);
    await pool.query("UPDATE users SET password_hash=$1 WHERE id=$2", [hash, req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/users/:id/impersonate', auth, adminAuth, async (req, res) => {
  try {
    const user = (await pool.query("SELECT id, login, name, role, balance, avatar, token_version FROM users WHERE id=$1", [req.params.id])).rows[0];
    if (!user) return res.status(404).json({ error: 'Юзер не найден' });
    const token = jwt.sign({ id: user.id, role: user.role, tv: user.token_version ?? 1 }, SECRET, { expiresIn: '7d' });
    res.json({ token, user });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/users/:id/stats', auth, adminAuth, async (req, res) => {
  const { deals, days } = req.body;
  try { await pool.query('UPDATE users SET deals=$1, days_on_platform=$2 WHERE id=$3', [deals, days, req.params.id]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.get('/products', auth, adminAuth, async (req, res) => {
  try { const { rows } = await pool.query(`SELECT p.*, u.name as seller_name FROM products p JOIN users u ON p.seller_id = u.id ORDER BY p.created_at DESC`); res.json(rows); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.put('/products/:id', auth, adminAuth, async (req, res) => {
  const { title, price } = req.body;
  try {
    await pool.query("UPDATE products SET title=$1, price=$2 WHERE id=$3", [title, Number(price)||0, req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.delete('/products/:id', auth, adminAuth, async (req, res) => {
  try { await pool.query("DELETE FROM products WHERE id=$1", [req.params.id]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.get('/topups', auth, adminAuth, async (req, res) => {
  try { const { rows } = await pool.query(`SELECT t.*, u.login FROM topups t JOIN users u ON t.user_id = u.id WHERE t.status='pending'`); res.json(rows); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/topups/:id/approve', auth, adminAuth, async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const t = (await c.query("SELECT * FROM topups WHERE id=$1 AND status='pending' FOR UPDATE", [req.params.id])).rows[0];
    if (t) {
      await c.query("UPDATE topups SET status='approved' WHERE id=$1", [t.id]);
      await c.query('UPDATE users SET balance = balance + $1 WHERE id=$2', [t.amount, t.user_id]);
      await c.query("INSERT INTO notifications (id, user_id, title, text, created_at) VALUES ($1,$2,$3,$4,$5)",
        [crypto.randomUUID(), t.user_id, 'Пополнение', `Баланс пополнен на ${t.amount} ₽`, Date.now()]);
    }
    await c.query('COMMIT'); res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); res.status(500).json({ error: 'Ошибка' }); } finally { c.release(); }
});

router.post('/topups/:id/reject', auth, adminAuth, async (req, res) => {
  try { await pool.query("UPDATE topups SET status='rejected' WHERE id=$1", [req.params.id]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.get('/withdrawals', auth, adminAuth, async (req, res) => {
  try { const { rows } = await pool.query(`SELECT w.*, u.login FROM withdrawals w JOIN users u ON w.user_id = u.id WHERE w.status='pending'`); res.json(rows); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/withdrawals/:id/approve', auth, adminAuth, async (req, res) => {
  try {
    const r = await pool.query("UPDATE withdrawals SET status='approved' WHERE id=$1 AND status='pending' RETURNING id", [req.params.id]);
    if (!r.rowCount) return res.status(400).json({ error: 'Заявка не найдена или уже обработана' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/withdrawals/:id/reject', auth, adminAuth, async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const w = (await c.query("SELECT * FROM withdrawals WHERE id=$1 AND status='pending' FOR UPDATE", [req.params.id])).rows[0];
    if (w) {
      await c.query("UPDATE withdrawals SET status='rejected' WHERE id=$1", [w.id]);
      await c.query('UPDATE users SET balance = balance + $1 WHERE id=$2', [w.amount, w.user_id]);
    }
    await c.query('COMMIT'); res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); res.status(500).json({ error: 'Ошибка' }); } finally { c.release(); }
});

router.get('/disputes', auth, adminAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT o.*, u1.name as buyer_name, u2.name as seller_name FROM orders o JOIN users u1 ON o.buyer_id = u1.id JOIN users u2 ON o.seller_id = u2.id WHERE o.status='DISPUTED'`);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/disputes/:id/resolve', auth, adminAuth, async (req, res) => {
  const { decision } = req.body;
  if (!['seller','buyer','freeze'].includes(decision)) return res.status(400).json({ error: 'Неверное решение' });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 AND status='DISPUTED' FOR UPDATE", [req.params.id])).rows[0];
    if (!o) throw new Error('Спор не найден');
    let sysMsg = '';
    const chat = (await c.query("SELECT id FROM chats WHERE order_id=$1 AND type='dispute'", [o.id])).rows[0];

    if (decision === 'seller') {
      await c.query("UPDATE orders SET status='CONFIRMED' WHERE id=$1", [o.id]);
      await c.query('UPDATE users SET balance = balance + $1 WHERE id=$2', [o.price, o.seller_id]);
      sysMsg = '⚖️ Арбитраж: Средства переведены продавцу.';
    } else if (decision === 'buyer') {
      await c.query("UPDATE orders SET status='REFUNDED' WHERE id=$1", [o.id]);
      await c.query('UPDATE users SET balance = balance + $1 WHERE id=$2', [o.price, o.buyer_id]);
      await c.query('UPDATE products SET sold_to = NULL WHERE id=$1', [o.product_id]);
      sysMsg = '⚖️ Арбитраж: Средства возвращены покупателю.';
    } else {
      await c.query("UPDATE orders SET status='DISPUTED' WHERE id=$1", [o.id]);
      sysMsg = '❄️ Арбитраж: Средства заморожены.';
    }
    if (chat && sysMsg) {
      await c.query(`INSERT INTO messages (id, chat_id, sender_id, text, is_system, created_at) VALUES ($1,$2,$3,$4,true,$5)`,
        [crypto.randomUUID(), chat.id, req.user.id, sysMsg, Date.now()]);
    }
    await c.query('COMMIT'); res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); res.status(400).json({ error: e.message }); } finally { c.release(); }
});

router.post('/broadcast', auth, adminAuth, async (req, res) => {
  const { title, text } = req.body;
  if (!title || !text) return res.status(400).json({ error: 'Заполните поля' });
  try {
    await pool.query(`INSERT INTO notifications (id, user_id, title, text, created_at) SELECT $1 || '-' || u.id, u.id, $2, $3, $4 FROM users u`,
      [crypto.randomUUID().slice(0,8), title, text, Date.now()]);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/settings/card', auth, adminAuth, async (req, res) => {
  try {
    await pool.query(
      "INSERT INTO settings (key, value) VALUES ('card_number', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
      [req.body.card]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.delete('/users/:id', auth, adminAuth, async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("DELETE FROM messages WHERE sender_id=$1 OR chat_id IN (SELECT id FROM chats WHERE seller_id=$1 OR buyer_id=$1)", [req.params.id]);
    await c.query("DELETE FROM chats WHERE seller_id=$1 OR buyer_id=$1", [req.params.id]);
    await c.query("DELETE FROM orders WHERE buyer_id=$1 OR seller_id=$1", [req.params.id]);
    await c.query("DELETE FROM products WHERE seller_id=$1", [req.params.id]);
    await c.query("DELETE FROM notifications WHERE user_id=$1", [req.params.id]);
    await c.query("DELETE FROM topups WHERE user_id=$1", [req.params.id]);
    await c.query("DELETE FROM withdrawals WHERE user_id=$1", [req.params.id]);
    await c.query("DELETE FROM promo_uses WHERE user_id=$1", [req.params.id]);
    await c.query("DELETE FROM reviews WHERE user_id=$1", [req.params.id]);
    await c.query("DELETE FROM users WHERE id=$1", [req.params.id]);
    await c.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); res.status(500).json({ error: e.message }); } finally { c.release(); }
});

router.post('/promocodes', auth, adminAuth, async (req, res) => {
  const { code, amount, max_uses } = req.body;
  try {
    await pool.query("INSERT INTO promocodes (code, amount, max_uses) VALUES ($1, $2, $3)", [code.toUpperCase(), amount, max_uses || 100]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка (возможно, код уже есть)' }); }
});

// ===== ОТЗЫВЫ =====
router.get('/reviews', auth, adminAuth, async (req, res) => {
  const status = req.query.status || 'pending';
  try {
    let q = "SELECT * FROM reviews";
    const p = [];
    if (status !== 'all') { q += " WHERE status=$1"; p.push(status); }
    q += " ORDER BY created_at DESC LIMIT 500";
    const { rows } = await pool.query(q, p);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/reviews/:id/approve', auth, adminAuth, async (req, res) => {
  try {
    const r = await pool.query(
      "UPDATE reviews SET status='approved', approved_at=$1, approved_by=$2 WHERE id=$3 AND status='pending' RETURNING id",
      [Date.now(), req.user.id, req.params.id]
    );
    if (!r.rowCount) return res.status(400).json({ error: 'Не найдено или уже обработано' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/reviews/:id/reject', auth, adminAuth, async (req, res) => {
  try {
    await pool.query("UPDATE reviews SET status='rejected' WHERE id=$1", [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/reviews', auth, adminAuth, async (req, res) => {
  const rating = Number(req.body.rating);
  const text = String(req.body.text || '').trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'Оценка 1–5' });
  if (text.length < 5) return res.status(400).json({ error: 'Текст короткий' });
  const createdAt = Number(req.body.created_at) || Date.now();
  try {
    const id = 'rv' + Date.now() + crypto.randomBytes(3).toString('hex');
    await pool.query(
      `INSERT INTO reviews (id, user_id, author_display, rating, text, status, created_at, approved_at, approved_by)
       VALUES ($1,NULL,'Пользователь',$2,$3,'approved',$4,$4,$5)`,
      [id, rating, text, createdAt, req.user.id]
    );
    res.json({ ok: true, id });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Ошибка' }); }
});

router.delete('/reviews/:id', auth, adminAuth, async (req, res) => {
  try {
    await pool.query("DELETE FROM reviews WHERE id=$1", [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

module.exports = router;
