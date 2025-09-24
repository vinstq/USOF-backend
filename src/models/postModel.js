const { pool } = require('../config/db');
const { placeholders, buildPagination, buildOrder } = require('../utils/sql');

function isAdmin(viewer) {
  return !!(viewer && viewer.role === 'admin');
}

function asBool(x) {
  return !!x;
}

async function likesSummary(conn, postId) {
  const [rows] = await conn.execute(
    `SELECT
       SUM(CASE WHEN type='like' THEN 1 ELSE 0 END) AS likes,
       SUM(CASE WHEN type='dislike' THEN 1 ELSE 0 END) AS dislikes,
       SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS score
     FROM likes
     WHERE target_type='post' AND target_id=?`,
    [postId]
  );
  return {
    likes: Number(rows[0]?.likes || 0),
    dislikes: Number(rows[0]?.dislikes || 0),
    score: Number(rows[0]?.score || 0),
  };
}

/**
 * @param {Object} opts
 * @param {Object|null} opts.viewer  
 * @param {number} opts.page        
 * @param {number} opts.limit       
 * @param {'likes'|'date'|'title'} opts.sort  
 * @param {'ASC'|'DESC'} opts.order 
 * @param {string} [opts.date_from]  
 * @param {string} [opts.date_to]  
 * @param {number[]} [opts.categoryIds] 
 * @param {'active'|'inactive'} [opts.status] 
 * @param {string} [opts.q]
 * @returns {Promise<{page:number,limit:number,total:number,items:Array}>}
 */
