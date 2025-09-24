const { pool } = require('../config/db');
function httpError(status, code, message, details) {
  const err = new Error(message || code || 'Error');
  err.status = status || 500;
  err.code = code || 'ERROR';
  if (details) err.details = details;
  return err;
}

function parseIdsCsv(csv) {
  if (!csv) return [];
  return String(csv)
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function bool(v) {
  return !!v;
}

function isAdmin(req) {
  return req.user && req.user.role === 'admin';
}

function isOwner(req, entity) {
  return req.user && entity && Number(entity.author_id) === Number(req.user.id);
}

function sanitizeOrder(order) {
  return String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
}

function parsePageLimit(req) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 10));
  return { page, limit, offset: (page - 1) * limit };
}

async function loadPostOr404(conn, postId) {
  const [rows] = await conn.execute(
    `SELECT p.*
     FROM posts p
     WHERE p.id = ?`,
    [postId]
  );
  if (rows.length === 0) throw httpError(404, 'POST_NOT_FOUND', 'Post not found');
  return rows[0];
}

async function canViewPost(req, postRow) {
  if (postRow.status === 'active') return true;
  if (!req.user) return false;
  return isOwner(req, postRow) || isAdmin(req);
}

async function ensurePostViewAllowedOr404(req, conn, postId) {
  const post = await loadPostOr404(conn, postId);
  const allowed = await canViewPost(req, post);
  if (!allowed) throw httpError(404, 'POST_NOT_FOUND', 'Post not found');
  return post;
}

async function getLikesSummary(conn, postId) {
  const [rows] = await conn.execute(
    `SELECT
        SUM(CASE WHEN type='like' THEN 1 ELSE 0 END) AS likes,
        SUM(CASE WHEN type='dislike' THEN 1 ELSE 0 END) AS dislikes,
        SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS score
     FROM likes
     WHERE target_type = 'post' AND target_id = ?`,
    [postId]
  );
  return {
    likes: Number(rows[0].likes || 0),
    dislikes: Number(rows[0].dislikes || 0),
    score: Number(rows[0].score || 0),
  };
}

