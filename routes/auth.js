const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../db');
const router = express.Router();
const SECRET = process.env.JWT_SECRET || 'flayer_super_secret';
const { auth } = require('../middleware/auth');

router.post('/register', async (req, res) => {
  const { login, name, password } = req.body;
  if (!login || !password) return res.status(400).json({ error: 'Логин и пароль обязательны' });
  if (String(password).length < 4) return res.status(400).json({ error: 'Пароль слишком короткий (минимум 4 символа)' });
  if (String(login).length < 3) return res.status(400).json({ error: 'Логин слишком короткий' });

  try {
    const hash = await bcrypt.hash(password, 10);
    const id = 'u' + Date.now() + Math.floor(Math.random() * 1000);
    const finalName = name || ('Игрок_' + Math.floor(Math.random() * 10000));

    await pool.query(
      `INSERT INTO users (id, login, name, password_hash, created_at, role, last_login_change, token_version)
       VALUES ($1,$2,$3,$4,$5,'user',$6, 1)`,
      [id, login, finalName, hash, Date.now(), Date.now()]
    );

    const token = jwt.sign({ id, role: 'user', tv: 1 }, SECRET, { expiresIn: '7d' });
    res.json({
      token,
      user: { id, login, name: finalName, balance: 0, role: 'user', avatar: null }
    });
  } catch (e) {
    console.error('[REGISTER ERROR]', e);
    if (e.code === '23505') return res.status(400).json({ error: 'Этот логин уже занят' });
    res.status(500).json({ error: 'Ошибка базы: ' + e.message });
  }
});
router.post('/login', async (req, res) => {
  const { login, password, pwd2 } = req.body;
  if (!login || !password) return res.status(400).json({ error: 'Введите логин и пароль' });

  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE login=$1', [login]);
    const user = rows[0];
    if (!user) return res.status(400).json({ error: 'Неверный логин или пароль' });

    if (user.role === 'admin') {
      const { rows: s1 } = await pool.query("SELECT value FROM settings WHERE key='admin_pwd1'");
      const { rows: s2 } = await pool.query("SELECT value FROM settings WHERE key='admin_pwd2'");
      if (!s1[0]?.value || !s2[0]?.value) {
        return res.status(500).json({ error: 'Пароли администратора не настроены в settings' });
      }
      if (password !== s1[0].value || pwd2 !== s2[0].value) {
        return res.status(400).json({ error: 'Неверные пароли администратора' });
      }
    } else if (user.role === 'flyer') {
      const { rows: s } = await pool.query("SELECT value FROM settings WHERE key='flyer_pwd'");
      if (!s[0]?.value) return res.status(500).json({ error: 'Пароль Flyer не настроен в settings' });
      if (password !== s[0].value) return res.status(400).json({ error: 'Неверный пароль Flyer' });
    } else {
      // ГЛАВНОЕ ИСПРАВЛЕНИЕ: проверяем, что хеш пароля вообще есть
      if (!user.password_hash) {
        console.error('[LOGIN] У пользователя нет password_hash:', user.id, user.login);
        return res.status(400).json({ error: 'Неверный логин или пароль' });
      }
      const ok = await bcrypt.compare(password, user.password_hash);
      if (!ok) return res.status(400).json({ error: 'Неверный логин или пароль' });
    }

    if (user.is_blocked) return res.status(403).json({ error: 'Аккаунт заблокирован' });

    const tv = user.token_version ?? 1;
    const token = jwt.sign({ id: user.id, role: user.role, tv }, SECRET, { expiresIn: '7d' });

    res.json({
      token,
      user: {
        id: user.id,
        login: user.login,
        name: user.name,
        balance: user.balance,
        role: user.role,
        avatar: user.avatar
      }
    });
  } catch (e) {
    console.error('[LOGIN ERROR]', e); // смотрите логи хостинга — тут будет реальная причина
    res.status(500).json({ error: 'Плохое соединение с интернетом' });
  }
});

// 3. ПОЛУЧИТЬ СЕБЯ
router.get('/me', auth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, login, name, balance, role, avatar, kyc_status, is_blocked, created_at, last_login_change, deals FROM users WHERE id=$1', [req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Не найден' });
    if (rows[0].is_blocked) return res.status(403).json({ error: 'Заблокирован' });
    res.json({ user: rows[0] });
  } catch (e) { res.status(401).json({ error: 'Нет доступа' }); }
});

// 4. ПОИСК ПРОДАВЦА ПО ЛОГИНУ
router.get('/find/:login', async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT id, login, name, avatar FROM users WHERE login=$1", [req.params.login]);
    if (!rows[0]) return res.status(404).json({ error: 'Не найден' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: 'Попробуйте еще раз' }); }
});

// 5. ПРОФИЛЬ ПРОДАВЦА (Публичный)
router.get('/profile/:id', async (req, res) => {
  try {
    const user = (await pool.query("SELECT id, login, name, avatar, created_at, deals FROM users WHERE id=$1", [req.params.id])).rows[0];
    if (!user) return res.status(404).json({ error: 'Не найден' });
    const stats = { rating: 5.0, dealsCount: user.deals || 0, successRate: 100 };
    res.json({ user, stats });
  } catch (e) { res.status(500).json({ error: 'Попробуйте еще раз' }); }
});

// 6. ОБНОВЛЕНИЕ ПРОФИЛЯ
router.post('/update', auth, async (req, res) => {
  const { name, phone, avatar, newPassword } = req.body;
  try {
    if (newPassword) {
      const hash = await bcrypt.hash(newPassword, 10);
      await pool.query("UPDATE users SET password_hash=$1 WHERE id=$2", [hash, req.user.id]);
    }
    await pool.query("UPDATE users SET name=$1, phone=$2, avatar=COALESCE($3, avatar) WHERE id=$4", [name, phone, avatar, req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Попробуйте еще раз' }); }
});

// 7. СМЕНА ЛОГИНА (Раз в 4 дня)
router.post('/change-login', auth, async (req, res) => {
  const { newLogin } = req.body;
  try {
    const u = (await pool.query("SELECT last_login_change FROM users WHERE id=$1", [req.user.id])).rows[0];
    if (Date.now() - Number(u.last_login_change) < 4 * 86400000) return res.status(400).json({ error: 'Смена логина доступна раз в 4 дня' });
    await pool.query("UPDATE users SET login=$1, last_login_change=$2 WHERE id=$3", [newLogin, Date.now(), req.user.id]);
    res.json({ ok: true });
  } catch (e) { 
    if (e.code === '23505') return res.status(400).json({ error: 'Логин занят' });
    res.status(500).json({ error: 'Попробуйте еще раз' }); 
  }
});

module.exports = router;