async function listPosts({
  viewer = null,
  page = 1,
  limit = 10,
  sort = 'likes',
  order = 'DESC',
  date_from = null,
  date_to = null,
  categoryIds = [],
  status = null,
  q = '',
} = {}) {
  const { limitSql, limitParams, offset } = buildPagination({ page, limit, maxLimit: 100 });

  const admin = isAdmin(viewer);
  const whereParts = [];
  const params = [];

  if (admin) {
    if (status === 'active' || status === 'inactive') {
      whereParts.push('p.status = ?');
      params.push(status);
    }
  } else if (viewer && viewer.id) {
    whereParts.push(`(p.status='active' OR p.author_id=?)`);
    params.push(viewer.id);
  } else {
    whereParts.push(`p.status='active'`);
  }

  if (date_from) {
    whereParts.push(`p.published_at >= ?`);
    params.push(`${String(date_from).trim()} 00:00:00`);
  }
  if (date_to) {
    whereParts.push(`p.published_at <= ?`);
    params.push(`${String(date_to).trim()} 23:59:59`);
  }

  if (q && String(q).trim()) {
    const s = `%${String(q).trim().toLowerCase()}%`;
    whereParts.push(`(LOWER(p.title) LIKE ? OR LOWER(p.content) LIKE ?)`);
    params.push(s, s);
  }

  let joinCategories = '';
  if (Array.isArray(categoryIds) && categoryIds.length) {
    joinCategories = 'JOIN post_categories pc ON pc.post_id = p.id';
    whereParts.push(`pc.category_id IN (${placeholders(categoryIds.length)})`);
    params.push(...categoryIds);
  }

  const whereSql = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

  const joinLikes = `
    LEFT JOIN (
      SELECT target_id AS post_id,
             SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS likes_score
      FROM likes
      WHERE target_type='post'
      GROUP BY target_id
    ) ls ON ls.post_id = p.id
  `;

  const { orderSql } = buildOrder({
    sort,
    order,
    allowed: ['likes', 'date', 'title'],
    map: {
      likes: 'COALESCE(ls.likes_score, 0)',
      date: 'p.published_at',
      title: 'p.title',
    },
    defaultSort: 'likes',
    defaultOrder: 'desc',
    secondary: 'p.published_at DESC',
  });

  const conn = await pool.getConnection();
  try {
    const countSql = `
      SELECT COUNT(DISTINCT p.id) AS total
      FROM posts p
      ${joinCategories}
      ${whereSql}
    `;
    const [[{ total }]] = await conn.query(countSql, params);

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
      ORDER BY ${orderSql}
      ${limitSql}
    `;
    const [rows] = await conn.query(sql, [...params, ...limitParams]);

    return {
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
    };
  } finally {
    conn.release();
  }
}

async function getPostById(postId) {
  const [rows] = await pool.execute(
    `SELECT id, author_id, title, content, status, published_at, updated_at
     FROM posts WHERE id = ?`,
    [postId]
  );
  return rows[0] || null;
}

async function getPostAccessShape(postId) {
  const [rows] = await pool.execute(
    `SELECT id, author_id, status FROM posts WHERE id = ?`,
    [postId]
  );
  return rows[0] || null;
}

async function getPostCategories(postId) {
  const [rows] = await pool.execute(
    `SELECT c.id, c.title, c.description
     FROM post_categories pc
     JOIN categories c ON c.id = pc.category_id
     WHERE pc.post_id = ?
     ORDER BY c.title ASC`,
    [postId]
  );
  return rows;
}

/**
 * @param {Object} data
 * @param {number} data.author_id
 * @param {string} data.title
 * @param {string} data.content
 * @param {'active'|'inactive'} [data.status='active']
 * @param {number[]} [categoryIds=[]]
 * @returns {Promise<Object>}
 */
async function createPost({ author_id, title, content, status = 'active' }, categoryIds = []) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [r] = await conn.execute(
      `INSERT INTO posts (author_id, title, content, status, published_at)
       VALUES (?, ?, ?, ?, NOW())`,
      [author_id, title, content, status]
    );

    const postId = r.insertId;

    if (Array.isArray(categoryIds) && categoryIds.length) {
      const [validCats] = await conn.query(
        `SELECT id FROM categories WHERE id IN (${placeholders(categoryIds.length)})`,
        categoryIds
      );
      const validIds = validCats.map(c => c.id);
      if (validIds.length) {
        const values = validIds.map(cid => [postId, cid]);
        await conn.query(
          `INSERT IGNORE INTO post_categories (post_id, category_id) VALUES ?`,
          [values]
        );
      }
    }

    await conn.commit();

    const [rows] = await conn.execute(
      `SELECT id, author_id, title, content, status, published_at, updated_at
       FROM posts WHERE id = ?`,
      [postId]
    );
    return rows[0];
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    throw e;
  } finally {
    conn.release();
  }
}

/**
 * @returns {Promise<Object|null>}
 */
async function updatePost(postId, fields = {}) {
  const allowed = ['title', 'content'];
  const set = [];
  const params = [];
  for (const k of allowed) {
    if (Object.prototype.hasOwnProperty.call(fields, k)) {
      set.push(`${k} = ?`);
      params.push(fields[k]);
    }
  }
  if (!set.length) return await getPostById(postId);

  set.push('updated_at = NOW()');
  params.push(postId);

  const conn = await pool.getConnection();
  try {
    await conn.execute(
      `UPDATE posts SET ${set.join(', ')} WHERE id = ?`,
      params
    );

    const [rows] = await conn.execute(
      `SELECT id, author_id, title, content, status, published_at, updated_at
       FROM posts WHERE id = ?`,
      [postId]
    );
    return rows[0] || null;
  } finally {
    conn.release();
  }
}

async function setPostStatus(postId, status) {
  await pool.execute(`UPDATE posts SET status = ?, updated_at = NOW() WHERE id = ?`, [status, postId]);
  return getPostById(postId);
}

async function setPostCategories(postId, categoryIds = []) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.execute(`DELETE FROM post_categories WHERE post_id = ?`, [postId]);

    if (Array.isArray(categoryIds) && categoryIds.length) {
      const [validCats] = await conn.query(
        `SELECT id FROM categories WHERE id IN (${placeholders(categoryIds.length)})`,
        categoryIds
      );
      const validIds = validCats.map(c => c.id);
      if (validIds.length) {
        const values = validIds.map(cid => [postId, cid]);
        await conn.query(
          `INSERT IGNORE INTO post_categories (post_id, category_id) VALUES ?`,
          [values]
        );
      }
    }

    await conn.commit();
    return getPostCategories(postId);
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    throw e;
  } finally {
    conn.release();
  }
}

async function deletePost(postId) {
  const [r] = await pool.execute(`DELETE FROM posts WHERE id = ?`, [postId]);
  return r.affectedRows > 0;
}

async function getLikes(postId) {
  const conn = await pool.getConnection();
  try {
    return await likesSummary(conn, postId);
  } finally {
    conn.release();
  }
}

/**
 * @param {number} userId
 * @param {number} postId
 * @param {'like'|'dislike'} type
 * @returns {Promise<{created?:boolean,updated?:boolean} & Summary>}
 */
async function likePost(userId, postId, type) {
  const conn = await pool.getConnection();
  try {
    const [ex] = await conn.execute(
      `SELECT id, type FROM likes
       WHERE author_id=? AND target_type='post' AND target_id=?`,
      [userId, postId]
    );
    if (ex.length) {
      if (ex[0].type === type) {
        const s = await likesSummary(conn, postId);
        return { updated: false, ...s };
      }
      await conn.execute(`UPDATE likes SET type=? WHERE id=?`, [type, ex[0].id]);
      const s = await likesSummary(conn, postId);
      return { updated: true, ...s };
    } else {
      await conn.execute(
        `INSERT INTO likes (author_id, target_type, target_id, type)
         VALUES (?, 'post', ?, ?)`,
        [userId, postId, type]
      );
      const s = await likesSummary(conn, postId);
      return { created: true, ...s };
    }
  } finally {
    conn.release();
  }
}

async function unlikePost(userId, postId) {
  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(
      `DELETE FROM likes
       WHERE author_id=? AND target_type='post' AND target_id=?`,
      [userId, postId]
    );
    const s = await likesSummary(conn, postId);
    return { removed: r.affectedRows > 0, ...s };
  } finally {
    conn.release();
  }
}

module.exports = {
  listPosts,
  getPostById,
  getPostAccessShape,
  getPostCategories,

  createPost,
  updatePost,
  setPostStatus,
  setPostCategories,
  deletePost,

  getLikes,
  likePost,
  unlikePost,
};