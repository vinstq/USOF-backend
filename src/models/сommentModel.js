const { pool } = require('../config/db');
const { placeholders, buildPagination, buildOrder } = require('../utils/sql');

function isAdmin(viewer) {
  return !!(viewer && viewer.role === 'admin');
}

async function likesSummary(conn, commentId) {
  const [rows] = await conn.execute(
    `SELECT
       SUM(CASE WHEN type='like' THEN 1 ELSE 0 END) AS likes,
       SUM(CASE WHEN type='dislike' THEN 1 ELSE 0 END) AS dislikes,
       SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS score
     FROM likes
     WHERE target_type='comment' AND target_id=?`,
    [commentId]
  );
  return {
    likes: Number(rows[0]?.likes || 0),
    dislikes: Number(rows[0]?.dislikes || 0),
    score: Number(rows[0]?.score || 0),
  };
}

async function getPostAccessShape(postId) {
  const [rows] = await pool.execute(
    `SELECT id, author_id, status FROM posts WHERE id = ?`,
    [postId]
  );
  return rows[0] || null;
}

async function getCommentById(commentId) {
  const [rows] = await pool.execute(
    `SELECT id, post_id, author_id, content, status, published_at, updated_at
     FROM comments WHERE id = ?`,
    [commentId]
  );
  return rows[0] || null;
}

async function getCommentWithPost(commentId) {
  const [rows] = await pool.execute(
    `SELECT
        c.id AS c_id, c.post_id AS c_post_id, c.author_id AS c_author_id,
        c.content AS c_content, c.status AS c_status,
        c.published_at AS c_published_at, c.updated_at AS c_updated_at,
        p.id AS p_id, p.author_id AS p_author_id, p.status AS p_status
     FROM comments c
     JOIN posts p ON p.id = c.post_id
     WHERE c.id = ?`,
    [commentId]
  );
  if (!rows.length) return null;
  const r = rows[0];
  return {
    comment: {
      id: r.c_id,
      post_id: r.c_post_id,
      author_id: r.c_author_id,
      content: r.c_content,
      status: r.c_status,
      published_at: r.c_published_at,
      updated_at: r.c_updated_at,
    },
    post: {
      id: r.p_id,
      author_id: r.p_author_id,
      status: r.p_status,
    },
  };
}

/**
 * @param {Object} opts
 * @param {number} opts.postId
 * @param {Object|null} [opts.viewer]   
 * @param {number} [opts.page=1]
 * @param {number} [opts.limit=10]
 * @param {'likes'|'date'} [opts.sort='likes']
 * @param {'ASC'|'DESC'} [opts.order='DESC']
 * @param {'active'|'inactive'} [opts.status] 
 * @returns {Promise<{post:Object|null, canView:boolean, page:number, limit:number, total:number, items:Array}>}
 */
async function listForPost({
  postId,
  viewer = null,
  page = 1,
  limit = 10,
  sort = 'likes',
  order = 'DESC',
  status = null,
} = {}) {
  const { limitSql, limitParams } = buildPagination({ page, limit, maxLimit: 100 });
  const admin = isAdmin(viewer);

  const post = await getPostAccessShape(postId);
  if (!post) {
    return { post: null, canView: false, page, limit, total: 0, items: [] };
  }

  const canView =
    post.status === 'active' ||
    (viewer && (admin || Number(viewer.id) === Number(post.author_id)));

  if (!canView) {
    return { post, canView: false, page, limit, total: 0, items: [] };
  }

  const where = ['c.post_id = ?'];
  const params = [postId];

  if (admin) {
    if (status === 'active' || status === 'inactive') {
      where.push('c.status = ?');
      params.push(status);
    }
  } else if (viewer && viewer.id) {
    where.push(`(c.status = 'active' OR c.author_id = ?)`);
    params.push(viewer.id);
  } else {
    where.push(`c.status = 'active'`);
  }

  const whereSql = 'WHERE ' + where.join(' AND ');

  const joinLikes = `
    LEFT JOIN (
      SELECT target_id AS comment_id,
             SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS likes_score
      FROM likes
      WHERE target_type = 'comment'
      GROUP BY target_id
    ) ls ON ls.comment_id = c.id
  `;

  const { orderSql } = buildOrder({
    sort,
    order,
    allowed: ['likes', 'date'],
    map: {
      likes: 'COALESCE(ls.likes_score, 0)',
      date: 'c.published_at',
    },
    defaultSort: 'likes',
    defaultOrder: 'desc',
    secondary: 'c.published_at DESC',
  });

  const conn = await pool.getConnection();
  try {
    const countSql = `
      SELECT COUNT(*) AS total
      FROM comments c
      ${whereSql}
    `;
    const [[{ total }]] = await conn.query(countSql, params);

    const sql = `
      SELECT
        c.id, c.post_id, c.author_id, c.content, c.status,
        c.published_at, c.updated_at,
        COALESCE(ls.likes_score, 0) AS likes_score
      FROM comments c
      ${joinLikes}
      ${whereSql}
      ORDER BY ${orderSql}
      ${limitSql}
    `;
    const [rows] = await conn.query(sql, [...params, ...limitParams]);

    return {
      post,
      canView: true,
      page,
      limit,
      total: Number(total || 0),
      items: rows.map(r => ({
        id: r.id,
        post_id: r.post_id,
        author_id: r.author_id,
        content: r.content,
        status: r.status,
        published_at: r.published_at,
        updated_at: r.updated_at,
        likes_score: Number(r.likes_score || 0),
      })),
    };
  } finally {
    conn.release();
  }
}

