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

function sanitizeOrder(order) {
  return String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
}

function parsePageLimit(req) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 10));
  return { page, limit, offset: (page - 1) * limit };
}

function ensureValidId(value, name = 'id') {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, 'BAD_ID', `Invalid ${name}`);
  return id;
}

exports.list = async (req, res, next) => {
  const usePagination = req.query.page || req.query.limit;
  const order = sanitizeOrder(req.query.order || 'asc');

  const conn = await pool.getConnection();
  try {
    if (!usePagination) {
      const [rows] = await conn.query(
        `SELECT id, title, description
         FROM categories
         ORDER BY title ${order}`
      );
      return res.json({ items: rows });
    }

    const { page, limit, offset } = parsePageLimit(req);

    const [[{ total }]] = await conn.query(`SELECT COUNT(*) AS total FROM categories`);
    const [rows] = await conn.query(
      `SELECT id, title, description
       FROM categories
       ORDER BY title ${order}
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );

    res.json({ page, limit, total: Number(total || 0), items: rows });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.getById = async (req, res, next) => {
  let categoryId;
  try { categoryId = ensureValidId(req.params.id); } catch (e) { return next(e); }

  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.query(
      `SELECT id, title, description
       FROM categories
       WHERE id = ?`,
      [categoryId]
    );
    if (!rows.length) throw httpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    res.json(rows[0]);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.listPosts = async (req, res, next) => {
  let categoryId;
  try { categoryId = ensureValidId(req.params.id); } catch (e) { return next(e); }

  const { page, limit, offset } = parsePageLimit(req);
  const sort = req.query.sort === 'date' ? 'date' : 'likes';
  const order = sanitizeOrder(req.query.order || 'desc');
  const dateFrom = req.query.date_from ? String(req.query.date_from) : null;
  const dateTo = req.query.date_to ? String(req.query.date_to) : null;
  const statusFilter = req.query.status;

  const conn = await pool.getConnection();
  try {
    const [catRows] = await conn.query(`SELECT id, title, description FROM categories WHERE id = ?`, [categoryId]);
    if (!catRows.length) throw httpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');

    const where = ['pc.category_id = ?'];
    const params = [categoryId];

    if (isAdmin(req)) {
      if (statusFilter === 'active' || statusFilter === 'inactive') {
        where.push('p.status = ?');
        params.push(statusFilter);
      }
    } else if (req.user) {
      where.push(`(p.status = 'active' OR p.author_id = ?)`);
      params.push(req.user.id);
    } else {
      where.push(`p.status = 'active'`);
    }

    if (dateFrom) { where.push('p.published_at >= ?'); params.push(`${dateFrom} 00:00:00`); }
    if (dateTo) { where.push('p.published_at <= ?'); params.push(`${dateTo} 23:59:59`); }

    const whereSql = 'WHERE ' + where.join(' AND ');

    const countSql = `
      SELECT COUNT(DISTINCT p.id) AS total
      FROM posts p
      JOIN post_categories pc ON pc.post_id = p.id
      ${whereSql}
    `;
    const [[{ total }]] = await conn.query(countSql, params);

    const joinLikes = `
      LEFT JOIN (
        SELECT target_id AS post_id,
               SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS likes_score
        FROM likes
        WHERE target_type = 'post'
        GROUP BY target_id
      ) ls ON ls.post_id = p.id
    `;

    const sortSql = sort === 'date'
      ? `p.published_at ${order}`
      : `COALESCE(ls.likes_score, 0) ${order}, p.published_at DESC`;

    const sql = `
      SELECT
        p.id, p.author_id, p.title, p.content, p.status,
        p.published_at, p.updated_at,
        COALESCE(ls.likes_score, 0) AS likes_score
      FROM posts p
      JOIN post_categories pc ON pc.post_id = p.id
      ${joinLikes}
      ${whereSql}
      GROUP BY p.id
      ORDER BY ${sortSql}
      LIMIT ? OFFSET ?
    `;
    const [rows] = await conn.query(sql, [...params, limit, offset]);

    res.json({
      category: catRows[0],
      page,
      limit,
      total: Number(total || 0),
      items: rows.map(r => ({
        id: r.id,
        author_id: r.author_id,
        title: r.title,
        content: r.content,
        status: r.status,
        published_at: r.published_at,
        updated_at: r.updated_at,
        likes_score: Number(r.likes_score || 0),
      })),
    });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.create = async (req, res, next) => {
  if (!req.user || !isAdmin(req)) return next(httpError(403, 'FORBIDDEN', 'Admin only'));

  const { title, description } = req.body || {};
  if (!title || typeof title !== 'string' || !title.trim()) {
    return next(httpError(422, 'VALIDATION_ERROR', 'title is required'));
  }

  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(
      `INSERT INTO categories (title, description) VALUES (?, ?)`,
      [title.trim(), description ? String(description).trim() : null]
    );

    const [rows] = await conn.execute(
      `SELECT id, title, description FROM categories WHERE id = ?`,
      [r.insertId]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.update = async (req, res, next) => {
  if (!req.user || !isAdmin(req)) return next(httpError(403, 'FORBIDDEN', 'Admin only'));

  let categoryId;
  try { categoryId = ensureValidId(req.params.id); } catch (e) { return next(e); }

  const { title, description } = req.body || {};
  const hasTitle = typeof title === 'string';
  const hasDescription = typeof description !== 'undefined';

  if (!hasTitle && !hasDescription) {
    return next(httpError(422, 'VALIDATION_ERROR', 'Nothing to update'));
  }

  const fields = [];
  const params = [];
  if (hasTitle) {
    const v = title.trim();
    if (!v) return next(httpError(422, 'VALIDATION_ERROR', 'title cannot be empty'));
    fields.push('title = ?'); params.push(v);
  }
  if (hasDescription) {
    const v = description === null ? null : String(description).trim();
    fields.push('description = ?'); params.push(v);
  }

  const conn = await pool.getConnection();
  try {
    const [exists] = await conn.execute(`SELECT id FROM categories WHERE id = ?`, [categoryId]);
    if (!exists.length) throw httpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');

    params.push(categoryId);
    await conn.execute(`UPDATE categories SET ${fields.join(', ')} WHERE id = ?`, params);

    const [rows] = await conn.execute(
      `SELECT id, title, description FROM categories WHERE id = ?`,
      [categoryId]
    );
    res.json(rows[0]);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.remove = async (req, res, next) => {
  if (!req.user || !isAdmin(req)) return next(httpError(403, 'FORBIDDEN', 'Admin only'));

  let categoryId;
  try { categoryId = ensureValidId(req.params.id); } catch (e) { return next(e); }

  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(`DELETE FROM categories WHERE id = ?`, [categoryId]);
    if (r.affectedRows === 0) throw httpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};