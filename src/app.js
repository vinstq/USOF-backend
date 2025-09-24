require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');

const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const postRoutes = require('./routes/postRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const commentRoutes = require('./routes/commentRoutes');

const { errorHandler } = require('./middlewares/errors');

const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

const uploadsDir = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');

ensureDir(uploadsDir);
ensureDir(path.join(uploadsDir, 'avatars'));
ensureDir(path.join(uploadsDir, 'post-images'));

app.use('/uploads', express.static(uploadsDir));

app.get('/api/health', (req, res) => {
  res.status(200).json({ ok: true, uptime: process.uptime() });
});

app.use('/api/auth', (req, res, next) => {
  console.log('[HIT /api/auth]', req.method, req.originalUrl);
  next();
}, authRoutes);

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/comments', commentRoutes);

app.use('/api', (req, res, next) => {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: 'Route not found' }
  });
});

app.use((err, req, res, next) => {
  if (process.env.NODE_ENV !== 'test') {
    console.error('ERR ▶', {
      code: err.code,
      status: err.status,
      message: err.message,
      method: req.method,
      path: req.originalUrl,
      params: req.params,
      query: req.query,
      body: req.body,
      stack: (err.stack || '').split('\n').slice(0, 5).join('\n'),
    });
  }
  next(err);
});

app.use(errorHandler);

module.exports = app;

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}
