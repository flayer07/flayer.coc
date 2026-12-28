const express = require('express');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

// 1. ПОЛУЧИТЬ СПИСОК ВСЕХ ЧАТОВ (с подсчетом непрочитанных)
router.get('/', auth, async (req, res) => {
  try {
    let query = `
      SELECT c.*, 
             u1.name as seller_name, u1.login as seller_login, u1.avatar as seller_avatar,
             u2.name as buyer_name, u2.login as buyer_login, u2.avatar as buyer_avatar,
             (SELECT text FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1) as last_message,
             (SELECT created_at FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1) as last_time,
             (SELECT COUNT(*) FROM messages WHERE chat_id=c.id AND sender_id != $1 AND is_read = false) as unread_count
      FROM chats c
      JOIN users u1 ON c.seller_id = u1.id
      JOIN users u2 ON c.buyer_id = u2.id
    `;
    
    let params = [req.user.id];
    
    // Если это АДМИН - показываем все чаты. Если юзер - только его.
    if (req.user.role !== 'admin') {
      query += ` WHERE c.buyer_id=$1 OR c.seller_id=$1`;
    }
    
    query += ` ORDER BY COALESCE((SELECT created_at FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1), c.created_at) DESC`;

    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (e) { 
    console.error('Ошибка получения чатов:', e);
    res.status(500).json({ error: 'Ошибка чатов' }); 
  }
});

// 2. ПОЛУЧИТЬ СООБЩЕНИЯ КОНКРЕТНОГО ЧАТА (и пометить как прочитанные)
router.get('/:id', auth, async (req, res) => {
  try {
    let query = "SELECT * FROM chats WHERE id=$1";
    let params = [req.params.id];
    
    // Если это НЕ админ, проверяем, что он участник чата
    if (req.user.role !== 'admin') {
      query += " AND (buyer_id=$2 OR seller_id=$2)";
      params.push(req.user.id);
    }
    
    const chat = (await pool.query(query, params)).rows[0];
    if (!chat) return res.status(403).json({ error: 'Нет доступа к этому чату' });

    await pool.query("UPDATE messages SET is_read = true WHERE chat_id=$1 AND sender_id != $2", [req.params.id, req.user.id]);
    const { rows } = await pool.query("SELECT * FROM messages WHERE chat_id=$1 ORDER BY created_at ASC", [req.params.id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Ошибка сообщений' }); }
});

// 3. ОТПРАВИТЬ СООБЩЕНИЕ
router.post('/:id', auth, async (req, res) => {
  const { text, media } = req.body;
  if (!text && !media) return res.status(400).json({ error: 'Пустое сообщение' });

  try {
    let query = "SELECT * FROM chats WHERE id=$1";
    let params = [req.params.id];
    
    // Если это НЕ админ, проверяем, что он участник чата
    if (req.user.role !== 'admin') {
      query += " AND (buyer_id=$2 OR seller_id=$2)";
      params.push(req.user.id);
    }
    
    const chat = (await pool.query(query, params)).rows[0];
    if (!chat) return res.status(403).json({ error: 'Нет доступа' });

    const id = 'm' + Date.now() + Math.floor(Math.random() * 1000); 
    
    // Если пишет Админ (Поддержка), мы можем добавить пометку
    let finalText = text || '';
    // Если хочешь, чтобы сообщения от админа выглядели иначе, можно добавить сюда префикс:
    // if (req.user.role === 'admin' && text) finalText = '🛡️ Поддержка: ' + text;

    await pool.query(
      `INSERT INTO messages (id, chat_id, sender_id, text, media, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, $6)`,
      [id, req.params.id, req.user.id, finalText, media || null, Date.now()]
    );
    res.json({ ok: true, id });
  } catch (e) { res.status(500).json({ error: 'Ошибка отправки' }); }
});

// 4. СОЗДАТЬ ЧАТ С ПОДДЕРЖКОЙ
router.post('/support', auth, async (req, res) => {
  try {
    // Ищем реального администратора в базе
    const admin = (await pool.query("SELECT id FROM users WHERE role='admin' LIMIT 1")).rows[0];
if (!admin) return res.status(500).json({ error: 'Администратор не найден' });
const adminId = admin.id; 
    
    // Ищем, есть ли уже открытый чат поддержки
    let chat = (await pool.query("SELECT * FROM chats WHERE buyer_id=$1 AND type='support'", [req.user.id])).rows[0];
    
    if (!chat) {
      const chatId = 'c' + Date.now();
      await pool.query(
        "INSERT INTO chats (id, type, seller_id, buyer_id, created_at) VALUES ($1, 'support', $2, $3, $4)",
        [chatId, adminId, req.user.id, Date.now()]
      );
      
      // Добавляем системное сообщение
      await pool.query(
        "INSERT INTO messages (id, chat_id, sender_id, text, is_system, is_read, created_at) VALUES ($1, $2, $3, $4, true, true, $5)",
        ['m' + Date.now(), chatId, adminId, '👋 Здравствуйте! Опишите вашу проблему, и поддержка ответит вам в ближайшее время.', Date.now()]
      );
      
      chat = { id: chatId };
    }
    res.json({ chatId: chat.id });
  } catch (e) { 
    console.error('Ошибка создания поддержки:', e);
    res.status(500).json({ error: 'Ошибка создания чата поддержки' }); 
  }
});

module.exports = router;
