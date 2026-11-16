const express = require('express');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');
const crypto = require('crypto');

// Получить настройки (номер карты для пополнения)
router.get('/settings', async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT value FROM settings WHERE key='card_number'");
    res.json({ card_number: rows[0] ? rows[0].value : '0000 0000 0000 0000' });
  } catch (e) { res.json({ card_number: '0000 0000 0000 0000' }); }
});

// Получить мои заказы
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT o.*, p.title, p.code, p.image, c.id as chat_id 
      FROM orders o 
      JOIN products p ON o.product_id = p.id 
      LEFT JOIN chats c ON c.order_id = o.id
      WHERE o.buyer_id=$1 OR o.seller_id=$1 
      ORDER BY o.created_at DESC
    `, [req.user.id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Ошибка заказов' }); }
});

// Создать заявку на пополнение
router.post('/topup', auth, async (req, res) => {
  const { amount } = req.body;
  if (!amount || amount < 100) return res.status(400).json({ error: 'Мин 100' });
  try {
    await pool.query(
      "INSERT INTO topups (id, user_id, amount, status, created_at) VALUES ($1,$2,$3,'pending',$4)",
      ['t' + Date.now(), req.user.id, amount, Date.now()]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

// КУПИТЬ ТОВАР
router.post('/buy', auth, async (req, res) => {
  const { productId } = req.body;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const p = (await c.query("SELECT * FROM products WHERE id=$1 AND status='active' FOR UPDATE", [productId])).rows[0];
    if (!p) throw new Error('Товар не найден');
    if (p.seller_id === req.user.id) throw new Error('Нельзя купить свой товар');

    const user = (await c.query("SELECT balance FROM users WHERE id=$1 FOR UPDATE", [req.user.id])).rows[0];
    if (user.balance < p.price) throw new Error('Недостаточно средств');

    // Списываем баланс
    await c.query("UPDATE users SET balance = balance - $1 WHERE id=$2", [p.price, req.user.id]);
    // Меняем статус товара
    await c.query("UPDATE products SET status='sold' WHERE id=$1", [p.id]);

    const orderId = 'o' + Date.now();
    const chatId = 'c' + Date.now();

    // Создаем заказ
    await c.query(
      "INSERT INTO orders (id, buyer_id, seller_id, product_id, price, status, created_at) VALUES ($1,$2,$3,$4,$5,'PAID',$6)",
      [orderId, req.user.id, p.seller_id, p.id, p.price, Date.now()]
    );

    // Создаем чат
    await c.query("INSERT INTO chats (id, order_id, type, created_at) VALUES ($1,$2,'deal',$3)", [chatId, orderId, Date.now()]);
    await c.query("UPDATE orders SET chat_id=$1 WHERE id=$2", [chatId, orderId]);

    await c.query('COMMIT');
    res.json({ ok: true, orderId, chatId });
  } catch (e) {
    await c.query('ROLLBACK');
    res.status(400).json({ error: e.message });
  } finally { c.release(); }
});

module.exports = router;
