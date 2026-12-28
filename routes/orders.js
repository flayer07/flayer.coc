const express = require('express');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

router.get('/settings', async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT value FROM settings WHERE key='card_number'");
    res.json({ card_number: rows[0] ? rows[0].value : '0000 0000 0000 0000' });
  } catch (e) { res.json({ card_number: '0000 0000 0000 0000' }); }
});

router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT o.*, p.title, p.code, p.image, p.game_data, c.id as chat_id 
      FROM orders o 
      JOIN products p ON o.product_id = p.id 
      LEFT JOIN chats c ON c.order_id = o.id
      WHERE o.buyer_id=$1 OR o.seller_id=$1 
      ORDER BY o.created_at DESC
    `, [req.user.id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Ошибка заказов' }); }
});

router.post('/topup', auth, async (req, res) => {
  const { amount } = req.body;
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 100) return res.status(400).json({ error: 'Мин 100' });
  try {
    await pool.query("INSERT INTO topups (id, user_id, num, status, created_at) VALUES ($1,$2,$3,'pending',$4)", ['t' + Date.now(), req.user.id, amount, Date.now()]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/buy', auth, async (req, res) => {
  const { productId } = req.body;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const p = (await c.query("SELECT * FROM products WHERE id=$1 AND status='active' FOR UPDATE", [productId])).rows[0];
    if (!p) throw new Error('Товар не найден');
    if (p.seller_id === req.user.id) throw new Error('Нельзя купить свой товар');
    const user = (await c.query("SELECT balance FROM users WHERE id=$1 FOR UPDATE", [req.user.id])).rows[0];
    if (Number(user.balance) < Number(p.price)) throw new Error('Недостаточно средств');

    await c.query("UPDATE users SET balance = balance - $1 WHERE id=$2", [p.price, req.user.id]);
    await c.query("UPDATE products SET status='sold' WHERE id=$1", [p.id]);
    
    // Аудит баланса
    await c.query(
      "INSERT INTO balance_log (user_id, amount, balance_after, type, ref_id, created_at) VALUES ($1, $2, $3, 'purchase', $4, $5)",
      [req.user.id, -Number(p.price), Number(user.balance) - Number(p.price), 'o'+Date.now(), Date.now()]
    );

    const orderId = 'o' + Date.now();
    const chatId = 'c' + Date.now();

    await c.query("INSERT INTO orders (id, buyer_id, seller_id, product_id, price, status, created_at) VALUES ($1,$2,$3,$4,$5,'PAID',$6)", [orderId, req.user.id, p.seller_id, p.id, p.price, Date.now()]);
    await c.query("INSERT INTO chats (id, order_id, type, seller_id, buyer_id, created_at) VALUES ($1,$2,'deal',$3,$4,$5)", [chatId, orderId, p.seller_id, req.user.id, Date.now()]);
    await c.query("UPDATE orders SET chat_id=$1 WHERE id=$2", [chatId, orderId]);

    await c.query('COMMIT');
    res.json({ ok: true, orderId, chatId });
  } catch (e) { await c.query('ROLLBACK'); res.status(400).json({ error: e.message }); } finally { c.release(); }
});

// ПРОДАВЕЦ ПЕРЕДАЕТ ТОВАР
router.post('/:id/deliver', auth, async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 AND seller_id=$2 AND status='PAID' FOR UPDATE", [req.params.id, req.user.id])).rows[0];
    if (!o) throw new Error('Заказ не найден или уже передан');
    await c.query("UPDATE orders SET status='DELIVERED' WHERE id=$1", [o.id]);
    await c.query("INSERT INTO messages (id, chat_id, sender_id, text, is_system, created_at) VALUES ($1,$2,$3,$4,true,$5)", ['m'+Date.now(), o.chat_id, req.user.id, '📦 Продавец передал товар. Ожидайте подтверждения.', Date.now()]);
    await c.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); res.status(400).json({ error: e.message }); } finally { c.release(); }
});

// ПОКУПАТЕЛЬ ПОДТВЕРЖДАЕТ
router.post('/:id/confirm', auth, async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 AND buyer_id=$2 AND status='DELIVERED' FOR UPDATE", [req.params.id, req.user.id])).rows[0];
    if (!o) throw new Error('Заказ не найден или еще не передан');
    await c.query("UPDATE orders SET status='CONFIRMED' WHERE id=$1", [o.id]);
    await c.query("UPDATE users SET balance = balance + $1, deals = deals + 1 WHERE id=$2", [o.price, o.seller_id]);
    
    // Аудит баланса продавца
    await c.query(
      "INSERT INTO balance_log (user_id, amount, balance_after, type, ref_id, created_at) VALUES ($1, $2, (SELECT balance FROM users WHERE id=$1), 'sale', $3, $4)",
      [o.seller_id, o.price, o.id, Date.now()]
    );

    await c.query("INSERT INTO messages (id, chat_id, sender_id, text, is_system, created_at) VALUES ($1,$2,$3,$4,true,$5)", ['m'+Date.now(), o.chat_id, req.user.id, '✅ Покупатель подтвердил заказ. Сделка завершена.', Date.now()]);
    await c.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); res.status(400).json({ error: e.message }); } finally { c.release(); }
});

// ОТКРЫТИЕ СПОРА
router.post('/:id/dispute', auth, async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 AND buyer_id=$2 AND status IN ('PAID', 'DELIVERED') FOR UPDATE", [req.params.id, req.user.id])).rows[0];
    if (!o) throw new Error('Нельзя открыть спор');
    await c.query("UPDATE orders SET status='DISPUTED' WHERE id=$1", [o.id]);
    
    let disputeChat = (await c.query("SELECT id FROM chats WHERE order_id=$1 AND type='dispute'", [o.id])).rows[0];
    let chatId = disputeChat ? disputeChat.id : 'c'+Date.now();
    
    if (!disputeChat) {
      await c.query("INSERT INTO chats (id, order_id, type, seller_id, buyer_id, created_at) VALUES ($1,$2,'dispute',$3,$4,$5)", [chatId, o.id, o.seller_id, o.buyer_id, Date.now()]);
    }
    await c.query("INSERT INTO messages (id, chat_id, sender_id, text, is_system, created_at) VALUES ($1,$2,$3,$4,true,$5)", ['m'+Date.now(), chatId, req.user.id, '⚖️ Открыт спор. Администратор подключается к решению.', Date.now()]);
    await c.query('COMMIT');
    res.json({ ok: true, chatId });
  } catch (e) { await c.query('ROLLBACK'); res.status(400).json({ error: e.message }); } finally { c.release(); }
});

module.exports = router;
