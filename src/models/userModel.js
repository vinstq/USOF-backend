const { pool } = require('../config/db');

/**
 * @param {Object} data
 * @param {string} data.login
 * @param {string} data.full_name
 * @param {string} data.email
 * @param {string} data.password_hash 
 * @param {('user'|'admin')} [data.role='user']
 * @param {boolean} [data.email_confirmed=false]
 * @returns {Promise<Object>}
 */
async function createUser({
  login,
  full_name,
  email,
  password_hash,
  role = 'user',
  email_confirmed = false,
}) {
  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(
      `INSERT INTO users (login, password_hash, full_name, email, email_confirmed, role)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [login, password_hash, full_name, email, email_confirmed ? 1 : 0, role]
    );

    const [rows] = await conn.execute(
      `SELECT id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at
       FROM users WHERE id = ?`,
      [r.insertId]
    );
    return rows[0];
  } finally {
    conn.release();
  }
}

async function findById(id, { withPassword = false } = {}) {
  const fields = withPassword
    ? 'id, login, full_name, email, email_confirmed, avatar_path, role, password_hash, created_at, updated_at'
    : 'id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at';
  const [rows] = await pool.execute(`SELECT ${fields} FROM users WHERE id = ?`, [id]);
  return rows[0] || null;
}

async function findByLoginOrEmail(loginOrEmail, { withPassword = false } = {}) {
  const fields = withPassword
    ? 'id, login, full_name, email, email_confirmed, avatar_path, role, password_hash, created_at, updated_at'
    : 'id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at';

  const [rows] = await pool.execute(
    `SELECT ${fields}
     FROM users
     WHERE login = ? OR email = ?
     LIMIT 1`,
    [loginOrEmail, loginOrEmail]
  );
  return rows[0] || null;
}

async function findByLogin(login, { withPassword = false } = {}) {
  const fields = withPassword
    ? 'id, login, full_name, email, email_confirmed, avatar_path, role, password_hash, created_at, updated_at'
    : 'id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at';
  const [rows] = await pool.execute(
    `SELECT ${fields} FROM users WHERE login = ? LIMIT 1`,
    [login]
  );
  return rows[0] || null;
}

async function findByEmail(email, { withPassword = false } = {}) {
  const fields = withPassword
    ? 'id, login, full_name, email, email_confirmed, avatar_path, role, password_hash, created_at, updated_at'
    : 'id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at';
  const [rows] = await pool.execute(
    `SELECT ${fields} FROM users WHERE email = ? LIMIT 1`,
    [email]
  );
  return rows[0] || null;
}

/**
 * @returns {Promise<Object|null>}
 */
async function updateUser(id, fields = {}) {
  const allowed = ['full_name', 'email', 'email_confirmed', 'role', 'password_hash', 'avatar_path'];
  const set = [];
  const params = [];
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      set.push(`${key} = ?`);
      params.push(fields[key]);
    }
  }
  if (!set.length) return await findById(id);

  params.push(id);

  const conn = await pool.getConnection();
  try {
    await conn.execute(`UPDATE users SET ${set.join(', ')} WHERE id = ?`, params);
    const [rows] = await conn.execute(
      `SELECT id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at
       FROM users WHERE id = ?`,
      [id]
    );
    return rows[0] || null;
  } finally {
    conn.release();
  }
}

async function updateAvatarPath(id, relPath) {
  const [r] = await pool.execute(`UPDATE users SET avatar_path = ? WHERE id = ?`, [relPath, id]);
  if (r.affectedRows === 0) return null;
  const [rows] = await pool.execute(
    `SELECT id, login, full_name, email, email_confirmed, avatar_path, role, created_at, updated_at
     FROM users WHERE id = ?`,
    [id]
  );
  return rows[0] || null;
}

async function setEmailConfirmed(id, confirmed = true) {
  await pool.execute(`UPDATE users SET email_confirmed = ? WHERE id = ?`, [confirmed ? 1 : 0, id]);
}

async function deleteUser(id) {
  const [r] = await pool.execute(`DELETE FROM users WHERE id = ?`, [id]);
  return r.affectedRows > 0;
}

async function computeUserRating(userId) {
  const [rows] = await pool.query(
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

/**
 * @param {Object} opts
 * @param {number} opts.page
 * @param {number} opts.limit
 * @param {'rating'|'date'|'login'} opts.sort
 * @param {'ASC'|'DESC'} opts.order
 * @param {string} [opts.q] 
 * @returns {Promise<{total:number, items:Object[]}>}
 */
async function adminList({ page = 1, limit = 10, sort = 'rating', order = 'DESC', q = '' } = {}) {
  const offset = (page - 1) * limit;
  const where = [];
  const params = [];

  if (q && q.trim()) {
    where.push('(u.login LIKE ? OR u.full_name LIKE ? OR u.email LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM users u ${whereSql}`, params);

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

  let sortSql = `COALESCE(r.rating, 0) ${order}, u.created_at DESC`;
  if (sort === 'date') sortSql = `u.created_at ${order}`;
  if (sort === 'login') sortSql = `u.login ${order}`;

  const [rows] = await pool.query(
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

  return { total: Number(total || 0), items: rows };
}

async function createToken({ user_id, token, type, expires_at }) {
  await pool.execute(
    `INSERT INTO tokens (user_id, token, type, expires_at)
     VALUES (?, ?, ?, ?)`,
    [user_id, token, type, expires_at]
  );
}

async function findValidToken(token, type) {
  const [rows] = await pool.execute(
    `SELECT id, user_id, token, type, expires_at, used_at, created_at
     FROM tokens
     WHERE token = ? AND type = ? AND used_at IS NULL AND expires_at > NOW()
     LIMIT 1`,
    [token, type]
  );
  return rows[0] || null;
}

async function markTokenUsed(token) {
  await pool.execute(`UPDATE tokens SET used_at = NOW() WHERE token = ?`, [token]);
}

async function deleteTokensByUser(user_id, type) {
  await pool.execute(`DELETE FROM tokens WHERE user_id = ? AND type = ?`, [user_id, type]);
}

module.exports = {
  createUser,
  findById,
  findByLoginOrEmail,
  findByLogin,
  findByEmail,
  updateUser,
  updateAvatarPath,
  setEmailConfirmed,
  deleteUser,

  computeUserRating,
  adminList,

  createToken,
  findValidToken,
  markTokenUsed,
  deleteTokensByUser,
};