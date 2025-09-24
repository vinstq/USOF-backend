'use strict';
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { pool } = require('../config/db');

const {
  JWT_SECRET = 'change_me',
  JWT_EXPIRES = '7d',
  APP_URL = 'http://localhost:3000',
  SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS,
  SMTP_FROM = 'no-reply@example.com',
  SALT_ROUNDS = '10'
} = process.env;

const httpError = (status, code, message) => {
  const e = new Error(message || code || 'Error'); e.status = status || 500; e.code = code || 'ERROR'; return e;
};
const safeUser = u => { if (!u) return null; const { password_hash, ...rest } = u; return rest; };
const signToken = payload => jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES });
const genTokenString = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256hex = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const transporter = nodemailer.createTransport({
  host: SMTP_HOST, port: Number(SMTP_PORT || 587),
  secure: String(SMTP_PORT) === '465',
  auth: { user: SMTP_USER, pass: SMTP_PASS },
});
async function sendMail({ to, subject, text, html }) {
  await transporter.sendMail({ from: SMTP_FROM, to, subject, text, html });
}

async function findUserByLogin(login) {
  const [rows] = await pool.query('SELECT * FROM users WHERE login=? LIMIT 1', [login]);
  return rows[0] || null;
}
async function findUserByEmail(email) {
  const [rows] = await pool.query('SELECT * FROM users WHERE email=? LIMIT 1', [email]);
  return rows[0] || null;
}
async function findUserByLoginOrEmail(x) {
  const [rows] = await pool.query('SELECT * FROM users WHERE login=? OR email=? LIMIT 1', [x, x]);
  return rows[0] || null;
}
async function createUser({ login, full_name, email, password_hash, role = 'user' }) {
  const [ins] = await pool.query(
    `INSERT INTO users (login, full_name, email, password_hash, role, email_confirmed)
     VALUES (?,?,?,?,?,0)`,
    [login, full_name, email, password_hash, role]
  );
  const [rows] = await pool.query('SELECT * FROM users WHERE id=?', [ins.insertId]);
  return rows[0];
}

function buildConfirmEmailUrl(rawToken) {
  return `${APP_URL}/api/auth/confirm-email/${encodeURIComponent(rawToken)}`;
}
async function createEmailVerificationToken(userId) {
  const raw = crypto.randomBytes(32).toString('hex');     
  const hash = sha256hex(raw);                             
  await pool.query(
    `INSERT INTO email_verification_tokens (token_hash, user_id, expires_at)
     VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 24 HOUR))`,
    [hash, userId]
  );
  return raw;
}
async function findValidEmailToken(raw) {
  const hash = sha256hex(raw);
  const [rows] = await pool.query(
    `SELECT user_id FROM email_verification_tokens
      WHERE token_hash=? AND used_at IS NULL AND expires_at > NOW() LIMIT 1`,
    [hash]
  );
  return rows[0] || null;
}
async function markEmailTokenUsed(raw) {
  const hash = sha256hex(raw);
  await pool.query(`UPDATE email_verification_tokens SET used_at=NOW() WHERE token_hash=?`, [hash]);
}

function buildResetPasswordUrl(rawToken) {
  return `${APP_URL}/api/auth/password-reset/${encodeURIComponent(rawToken)}`;
}
async function createPasswordResetToken(userId) {
  const raw = genTokenString(32); 
  await pool.query(
    `INSERT INTO password_reset_tokens (token, user_id, expires_at)
     VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))`,
    [raw, userId]
  );
  return raw;
}
async function findPasswordResetToken(raw) {
  const [rows] = await pool.query(
    `SELECT user_id, used_at, expires_at
       FROM password_reset_tokens
      WHERE token=? LIMIT 1`, [raw]
  );
  return rows[0] || null;
}
async function markPasswordResetTokenUsed(raw) {
  await pool.query(`UPDATE password_reset_tokens SET used_at=NOW() WHERE token=?`, [raw]);
}

