const { pool } = require('../config/db');

function httpError(status, code, message, details) {
  const err = new Error(message || code || 'Error');
  err.status = status || 500;
  err.code = code || 'ERROR';
  if (details) err.details = details;
  return err;
}

function isAdmin(req) {
  return req.user && req.user.role === 'admin';
}

function isOwner(req, entity, authorKey = 'author_id') {
  return req.user && entity && Number(entity[authorKey]) === Number(req.user.id);
}

function canViewPost(req, postRow) {
  if (!postRow) return false;
  if (postRow.status === 'active') return true;
  if (!req.user) return false;
  return isAdmin(req) || isOwner(req, postRow, 'author_id');
}

function canViewComment(req, commentRow, postRow) {
  if (!postRow || !commentRow) return false;
  if (postRow.status !== 'active') {
    return canViewPost(req, postRow); 
  }
  if (commentRow.status === 'active') return true; 
  return !!(req.user && (isAdmin(req) || isOwner(req, commentRow, 'author_id')));
}

async function loadCommentWithPostOr404(conn, commentId) {
  const [rows] = await conn.execute(
    `SELECT
        c.id       AS c_id,
        c.post_id  AS c_post_id,
        c.author_id AS c_author_id,
        c.content  AS c_content,
        c.status   AS c_status,
        c.published_at AS c_published_at,
        c.updated_at   AS c_updated_at,
        p.id       AS p_id,
        p.author_id AS p_author_id,
        p.status   AS p_status
     FROM comments c
     JOIN posts p ON p.id = c.post_id
     WHERE c.id = ?`,
    [commentId]
  );
  if (rows.length === 0) throw httpError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
  const r = rows[0];
  const comment = {
    id: r.c_id,
    post_id: r.c_post_id,
    author_id: r.c_author_id,
    content: r.c_content,
    status: r.c_status,
    published_at: r.c_published_at,
    updated_at: r.c_updated_at,
  };
  const post = {
    id: r.p_id,
    author_id: r.p_author_id,
    status: r.p_status,
  };
  return { comment, post };
}

async function getLikesSummary(conn, commentId) {
  const [rows] = await conn.execute(
    `SELECT
        SUM(CASE WHEN type='like' THEN 1 ELSE 0 END) AS likes,
        SUM(CASE WHEN type='dislike' THEN 1 ELSE 0 END) AS dislikes,
        SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS score
     FROM likes
     WHERE target_type = 'comment' AND target_id = ?`,
    [commentId]
  );
  return {
    likes: Number(rows[0].likes || 0),
    dislikes: Number(rows[0].dislikes || 0),
    score: Number(rows[0].score || 0),
  };
}

function ensureValidId(req, name = 'id') {
  const id = Number(req.params[name]);
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, 'BAD_ID', `Invalid ${name}`);
  return id;
}

