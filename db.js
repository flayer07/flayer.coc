require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  // Увеличиваем время ожидания соединения до 30 секунд
  connectionTimeoutMillis: 30000, 
  // Отключаем неактивные соединения через 30 секунд (это нормально)
  idleTimeoutMillis: 30000, 
  keepAlive: true,
});

pool.on('error', (err) => {
  console.error('Неожиданная ошибка пула:', err.message);
});

module.exports = { pool };