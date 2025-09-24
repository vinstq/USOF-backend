const { pool } = require('../config/db');
const { placeholders, buildPagination, buildOrder } = require('../utils/sql');

function isAdmin(viewer) {
  return !!(viewer && viewer.role === 'admin');
}

/**
 * @param {Object} opts
 * @param {number} [opts.page] 
 * @param {number} [opts.limit]
 * @param {'ASC'|'DESC'} [opts.order='ASC'] 
 * @returns {Promise<{items: Array, page?: number, limit?: number, total?: number}>}
 */
async function listCategories({ page = null, limit = null, order = 'ASC' } = {}) {
  const ord = String(order).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

  const conn = await pool.getConnection();
  try {
    if (!page && !limit) {
      const [rows] = await conn.query(
        `SELECT id, title, description
         FROM categories
         ORDER BY title ${ord}`
      );
      return { items: rows };
    }

    const { page: p, limit: l, limitSql, limitParams } = buildPagination({
      page: Number(page) || 1,
      limit: Number(limit) || 10,
      maxLimit: 100,
    });

    const [[{ total }]] = await conn.query(`SELECT COUNT(*) AS total FROM categories`);
    const [rows] = await conn.query(
      `SELECT id, title, description
       FROM categories
       ORDER BY title ${ord}
       ${limitSql}`,
      limitParams
    );

    return { page: p, limit: l, total: Number(total || 0), items: rows };
  } finally {
    conn.release();
  }
}

/**
 * @param {number} categoryId
 * @returns {Promise<Object|null>}
 */
async function getCategoryById(categoryId) {
  const [rows] = await pool.execute(
    `SELECT id, title, description FROM categories WHERE id = ?`,
    [categoryId]
  );
  return rows[0] || null;
}

/**
 * @param {Object} data
 * @param {string} data.title
 * @param {string|null} [data.description]
 * @returns {Promise<Object>}
 */
async function createCategory({ title, description = null }) {
  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(
      `INSERT INTO categories (title, description) VALUES (?, ?)`,
      [title, description]
    );
    const [rows] = await conn.execute(
      `SELECT id, title, description FROM categories WHERE id = ?`,
      [r.insertId]
    );
    return rows[0];
  } finally {
    conn.release();
  }
}

/**
 * @param {number} categoryId
 * @param {Object} fields
 * @returns {Promise<Object|null>}
 */
async function updateCategory(categoryId, fields = {}) {
  const set = [];
  const params = [];
  if (Object.prototype.hasOwnProperty.call(fields, 'title')) {
    set.push('title = ?');
    params.push(fields.title);
  }
  if (Object.prototype.hasOwnProperty.call(fields, 'description')) {
    set.push('description = ?');
    params.push(fields.description);
  }
  if (!set.length) return await getCategoryById(categoryId);

  params.push(categoryId);

  const conn = await pool.getConnection();
  try {
    await conn.execute(`UPDATE categories SET ${set.join(', ')} WHERE id = ?`, params);
    const [rows] = await conn.execute(
      `SELECT id, title, description FROM categories WHERE id = ?`,
      [categoryId]
    );
    return rows[0] || null;
  } finally {
    conn.release();
  }
}

/**
 * @param {number} categoryId
 * @returns {Promise<boolean>}
 */
async function deleteCategory(categoryId) {
  const [r] = await pool.execute(`DELETE FROM categories WHERE id = ?`, [categoryId]);
  return r.affectedRows > 0;
}

/**
 * @param {Object} opts
 * @param {number} opts.categoryId
 * @param {Object|null} [opts.viewer]    
 * @param {number} [opts.page=1]
 * @param {number} [opts.limit=10]
 * @param {'likes'|'date'} [opts.sort='likes']
 * @param {'ASC'|'DESC'}   [opts.order='DESC']
 * @param {string|null} [opts.date_from] 
 * @param {string|null} [opts.date_to]   
 * @param {'active'|'inactive'} [opts.status]
 * @returns {Promise<{category:Object, page:number, limit:number, total:number, items:Array}>}
 */
async function listCategoryPosts({
  categoryId,
  viewer = null,
  page = 1,
  limit = 10,
  sort = 'likes',
  order = 'DESC',
  date_from = null,
  date_to = null,
  status = null,
} = {}) {
  const { limitSql, limitParams } = buildPagination({ page, limit, maxLimit: 100 });
  const admin = isAdmin(viewer);

  const category = await getCategoryById(categoryId);
  if (!category) {
    return {
      category: null,
      page,
      limit,
      total: 0,
      items: [],
    };
  }

  const where = ['pc.category_id = ?'];
  const params = [categoryId];

  if (admin) {
    if (status === 'active' || status === 'inactive') {
      where.push('p.status = ?');
      params.push(status);
    }
  } else if (viewer && viewer.id) {
    where.push(`(p.status = 'active' OR p.author_id = ?)`);
    params.push(viewer.id);
  } else {
    where.push(`p.status = 'active'`);
  }

  if (date_from) {
    where.push('p.published_at >= ?');
    params.push(`${String(date_from).trim()} 00:00:00`);
  }
  if (date_to) {
    where.push('p.published_at <= ?');
    params.push(`${String(date_to).trim()} 23:59:59`);
  }

  const whereSql = 'WHERE ' + where.join(' AND ');

  const joinLikes = `
    LEFT JOIN (
      SELECT target_id AS post_id,
             SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS likes_score
      FROM likes
      WHERE target_type = 'post'
      GROUP BY target_id
    ) ls ON ls.post_id = p.id
  `;

  const { orderSql } = buildOrder({
    sort,
    order,
    allowed: ['likes', 'date'],
    map: {
      likes: 'COALESCE(ls.likes_score, 0)',
      date: 'p.published_at',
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
      JOIN post_categories pc ON pc.post_id = p.id
      ${whereSql}
    `;
    const [[{ total }]] = await conn.query(countSql, params);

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
      ORDER BY ${orderSql}
      ${limitSql}
    `;
    const [rows] = await conn.query(sql, [...params, ...limitParams]);

    return {
      category,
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

module.exports = {
  listCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,

  listCategoryPosts,
};