exports.register = async (req, res, next) => {
  try {
    const { login, full_name, email, password, role } = req.body || {};
    if (!login || !full_name || !email || !password)
      throw httpError(400, 'VALIDATION_ERROR', 'login, full_name, email, password — обов’язкові');

    const [existsLogin, existsEmail] = await Promise.all([findUserByLogin(login), findUserByEmail(email)]);
    if (existsLogin) throw httpError(409, 'LOGIN_TAKEN', 'Такий login вже використовується');
    if (existsEmail) throw httpError(409, 'EMAIL_TAKEN', 'Такий email вже використовується');

    const password_hash = await bcrypt.hash(password, Number(SALT_ROUNDS) || 10);
    const newUser = await createUser({
      login, full_name, email, password_hash, role: role === 'admin' ? 'admin' : 'user'
    });

    const emailTokenRaw = await createEmailVerificationToken(newUser.id);
    const confirmUrl = buildConfirmEmailUrl(emailTokenRaw);

    await sendMail({
      to: newUser.email,
      subject: 'Confirm your email',
      text: `Hello ${newUser.full_name || newUser.login}, confirm: ${confirmUrl}`,
      html: `<p>Hello ${newUser.full_name || newUser.login}, confirm your email:</p>
             <p><a href="${confirmUrl}">${confirmUrl}</a></p>`
    });

    return res.status(201).json({
      message: 'Користувача створено. Перевірте email для підтвердження.',
      data: safeUser(newUser),
      meta: { confirm_url: confirmUrl }
    });
  } catch (err) { next(err); }
};

exports.confirmEmail = async (req, res, next) => {
  try {
    
    const raw = String(req.params.token || '');
    if (!/^[a-f0-9]{64}$/i.test(raw)) throw httpError(400, 'INVALID_TOKEN', 'Некоректний токен');

    const t = await findValidEmailToken(raw);
    if (!t) throw httpError(400, 'INVALID_TOKEN', 'Токен недійсний або прострочений');

    await pool.query('UPDATE users SET email_confirmed=1 WHERE id=?', [t.user_id]);
    await markEmailTokenUsed(raw);

    return res.status(204).end();
  } catch (err) { next(err); }
};

exports.login = async (req, res, next) => {
  try {
    const { loginOrEmail, password } = req.body || {};
    if (!loginOrEmail || !password) throw httpError(400, 'VALIDATION_ERROR', 'loginOrEmail і password — обов’язкові');

    const user = await findUserByLoginOrEmail(loginOrEmail);
    if (!user) throw httpError(401, 'INVALID_CREDENTIALS', 'Невірний логін/пароль');

    if (!user.email_confirmed) throw httpError(403, 'EMAIL_NOT_CONFIRMED', 'Підтвердіть email перед входом');

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) throw httpError(401, 'INVALID_CREDENTIALS', 'Невірний логін/пароль');

    const token = signToken({ id: user.id, role: user.role, login: user.login });
    res.json({ message: 'Успішний вхід', data: { token, user: safeUser(user) } });
  } catch (err) { next(err); }
};

exports.requestPasswordReset = async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (!email) throw httpError(400, 'BAD_FIELD', 'email is required');

    const user = await findUserByEmail(email);
    if (!user) return res.json({ message: 'Якщо email існує, лист надіслано' });

    const raw = await createPasswordResetToken(user.id);
    const resetUrl = buildResetPasswordUrl(raw);

    await sendMail({
      to: user.email,
      subject: 'Password reset',
      text: `Reset your password: ${resetUrl}`,
      html: `<p>Reset link: <a href="${resetUrl}">${resetUrl}</a></p>`
    });

    return res.json({ message: 'Якщо email існує, лист надіслано', meta: { reset_url: resetUrl } });
  } catch (err) { next(err); }
};

exports.resetPassword = async (req, res, next) => {
  try {
    const { token } = req.params;
    const { password } = req.body || {};
    if (!token) throw httpError(400, 'BAD_FIELD', 'Missing token');
    if (!password || password.length < 6) throw httpError(400, 'BAD_FIELD', 'Invalid password');

    const t = await findPasswordResetToken(token);
    if (!t) throw httpError(400, 'INVALID_TOKEN', 'Invalid password reset token');
    if (t.used_at) throw httpError(400, 'TOKEN_USED', 'This token has already been used');
    if (new Date(t.expires_at) <= new Date()) throw httpError(400, 'TOKEN_EXPIRED', 'Password reset token has expired');

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const hash = await bcrypt.hash(password, 10);
      await conn.query('UPDATE users SET password_hash=? WHERE id=?', [hash, t.user_id]);
      await conn.query('UPDATE password_reset_tokens SET used_at=NOW() WHERE token=?', [token]);
      await conn.commit();
    } catch (e) {
      await conn.rollback(); throw e;
    } finally { conn.release(); }

    return res.status(200).json({ ok: true });
  } catch (err) { next(err); }
};

exports.me = async (req, res, next) => {
  try {
    if (!req.user) throw httpError(401, 'UNAUTHORIZED', 'Unauthorized');
    const [rows] = await pool.query('SELECT * FROM users WHERE id=?', [req.user.id]);
    const user = rows[0]; if (!user) throw httpError(404, 'NOT_FOUND', 'Користувача не знайдено');
    res.json({ data: safeUser(user) });
  } catch (err) { next(err); }
};

exports.logout = async (_req, res) => {
  return res.status(204).end();
};
