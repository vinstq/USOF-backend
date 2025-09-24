'use strict';

const { pool } = require('../config/db');

const ALLOWED_TARGETS = new Set(['post', 'comment']);
const ALLOWED_TYPES = new Set(['like', 'dislike']);

function assertTargetType(targetType) {
  const t = String(targetType || '').toLowerCase();
  if (!ALLOWED_TARGETS.has(t)) {
    throw new TypeError(`LikeModel: invalid targetType '${targetType}'`);
  }
  return t;
}
function assertReactionType(type) {
  const t = String(type || '').toLowerCase();
  if (!ALLOWED_TYPES.has(t)) {
    throw new TypeError(`LikeModel: invalid reaction type '${type}'`);
  }
  return t;
}
function toId(x) {
  const n = Number(x);
  if (!Number.isInteger(n) || n <= 0) throw new TypeError('LikeModel: id must be a positive integer');
  return n;
}

async function _summary(conn, targetType, targetId) {
  const [rows] = await conn.execute(
    `SELECT
       SUM(CASE WHEN type='like' THEN 1 ELSE 0 END)    AS likes,
       SUM(CASE WHEN type='dislike' THEN 1 ELSE 0 END) AS dislikes,
       SUM(CASE WHEN type='like' THEN 1 WHEN type='dislike' THEN -1 ELSE 0 END) AS score
     FROM likes
     WHERE target_type = ? AND target_id = ?`,
    [targetType, targetId]
  );
  return {
    likes: Number(rows[0]?.likes || 0),
    dislikes: Number(rows[0]?.dislikes || 0),
    score: Number(rows[0]?.score || 0),
  };
}

/**
 * @returns {{likes:number,dislikes:number,score:number}}
 */
async function getSummary(targetType, targetId) {
  const t = assertTargetType(targetType);
  const id = toId(targetId);
  const conn = await pool.getConnection();
  try {
    return await _summary(conn, t, id);
  } finally {
    conn.release();
  }
}

/**
 * @returns {Promise<('like'|'dislike'|null)>}
 */
async function getUserReaction(userId, targetType, targetId) {
  const uid = toId(userId);
  const t = assertTargetType(targetType);
  const id = toId(targetId);

  const [rows] = await pool.execute(
    `SELECT type FROM likes
     WHERE author_id = ? AND target_type = ? AND target_id = ?
     LIMIT 1`,
    [uid, t, id]
  );
  return rows.length ? rows[0].type : null;
}

/**
 * @returns {Promise<{created?:boolean,updated?:boolean} & {likes:number,dislikes:number,score:number}>}
 */
async function setReaction(userId, targetType, targetId, type) {
  const uid = toId(userId);
  const t = assertTargetType(targetType);
  const id = toId(targetId);
  const rtype = assertReactionType(type);

  const conn = await pool.getConnection();
  try {
    const [ex] = await conn.execute(
      `SELECT id, type FROM likes
       WHERE author_id=? AND target_type=? AND target_id=?`,
      [uid, t, id]
    );

    if (ex.length) {
      if (ex[0].type === rtype) {
        const s = await _summary(conn, t, id);
        return { updated: false, ...s };
      }
      await conn.execute(`UPDATE likes SET type=? WHERE id=?`, [rtype, ex[0].id]);
      const s = await _summary(conn, t, id);
      return { updated: true, ...s };
    } else {
      await conn.execute(
        `INSERT INTO likes (author_id, target_type, target_id, type)
         VALUES (?, ?, ?, ?)`,
        [uid, t, id, rtype]
      );
      const s = await _summary(conn, t, id);
      return { created: true, ...s };
    }
  } finally {
    conn.release();
  }
}

/**
 * @returns {Promise<{removed:boolean} & {likes:number,dislikes:number,score:number}>}
 */
async function removeReaction(userId, targetType, targetId) {
  const uid = toId(userId);
  const t = assertTargetType(targetType);
  const id = toId(targetId);

  const conn = await pool.getConnection();
  try {
    const [r] = await conn.execute(
      `DELETE FROM likes
       WHERE author_id=? AND target_type=? AND target_id=?`,
      [uid, t, id]
    );
    const s = await _summary(conn, t, id);
    return { removed: r.affectedRows > 0, ...s };
  } finally {
    conn.release();
  }
}

async function getPostSummary(postId) {
  return getSummary('post', postId);
}
async function getCommentSummary(commentId) {
  return getSummary('comment', commentId);
}
async function likePost(userId, postId) {
  return setReaction(userId, 'post', postId, 'like');
}
async function dislikePost(userId, postId) {
  return setReaction(userId, 'post', postId, 'dislike');
}
async function unlikePost(userId, postId) {
  return removeReaction(userId, 'post', postId);
}
async function likeComment(userId, commentId) {
  return setReaction(userId, 'comment', commentId, 'like');
}
async function dislikeComment(userId, commentId) {
  return setReaction(userId, 'comment', commentId, 'dislike');
}
async function unlikeComment(userId, commentId) {
  return removeReaction(userId, 'comment', commentId);
}

module.exports = {
  getSummary,
  getUserReaction,
  setReaction,
  removeReaction,

  getPostSummary,
  getCommentSummary,
  likePost,
  dislikePost,
  unlikePost,
  likeComment,
  dislikeComment,
  unlikeComment,

  ALLOWED_TARGETS: Array.from(ALLOWED_TARGETS),
  ALLOWED_TYPES: Array.from(ALLOWED_TYPES),
};