exports.getById = async (req, res, next) => {
  const commentId = (() => {
    try { return ensureValidId(req, 'id'); } catch (e) { return next(e); }
  })();

  const conn = await pool.getConnection();
  try {
    const { comment, post } = await loadCommentWithPostOr404(conn, commentId);
    if (!canViewComment(req, comment, post)) {
      throw httpError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    res.json(comment);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.getLikes = async (req, res, next) => {
  const commentId = (() => {
    try { return ensureValidId(req, 'id'); } catch (e) { return next(e); }
  })();

  const conn = await pool.getConnection();
  try {
    const { comment, post } = await loadCommentWithPostOr404(conn, commentId);
    if (!canViewComment(req, comment, post)) {
      throw httpError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    const summary = await getLikesSummary(conn, comment.id);
    res.json(summary);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.like = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const commentId = (() => {
    try { return ensureValidId(req, 'id'); } catch (e) { return next(e); }
  })();
  const { type } = req.body || {};
  if (type !== 'like' && type !== 'dislike') {
    return next(httpError(422, 'VALIDATION_ERROR', "Body.type must be 'like' or 'dislike'"));
  }

  const conn = await pool.getConnection();
  try {
    const { comment, post } = await loadCommentWithPostOr404(conn, commentId);

    if (!canViewPost(req, post)) {
      throw httpError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    if (comment.status !== 'active' && !(isAdmin(req) || isOwner(req, comment))) {
      throw httpError(403, 'COMMENT_INACTIVE', 'Cannot react to inactive comment');
    }

    const [existRows] = await conn.execute(
      `SELECT id, type
       FROM likes
       WHERE author_id = ? AND target_type = 'comment' AND target_id = ?`,
      [req.user.id, comment.id]
    );

    if (existRows.length) {
      if (existRows[0].type === type) {
        const summary = await getLikesSummary(conn, comment.id);
        return res.json({ updated: false, ...summary });
      }
      await conn.execute(`UPDATE likes SET type = ? WHERE id = ?`, [type, existRows[0].id]);
      const summary = await getLikesSummary(conn, comment.id);
      return res.json({ updated: true, ...summary });
    } else {
      await conn.execute(
        `INSERT INTO likes (author_id, target_type, target_id, type)
         VALUES (?, 'comment', ?, ?)`,
        [req.user.id, comment.id, type]
      );
      const summary = await getLikesSummary(conn, comment.id);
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

  const commentId = (() => {
    try { return ensureValidId(req, 'id'); } catch (e) { return next(e); }
  })();

  const conn = await pool.getConnection();
  try {
    const { comment, post } = await loadCommentWithPostOr404(conn, commentId);

    if (!canViewPost(req, post)) {
      throw httpError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    if (comment.status !== 'active' && !(isAdmin(req) || isOwner(req, comment))) {
      throw httpError(403, 'COMMENT_INACTIVE', 'Cannot react to inactive comment');
    }

    const [r] = await conn.execute(
      `DELETE FROM likes
       WHERE author_id = ? AND target_type = 'comment' AND target_id = ?`,
      [req.user.id, comment.id]
    );
    const summary = await getLikesSummary(conn, comment.id);
    res.json({ removed: r.affectedRows > 0, ...summary });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.updateStatus = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const commentId = (() => {
    try { return ensureValidId(req, 'id'); } catch (e) { return next(e); }
  })();
  const { status } = req.body || {};
  if (status !== 'active' && status !== 'inactive') {
    return next(httpError(422, 'VALIDATION_ERROR', "Body.status must be 'active' or 'inactive'"));
  }

  const conn = await pool.getConnection();
  try {
    const { comment } = await loadCommentWithPostOr404(conn, commentId);
    if (!(isOwner(req, comment) || isAdmin(req))) {
      throw httpError(403, 'FORBIDDEN', 'Only author or admin can change comment status');
    }

    await conn.execute(`UPDATE comments SET status = ? WHERE id = ?`, [status, comment.id]);

    const [rows] = await conn.execute(
      `SELECT id, post_id, author_id, content, status, published_at, updated_at
       FROM comments WHERE id = ?`,
      [comment.id]
    );
    res.json(rows[0]);
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};

exports.remove = async (req, res, next) => {
  if (!req.user) return next(httpError(401, 'UNAUTHORIZED', 'Auth required'));

  const commentId = (() => {
    try { return ensureValidId(req, 'id'); } catch (e) { return next(e); }
  })();

  const conn = await pool.getConnection();
  try {
    const { comment } = await loadCommentWithPostOr404(conn, commentId);
    if (!(isOwner(req, comment) || isAdmin(req))) {
      throw httpError(403, 'FORBIDDEN', 'Not allowed to delete this comment');
    }

    const [r] = await conn.execute(`DELETE FROM comments WHERE id = ?`, [comment.id]);
    res.json({ deleted: r.affectedRows > 0 });
  } catch (err) {
    next(err);
  } finally {
    conn.release();
  }
};