/**
 * @param {Object} data
 * @param {number} data.post_id
 * @param {number} data.author_id
 * @param {string} data.content
 * @param {'active'|'inactive'} [data.status='active']
 * @returns {Promise<Object>}
 */
async function createComment({ post_id, author_id, content, status = 'active' }) {
  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(
      `INSERT INTO comments (post_id, author_id, content, status, published_at)
       VALUES (?, ?, ?, ?, NOW())`,
      [post_id, author_id, content, status]
    );

    const [rows] = await conn.execute(
      `SELECT id, post_id, author_id, content, status, published_at, updated_at
       FROM comments WHERE id = ?`,
      [r.insertId]
    );
    return rows[0];
  } finally {
    conn.release();
  }
}

/**
 * @param {number} commentId
 * @param {'active'|'inactive'} status
 * @returns {Promise<Object|null>}
 */
async function setCommentStatus(commentId, status) {
  const conn = await pool.getConnection();
  try {
    await conn.execute(
      `UPDATE comments SET status = ?, updated_at = NOW() WHERE id = ?`,
      [status, commentId]
    );
    const [rows] = await conn.execute(
      `SELECT id, post_id, author_id, content, status, published_at, updated_at
       FROM comments WHERE id = ?`,
      [commentId]
    );
    return rows[0] || null;
  } finally {
    conn.release();
  }
}

async function deleteComment(commentId) {
  const [r] = await pool.execute(`DELETE FROM comments WHERE id = ?`, [commentId]);
  return r.affectedRows > 0;
}

async function getLikes(commentId) {
  const conn = await pool.getConnection();
  try {
    return await likesSummary(conn, commentId);
  } finally {
    conn.release();
  }
}

/**
 * @param {number} userId
 * @param {number} commentId
 * @param {'like'|'dislike'} type
 * @returns {Promise<{created?:boolean,updated?:boolean} & Summary>}
 */
async function likeComment(userId, commentId, type) {
  const conn = await pool.getConnection();
  try {
    // Чи є вже реакція
    const [ex] = await conn.execute(
      `SELECT id, type FROM likes
       WHERE author_id=? AND target_type='comment' AND target_id=?`,
      [userId, commentId]
    );
    if (ex.length) {
      if (ex[0].type === type) {
        const s = await likesSummary(conn, commentId);
        return { updated: false, ...s };
      }
      await conn.execute(`UPDATE likes SET type=? WHERE id=?`, [type, ex[0].id]);
      const s = await likesSummary(conn, commentId);
      return { updated: true, ...s };
    } else {
      await conn.execute(
        `INSERT INTO likes (author_id, target_type, target_id, type)
         VALUES (?, 'comment', ?, ?)`,
        [userId, commentId, type]
      );
      const s = await likesSummary(conn, commentId);
      return { created: true, ...s };
    }
  } finally {
    conn.release();
  }
}

async function unlikeComment(userId, commentId) {
  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(
      `DELETE FROM likes
       WHERE author_id=? AND target_type='comment' AND target_id=?`,
      [userId, commentId]
    );
    const s = await likesSummary(conn, commentId);
    return { removed: r.affectedRows > 0, ...s };
  } finally {
    conn.release();
  }
}

module.exports = {
  getCommentById,
  getCommentWithPost,

  listForPost,

  createComment,
  setCommentStatus,
  deleteComment,

  getLikes,
  likeComment,
  unlikeComment,
};