exports.list = async (req, res, next) => {
  const page   = Math.max(1, parseInt(req.query.page, 10)  || 1);
  const limit  = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 10));
  const offset = (page - 1) * limit;
  const sort = req.query.sort === 'date' ? 'date' : 'likes';
  const order = sanitizeOrder(req.query.order || 'desc');
  const categories = parseIdsCsv(req.query.categories);
  const dateFrom = req.query.date_from ? String(req.query.date_from) : null;
  const dateTo = req.query.date_to ? String(req.query.date_to) : null;
  const statusFilter = req.query.status;

  const conn = await pool.getConnection();
  try {
    const where = [];
    const params = [];

    if (isAdmin(req)) {
      if (statusFilter === 'active' || statusFilter === 'inactive') {
        where.push('p.status = ?');
        params.push(statusFilter);
      }
    } else if (req.user) {
      where.push('(p.status = "active" OR p.author_id = ?)');
      params.push(req.user.id);
    } else {
      where.push('p.status = "active"');
    }

    if (dateFrom) {
      where.push('p.published_at >= ?');
      params.push(dateFrom + ' 00:00:00');
    }
    if (dateTo) {
      where.push('p.published_at <= ?');
      params.push(dateTo + ' 23:59:59');
    }

    let joinCategories = '';
    if (categories.length > 0) {
      joinCategories = 'JOIN post_categories pc ON pc.post_id = p.id';
      where.push(`pc.category_id IN (${categories.map(() => '?').join(',')})`);
      params.push(...categories);
    }

    const joinLikes = `
      LEFT JOIN (
        SELECT target_id AS post_id,
               SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS likes_score
        FROM likes
        WHERE target_type = 'post'
        GROUP BY target_id
      ) ls ON ls.post_id = p.id`;

    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

    const countSql = `
      SELECT COUNT(DISTINCT p.id) AS total
      FROM posts p
      ${joinCategories}
      ${whereSql}`;
    const [countRows] = await conn.query(countSql, params);
    const total = Number(countRows[0]?.total || 0);

    const sortSql =
      sort === 'date' ? `p.published_at ${order}` : `COALESCE(ls.likes_score, 0) ${order}, p.published_at DESC`;

    const sql = `
      SELECT
        p.id, p.author_id, p.title, p.content, p.status,
        p.published_at, p.updated_at,
        COALESCE(ls.likes_score, 0) AS likes_score
      FROM posts p
      ${joinCategories}
      ${joinLikes}
      ${whereSql}
      GROUP BY p.id
      ORDER BY ${sortSql}
      LIMIT ${limit} OFFSET ${offset}`;

    const [rows] = await conn.query(sql, params);

    res.json({
      page,
      limit,
      total,
      items: rows.map((r) => ({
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

exports.getById = async (req, res, next) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const conn = await pool.getConnection();
  try {
    const post = await ensurePostViewAllowedOr404(req, conn, postId);
    const likes = await getLikesSummary(conn, postId);

    res.json({
      ...post,
      likes,
    });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.listComments = async (req, res, next) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const conn = await pool.getConnection();
  try {
    const post = await loadPostOr404(conn, postId);
    const allowed = await canViewPost(req, post);
    if (!allowed) throw httpError(404, 'POST_NOT_FOUND', 'Post not found');

    const where = ['c.post_id = ?'];
    const params = [postId];

    if (post.status === 'active') {
      where.push(`c.status = 'active'`);
    } else {

    }

    const [rows] = await conn.execute(
      `SELECT c.id, c.post_id, c.author_id, c.content, c.status, c.published_at, c.updated_at
       FROM comments c
       WHERE ${where.join(' AND ')}
       ORDER BY c.published_at ASC`,
      params
    );

    res.json({ items: rows });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.addComment = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const { content } = req.body || {};
  if (!content || typeof content !== 'string' || content.trim().length === 0) {
    return next(httpError(422, 'VALIDATION_ERROR', 'Content is required'));
  }

  const conn = await pool.getConnection();
  try {
    const post = await loadPostOr404(conn, postId);

    if (post.status !== 'active' && !(isOwner(req, post) || isAdmin(req))) {
      throw httpError(403, 'POST_INACTIVE', 'Cannot comment inactive post');
    }

    const [r] = await conn.execute(
      `INSERT INTO comments (post_id, author_id, content, status)
       VALUES (?, ?, ?, 'active')`,
      [postId, req.user.id, content.trim()]
    );

    const [rows] = await conn.execute(
      `SELECT id, post_id, author_id, content, status, published_at, updated_at
       FROM comments WHERE id = ?`,
      [r.insertId]
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.getCategories = async (req, res, next) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const conn = await pool.getConnection();
  try {
    const post = await ensurePostViewAllowedOr404(req, conn, postId);

    const [rows] = await conn.execute(
      `SELECT c.id, c.title, c.description
       FROM post_categories pc
       JOIN categories c ON c.id = pc.category_id
       WHERE pc.post_id = ?
       ORDER BY c.title ASC`,
      [post.id]
    );

    res.json({ items: rows });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.getLikes = async (req, res, next) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const conn = await pool.getConnection();
  try {
    const post = await ensurePostViewAllowedOr404(req, conn, postId);
    const summary = await getLikesSummary(conn, post.id);
    res.json(summary);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.create = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const { title, content, categories } = req.body || {};
  if (!title || typeof title !== 'string' || title.trim().length === 0) {
    return next(httpError(422, 'VALIDATION_ERROR', 'Title is required'));
  }
  if (!content || typeof content !== 'string' || content.trim().length === 0) {
    return next(httpError(422, 'VALIDATION_ERROR', 'Content is required'));
  }
  const catIds = Array.isArray(categories) ? categories.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [r] = await conn.execute(
      `INSERT INTO posts (author_id, title, content, status)
       VALUES (?, ?, ?, 'active')`,
      [req.user.id, title.trim(), content.trim()]
    );
    const postId = r.insertId;

    if (catIds.length > 0) {
      const [existRows] = await conn.query(
        `SELECT id FROM categories WHERE id IN (${catIds.map(() => '?').join(',')})`,
        catIds
      );
      const existSet = new Set(existRows.map((r) => Number(r.id)));
      const toInsert = catIds.filter((id) => existSet.has(id));

      if (toInsert.length > 0) {
        const values = toInsert.map(() => '(?, ?)').join(',');
        await conn.execute(
          `INSERT INTO post_categories (post_id, category_id) VALUES ${values}`,
          toInsert.flatMap((cid) => [postId, cid])
        );
      }
    }

    await conn.commit();

    const [rows] = await conn.execute(
      `SELECT p.id, p.author_id, p.title, p.content, p.status, p.published_at, p.updated_at
       FROM posts p WHERE p.id = ?`,
      [postId]
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    await safeRollback(conn);
    next(err);
  } finally {
    conn.release();
  }
};

exports.like = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const postId = Number(req.params.id);
  const { type } = req.body || {};
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));
  if (type !== 'like' && type !== 'dislike') {
    return next(httpError(422, 'VALIDATION_ERROR', "Body.type must be 'like' or 'dislike'"));
  }

  const conn = await pool.getConnection();
  try {
    const post = await ensurePostViewAllowedOr404(req, conn, postId);

    const [existRows] = await conn.execute(
      `SELECT id, type FROM likes
       WHERE author_id = ? AND target_type = 'post' AND target_id = ?`,
      [req.user.id, post.id]
    );

    if (existRows.length) {
      if (existRows[0].type === type) {
        const summary = await getLikesSummary(conn, post.id);
        return res.json({ updated: false, ...summary });
      }
      await conn.execute(`UPDATE likes SET type = ? WHERE id = ?`, [type, existRows[0].id]);
      const summary = await getLikesSummary(conn, post.id);
      return res.json({ updated: true, ...summary });
    } else {
      await conn.execute(
        `INSERT INTO likes (author_id, target_type, target_id, type) VALUES (?, 'post', ?, ?)`,
        [req.user.id, post.id, type]
      );
      const summary = await getLikesSummary(conn, post.id);
      return res.status(201).json({ created: true, ...summary });
    }
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.unlike = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const conn = await pool.getConnection();
  try {
    const post = await ensurePostViewAllowedOr404(req, conn, postId);

    const [r] = await conn.execute(
      `DELETE FROM likes
       WHERE author_id = ? AND target_type = 'post' AND target_id = ?`,
      [req.user.id, post.id]
    );

    const summary = await getLikesSummary(conn, post.id);
    res.json({ removed: r.affectedRows > 0, ...summary });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.update = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const { title, content, categories } = req.body || {};
  const hasTitle = typeof title === 'string';
  const hasContent = typeof content === 'string';
  const hasCategories = Array.isArray(categories);

  if (!hasTitle && !hasContent && !hasCategories) {
    return next(httpError(422, 'VALIDATION_ERROR', 'Nothing to update'));
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const post = await loadPostOr404(conn, postId);
    if (!isOwner(req, post)) {
      throw httpError(403, 'FORBIDDEN', 'Only author can update post content');
    }

    if (hasTitle || hasContent) {
      const fields = [];
      const params = [];
      if (hasTitle) {
        if (title.trim().length === 0) throw httpError(422, 'VALIDATION_ERROR', 'Title cannot be empty');
        fields.push('title = ?');
        params.push(title.trim());
      }
      if (hasContent) {
        if (content.trim().length === 0) throw httpError(422, 'VALIDATION_ERROR', 'Content cannot be empty');
        fields.push('content = ?');
        params.push(content.trim());
      }
      if (fields.length) {
        params.push(postId);
        await conn.execute(`UPDATE posts SET ${fields.join(', ')} WHERE id = ?`, params);
      }
    }

    if (hasCategories) {
      const catIds = categories.map(Number).filter((n) => Number.isInteger(n) && n > 0);
      await conn.execute(`DELETE FROM post_categories WHERE post_id = ?`, [postId]);
      if (catIds.length > 0) {
        const [existRows] = await conn.query(
          `SELECT id FROM categories WHERE id IN (${catIds.map(() => '?').join(',')})`,
          catIds
        );
        const existSet = new Set(existRows.map((r) => Number(r.id)));
        const toInsert = catIds.filter((id) => existSet.has(id));
        if (toInsert.length > 0) {
          const values = toInsert.map(() => '(?, ?)').join(',');
          await conn.execute(
            `INSERT INTO post_categories (post_id, category_id) VALUES ${values}`,
            toInsert.flatMap((cid) => [postId, cid])
          );
        }
      }
    }

    await conn.commit();

    const [rows] = await conn.execute(
      `SELECT p.id, p.author_id, p.title, p.content, p.status, p.published_at, p.updated_at
       FROM posts p WHERE p.id = ?`,
      [postId]
    );
    res.json(rows[0]);
  } catch (err) {
    await safeRollback(conn);
    next(err);
  } finally {
    conn.release();
  }
};

exports.remove = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const conn = await pool.getConnection();
  try {
    const post = await loadPostOr404(conn, postId);
    if (!(isOwner(req, post) || isAdmin(req))) {
      throw httpError(403, 'FORBIDDEN', 'Not allowed to delete this post');
    }

    const [r] = await conn.execute(`DELETE FROM posts WHERE id = ?`, [postId]);
    res.json({ deleted: r.affectedRows > 0 });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.setStatus = async (req, res, next) => {
  if (!req.user || !isAdmin(req)) return next(httpError(403, 'FORBIDDEN', 'Admin only'));

  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) return next(httpError(400, 'BAD_ID', 'Invalid post id'));

  const { status } = req.body || {};
  if (status !== 'active' && status !== 'inactive') {
    return next(httpError(422, 'VALIDATION_ERROR', "Body.status must be 'active' or 'inactive'"));
  }

  const conn = await pool.getConnection();
  try {
    const post = await loadPostOr404(conn, postId);
    await conn.execute(`UPDATE posts SET status = ? WHERE id = ?`, [status, post.id]);

    const [rows] = await conn.execute(
      `SELECT id, author_id, title, content, status, published_at, updated_at
       FROM posts WHERE id = ?`,
      [post.id]
    );
    res.json(rows[0]);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

async function safeRollback(conn) {
  try {
    await conn.rollback();
  } catch (_) {}
}