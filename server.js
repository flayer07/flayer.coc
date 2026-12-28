require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');

const app = express();

// Разрешаем запросы с фронтенда
app.use(cors());

// Увеличиваем лимит для Base64 картинок (50 Мегабайт)
app.use(express.json({ limit: '50mb' })); 

// Раздаем статику (наш index.html)
app.use(express.static(path.join(__dirname, 'public')));

// ВАЖНО: Раздаем папку uploads, чтобы картинки открывались по ссылке /uploads/...
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Подключаем роуты
app.use('/api/auth', require('./routes/auth'));
app.use('/api/products', require('./routes/products'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/chats', require('./routes/chats'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/promocodes', require('./routes/promocodes'));
app.use('/api/withdrawals', require('./routes/withdrawals'));
app.use('/api/reviews', require('./routes/reviews'));
app.use('/api/users', require('./routes/users'));
// ВАЖНО: Добавляем роут загрузки файлов


// Если запрос начинается с /api, но не совпал ни с одним роутом — возвращаем JSON
app.use('/api', (req, res) => res.status(404).json({ error: 'API метод не найден' }));

// Все остальные запросы отправляем на фронтенд (SPA)
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// Глобальный обработчик ошибок
app.use((err, req, res, next) => {
  console.error('Ошибка сервера:', err);
  res.status(500).json({ error: 'Плохое соеденение с Интернетом, повторите еще раз' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`✅ Сервер запущен на порту ${PORT}`));
