const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

const SECRET = process.env.JWT_SECRET || 'flayer_super_secret';

const adminAuth = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Доступ запрещен. Только для админа.' });
  }
  next();
};

router.get('/dashboard', auth, adminAuth, async (req, res) => {
  try {
    const [users, disputes, topups, withdrawals] = await Promise.all([
      pool.query("SELECT COUNT(*) FROM users WHERE role='user'"),
      pool.query("SELECT COUNT(*) FROM orders WHERE status='DISPUTED'"),
      pool.query("SELECT COUNT(*) FROM topups WHERE status='pending'"),
      pool.query("SELECT COUNT(*) FROM withdrawals WHERE status='pending'")
    ]);
    res.json({ users: users.rows[0].count, disputes: disputes.rows[0].count, topups: topups.rows[0].count, withdrawals: withdrawals.rows[0].count });
  } catch (e) { res.status(500).json({ error: 'Ошибка базы' }); }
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
  if (!amount || amount === 0) return res.status(400).json({ error: 'Неверная сумма' });
  try {
    await pool.query("UPDATE users SET balance = balance + $1 WHERE id=$2", [amount, req.params.id]);
    await pool.query("INSERT INTO notifications (id, user_id, title, text, created_at) VALUES ($1,$2,$3,$4,$5)", [crypto.randomUUID(), req.params.id, 'Начисление', `Админ начислил вам ${amount} ₽`, Date.now()]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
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
    // Важно: добавляем tv (token_version), иначе middleware/auth.js не пустит!
    const token = jwt.sign({ id: user.id, role: user.role, tv: user.token_version || 1 }, SECRET, { expiresIn: '7d' });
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
      await c.query("INSERT INTO notifications (id, user_id, title, text, created_at) VALUES ($1,$2,$3,$4,$5)", [crypto.randomUUID(), t.user_id, 'Пополнение', `Баланс пополнен на ${t.amount} ₽`, Date.now()]);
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
  try { await pool.query("UPDATE withdrawals SET status='approved' WHERE id=$1", [req.params.id]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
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
      sysMsg = '❄️ Арбитраж: Средства заморожены.';
    }
    if (chat && sysMsg) {
      await c.query(`INSERT INTO messages (id, chat_id, sender_id, text, is_system, created_at) VALUES ($1,$2,$3,$4,true,$5)`, [crypto.randomUUID(), chat.id, req.user.id, sysMsg, Date.now()]);
    }
    await c.query('COMMIT'); res.json({ ok: true });
  } catch(e) { await c.query('ROLLBACK'); res.status(400).json({error: e.message}); } finally { c.release(); }
});

router.post('/broadcast', auth, adminAuth, async (req, res) => {
  const { title, text } = req.body;
  try {
    await pool.query(`INSERT INTO notifications (id, user_id, title, text, created_at) SELECT gen_random_uuid(), id, $1, $2, $3 FROM users`, [title, text, Date.now()]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/settings/card', auth, adminAuth, async (req, res) => {
  try { await pool.query("UPDATE settings SET value=$1 WHERE key='card_number'", [req.body.card]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.delete('/users/:id', auth, adminAuth, async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // Удаляем все связанные данные
    await c.query("DELETE FROM messages WHERE sender_id=$1 OR chat_id IN (SELECT id FROM chats WHERE seller_id=$1 OR buyer_id=$1)", [req.params.id]);
    await c.query("DELETE FROM chats WHERE seller_id=$1 OR buyer_id=$1", [req.params.id]);
    await c.query("DELETE FROM orders WHERE buyer_id=$1 OR seller_id=$1", [req.params.id]);
    await c.query("DELETE FROM products WHERE seller_id=$1", [req.params.id]);
    await c.query("DELETE FROM users WHERE id=$1", [req.params.id]);
    await c.query('COMMIT');
    res.json({ ok: true });
  } catch(e) { await c.query('ROLLBACK'); res.status(500).json({error: e.message}); } finally { c.release(); }
});

router.post('/promocodes', auth, adminAuth, async (req, res) => {
  const { code, amount, max_uses } = req.body;
  try {
    await pool.query("INSERT INTO promocodes (code, amount, max_uses) VALUES ($1, $2, $3)", [code.toUpperCase(), amount, max_uses || 100]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка (возможно, код уже есть)' }); }
});
module.exports = router;
