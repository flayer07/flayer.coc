const express = require('express');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

// Получить список всех чатов юзера
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT c.*, 
             u1.name as seller_name, u1.login as seller_login, u1.avatar as seller_avatar,
             u2.name as buyer_name, u2.login as buyer_login, u2.avatar as buyer_avatar,
             (SELECT text FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1) as last_message,
             (SELECT created_at FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1) as last_time
      FROM chats c
      JOIN users u1 ON c.seller_id = u1.id
      JOIN users u2 ON c.buyer_id = u2.id
      WHERE c.buyer_id=$1 OR c.seller_id=$1
      ORDER BY c.created_at DESC
    `, [req.user.id]);
    res.json(rows);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Ошибка чатов' }); }
});

// Получить сообщения конкретного чата
router.get('/:id', auth, async (req, res) => {
  try {
    const chat = (await pool.query("SELECT * FROM chats WHERE id=$1 AND (buyer_id=$2 OR seller_id=$2)", [req.params.id, req.user.id])).rows[0];
    if (!chat) return res.status(403).json({ error: 'Нет доступа' });

    const { rows } = await pool.query("SELECT * FROM messages WHERE chat_id=$1 ORDER BY created_at ASC", [req.params.id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Ошибка сообщений' }); }
});

// Отправить сообщение
router.post('/:id', auth, async (req, res) => {
  const { text, media } = req.body;
  if (!text && !media) return res.status(400).json({ error: 'Пустое сообщение' });

  try {
    const chat = (await pool.query("SELECT * FROM chats WHERE id=$1 AND (buyer_id=$2 OR seller_id=$2)", [req.params.id, req.user.id])).rows[0];
    if (!chat) return res.status(403).json({ error: 'Нет доступа' });

    const id = 'm' + Date.now();
    await pool.query(
      `INSERT INTO messages (id, chat_id, sender_id, text, media, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, req.params.id, req.user.id, text || '', media || null, Date.now()]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка отправки' }); }
});

module.exports = router;
