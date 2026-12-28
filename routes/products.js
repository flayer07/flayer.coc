const express = require('express');
const { pool } = require('../db');
const router = express.Router();
const { auth } = require('../middleware/auth');

router.get('/', async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT p.*, u.name as seller_name FROM products p JOIN users u ON p.seller_id = u.id WHERE p.status='active' ORDER BY p.created_at DESC`);
    res.json(rows);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Ошибка базы' }); }
});

router.get('/code/:code', async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM products WHERE code=$1", [req.params.code]);
    if (!rows[0]) return res.status(404).json({ error: 'Товар с таким ID не найден' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: 'Ошибка базы' }); }
});

router.get('/seller/:id', async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM products WHERE seller_id=$1 AND status='active' ORDER BY created_at DESC", [req.params.id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

router.post('/', auth, async (req, res) => {
  const { title, description, price, image, game, category, game_data } = req.body;
  const numPrice = Number(price);
  if (!title || String(title).trim().length < 2) return res.status(400).json({ error: 'Введите название' });
  if (!Number.isFinite(numPrice) || numPrice <= 0) return res.status(400).json({ error: 'Некорректная цена' });

  try {
    let code = Math.floor(100000 + Math.random() * 900000).toString();
    let isUnique = false;
    while (!isUnique) {
      const check = await pool.query("SELECT id FROM products WHERE code=$1", [code]);
      if (check.rows.length === 0) isUnique = true;
      else code = Math.floor(100000 + Math.random() * 900000).toString();
    }

    const id = 'p' + Date.now() + Math.floor(Math.random() * 1000);
    const safeGameData = (game_data && typeof game_data === 'object') ? game_data : {};

    await pool.query(
      `INSERT INTO products (id, seller_id, title, description, price, image, code, game, category, game_data, created_at) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [id, req.user.id, String(title).trim(), description || '', numPrice, image || '', code, game || 'other', category || 'other', safeGameData, Date.now()]
    );
    
    res.json({ ok: true, id, code });
  } catch (e) { 
    console.error('[products] create', e);
    res.status(500).json({ error: 'Ошибка при создании товара' }); 
  }
});

router.delete('/:id', auth, async (req, res) => {
  try {
    await pool.query("DELETE FROM products WHERE id=$1 AND seller_id=$2", [req.params.id, req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка' }); }
});

module.exports = router;
