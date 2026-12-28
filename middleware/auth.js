const jwt = require('jsonwebtoken');
const { pool } = require('../db');

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET не задан в .env');
}
const SECRET = process.env.JWT_SECRET;

const auth = async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Требуется Bearer-токен' });
  }
  const token = header.slice(7).trim();
  if (!token) return res.status(401).json({ error: 'Пустой токен' });

  let decoded;
  try {
    decoded = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
  } catch (e) {
    const reason = e.name === 'TokenExpiredError' ? 'expired' : 'invalid';
    console.warn('[auth] bad token', { ip: req.ip, reason });
    return res.status(401).json({ error: 'Токен недействителен', reason });
  }

  try {
    const { rows } = await pool.query(
      'SELECT id, role, is_blocked, is_frozen, token_version FROM users WHERE id=$1',
      [decoded.id]
    );
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
    if (user.is_blocked) return res.status(403).json({ error: 'Аккаунт заблокирован' });

    const dbTv = Number(user.token_version ?? 1);
    const tokTv = Number(decoded.tv ?? 1);
    if (tokTv !== dbTv) {
      return res.status(401).json({ error: 'Сессия устарела, войдите заново', reason: 'revoked' });
    }

    req.user = {
      id: user.id,
      role: user.role,
      is_frozen: user.is_frozen,
    };
    next();
  } catch (e) {
    console.error('[auth] db error', e.message);
    res.status(500).json({ error: 'Внутренняя ошибка' });
  }
};

module.exports = { auth };
