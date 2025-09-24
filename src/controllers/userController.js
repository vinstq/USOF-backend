const path = require('path');
const fs = require('fs');
const bcrypt = require('bcrypt');
const { pool } = require('../config/db');

function httpError(status, code, message, details) {
  const err = new Error(message || code || 'Error');
  err.status = status || 500;
  err.code = code || 'ERROR';
  if (details !== undefined) err.details = details;
  return err;
}

function isAdmin(req) {
  return req.user && req.user.role === 'admin';
}

function isSelf(req, userId) {
  return req.user && Number(req.user.id) === Number(userId);
}

function sanitizeOrder(order) {
  return String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
}

function parsePageLimit(req) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 10));
  return { page, limit, offset: (page - 1) * limit };
}

function shapeUserPublic(row, baseUrlPrefix = '') {
  const avatarUrl = row.avatar_path
    ? baseUrlPrefix + '/uploads/' + normalizeUploadPath(row.avatar_path)
    : null;

  return {
    id: row.id,
    login: row.login,
    full_name: row.full_name,
    avatarUrl,
    rating: Number(row.rating || 0),
    role: row.role,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function shapeUserPrivate(row, baseUrlPrefix = '') {
  const u = shapeUserPublic(row, baseUrlPrefix);
  return {
    ...u,
    email: row.email,
    email_confirmed: !!row.email_confirmed,
  };
}

function normalizeUploadPath(p) {
  if (!p) return p;
  const clean = p.replace(/\\/g, '/');
  if (clean.startsWith('uploads/')) return clean.substring('uploads/'.length);
  return clean;
}

async function computeUserRating(conn, userId) {
  const [rows] = await conn.query(
    `
    SELECT COALESCE(SUM(score), 0) AS rating FROM (
      SELECT p.author_id AS user_id,
             SUM(CASE WHEN l.type='like' THEN 1 WHEN l.type='dislike' THEN -1 ELSE 0 END) AS score
      FROM likes l
      JOIN posts p ON l.target_type='post' AND l.target_id=p.id
      GROUP BY p.author_id
      UNION ALL
      SELECT c.author_id AS user_id,
             SUM(CASE WHEN l.type='like' THEN 1 WHEN l.type='dislike' THEN -1 ELSE 0 END) AS score
      FROM likes l
      JOIN comments c ON l.target_type='comment' AND l.target_id=c.id
      GROUP BY c.author_id
    ) t
    WHERE t.user_id = ?;
    `,
    [userId]
  );
  return Number(rows[0]?.rating || 0);
}

function tryUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (_) {}
}

function uploadsRoot() {
  return process.env.UPLOADS_DIR || 'uploads';
}

function avatarAbsolutePath(avatarPath) {
  const root = uploadsRoot();
  const normalized = normalizeUploadPath(avatarPath || '');
  return path.join(root, normalized);
}

exports.list = async (req, res, next) => {
  if (!req.user || !isAdmin(req)) return next(httpError(403, 'FORBIDDEN', 'Admin only'));

  const { page, limit, offset } = parsePageLimit(req);
  const sort = ['rating', 'date', 'login'].includes(String(req.query.sort)) ? String(req.query.sort) : 'rating';
  const order = sanitizeOrder(req.query.order || 'desc');
  const q = (req.query.q || '').trim();

  const conn = await pool.getConnection();
  try {
    const ratingJoin = `
      LEFT JOIN (
        SELECT user_id, SUM(score) AS rating
        FROM (
          SELECT p.author_id AS user_id,
                 SUM(CASE WHEN l.type='like' THEN 1 WHEN l.type='dislike' THEN -1 ELSE 0 END) AS score
          FROM likes l
          JOIN posts p ON l.target_type='post' AND l.target_id=p.id
          GROUP BY p.author_id
          UNION ALL
          SELECT c.author_id AS user_id,
                 SUM(CASE WHEN l.type='like' THEN 1 WHEN l.type='dislike' THEN -1 ELSE 0 END) AS score
          FROM likes l
          JOIN comments c ON l.target_type='comment' AND l.target_id=c.id
          GROUP BY c.author_id
        ) x
        GROUP BY user_id
      ) r ON r.user_id = u.id
    `;

    const where = [];
    const params = [];
    if (q) {
      where.push('(u.login LIKE ? OR u.full_name LIKE ? OR u.email LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

    const [countRows] = await conn.query(`SELECT COUNT(*) AS total FROM users u ${whereSql}`, params);
    const total = Number(countRows[0].total || 0);

    let sortSql = `COALESCE(r.rating, 0) ${order}, u.created_at DESC`;
    if (sort === 'date') sortSql = `u.created_at ${order}`;
    if (sort === 'login') sortSql = `u.login ${order}`;

    const [rows] = await conn.query(
      `
      SELECT
        u.id, u.login, u.full_name, u.email, u.email_confirmed, u.avatar_path,
        COALESCE(r.rating, 0) AS rating,
        u.role, u.created_at, u.updated_at
      FROM users u
      ${ratingJoin}
      ${whereSql}
      ORDER BY ${sortSql}
      LIMIT ? OFFSET ?
      `,
      [...params, limit, offset]
    );

    const baseUrl = process.env.APP_URL || '';
    const items = rows.map((r) => ({
      ...shapeUserPrivate(r, baseUrl),
    }));

    res.json({ page, limit, total, items });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.getById = async (req, res, next) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid user id'));

  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.query(
      `SELECT id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at
       FROM users WHERE id = ?`,
      [userId]
    );
    if (!rows.length) throw httpError(404, 'USER_NOT_FOUND', 'User not found');

    const rating = await computeUserRating(conn, userId);
    rows[0].rating = rating;

    const baseUrl = process.env.APP_URL || '';
    const dto = isAdmin(req) || isSelf(req, userId)
      ? shapeUserPrivate(rows[0], baseUrl)
      : shapeUserPublic(rows[0], baseUrl);

    res.json(dto);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.create = async (req, res, next) => {
  if (!req.user || !isAdmin(req)) return next(httpError(403, 'FORBIDDEN', 'Admin only'));

  const { login, full_name, email, password, role } = req.body || {};
  if (!login || typeof login !== 'string' || !full_name || typeof full_name !== 'string' ||
      !email || typeof email !== 'string' || !password || typeof password !== 'string') {
    return next(httpError(422, 'VALIDATION_ERROR', 'login, full_name, email, password are required'));
  }
  const normRole = role === 'admin' ? 'admin' : 'user';

  const password_hash = await bcrypt.hash(password, 10);

  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(
      `INSERT INTO users (login, password_hash, full_name, email, email_confirmed, role)
       VALUES (?, ?, ?, ?, 1, ?)`,
      [login.trim(), password_hash, full_name.trim(), email.trim(), normRole]
    );

    const [rows] = await conn.execute(
      `SELECT id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at
       FROM users WHERE id = ?`,
      [r.insertId]
    );
    const baseUrl = process.env.APP_URL || '';
    res.status(201).json(shapeUserPrivate(rows[0], baseUrl));
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.update = async (req, res, next) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid user id'));
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const { full_name, email, password, role } = req.body || {};
  const isActorAdmin = isAdmin(req);
  const isActorSelf = isSelf(req, userId);

  if (!isActorAdmin && !isActorSelf) {
    return next(httpError(403, 'FORBIDDEN', 'Only owner or admin can update user'));
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [exists] = await conn.execute(
      `SELECT id, email FROM users WHERE id = ?`,
      [userId]
    );
    if (!exists.length) {
      await conn.rollback();
      return next(httpError(404, 'USER_NOT_FOUND', 'User not found'));
    }

    const fields = [];
    const params = [];

    if (typeof full_name === 'string') {
      const v = full_name.trim();
      if (!v) return next(httpError(422, 'VALIDATION_ERROR', 'full_name cannot be empty'));
      fields.push('full_name = ?'); params.push(v);
    }

    if (typeof email === 'string') {
      const v = email.trim();
      if (!v) return next(httpError(422, 'VALIDATION_ERROR', 'email cannot be empty'));
      fields.push('email = ?'); params.push(v);
      if (!isActorAdmin) {
        fields.push('email_confirmed = 0');
      }
    }

    if (typeof password === 'string') {
      const v = password;
      if (v.length < 6) return next(httpError(422, 'VALIDATION_ERROR', 'password must be at least 6 chars'));
      const hash = await bcrypt.hash(v, 10);
      fields.push('password_hash = ?'); params.push(hash);
    }

    if (typeof role === 'string') {
      if (!isActorAdmin) {
        await conn.rollback();
        return next(httpError(403, 'FORBIDDEN', 'Only admin can change role'));
      }
      const normRole = role === 'admin' ? 'admin' : 'user';
      fields.push('role = ?'); params.push(normRole);
    }

    if (fields.length === 0) {
      await conn.rollback();
      return next(httpError(422, 'VALIDATION_ERROR', 'Nothing to update'));
    }

    params.push(userId);
    await conn.execute(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, params);

    await conn.commit();

    const [rows] = await conn.execute(
      `SELECT id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at
       FROM users WHERE id = ?`,
      [userId]
    );

    const baseUrl = process.env.APP_URL || '';
    const dto = (isActorAdmin || isActorSelf)
      ? shapeUserPrivate(rows[0], baseUrl)
      : shapeUserPublic(rows[0], baseUrl);

    res.json(dto);
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    next(err);
  } finally {
    conn.release();
  }
};

exports.updateAvatar = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  if (!req.file) {
    return next(httpError(400, 'UPLOAD_REQUIRED', 'avatar file is required'));
  }

  let storedPath = req.file.path.replace(/\\/g, '/');
  const root = uploadsRoot().replace(/\\/g, '/');
  if (storedPath.startsWith(root + '/')) {
    storedPath = storedPath.substring(root.length + 1);
  } else if (storedPath.startsWith('uploads/')) {
    storedPath = storedPath.substring('uploads/'.length);
  }

  const conn = await pool.getConnection();
  try {
    const [rowsOld] = await conn.execute(`SELECT avatar_path FROM users WHERE id = ?`, [req.user.id]);
    if (!rowsOld.length) return next(httpError(404, 'USER_NOT_FOUND', 'User not found'));

    const oldPathAbs = avatarAbsolutePath(rowsOld[0].avatar_path);

    await conn.execute(`UPDATE users SET avatar_path = ? WHERE id = ?`, [storedPath, req.user.id]);

    if (rowsOld[0].avatar_path) {
      tryUnlink(oldPathAbs);
    }

    const [rows] = await conn.execute(
      `SELECT id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at
       FROM users WHERE id = ?`,
      [req.user.id]
    );

    const baseUrl = process.env.APP_URL || '';
    const dto = shapeUserPrivate(rows[0], baseUrl);
    res.json(dto);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.remove = async (req, res, next) => {
  if (!req.user || !isAdmin(req)) return next(httpError(403, 'FORBIDDEN', 'Admin only'));

  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid user id'));

  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(`DELETE FROM users WHERE id = ?`, [userId]);
    res.json({ deleted: r.affectedRows > 0 });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};