const jwt = require('jsonwebtoken');
const { httpError } = require('./errors');
const VERIFY_OPTS = { algorithms: ['HS256'] };
const crypto = require('crypto');
const { verifyToken } = require('../utils/jwt');
const { pool } = require('../config/db');

function getTokenFromHeader(req) {
  const h = req.headers?.authorization || req.headers?.Authorization;
  if (!h) return null;
  const parts = String(h).split(' ');
  if (parts.length !== 2) return null;
  const [scheme, token] = parts;
  if (!/^Bearer$/i.test(scheme)) return null;
  return token || null;
}
function verifyAndBuildUser(token) {
  if (!process.env.JWT_SECRET) {
    throw httpError(500, 'JWT_MISCONFIGURED', 'JWT secret is not configured');
  }
  const payload = jwt.verify(token, process.env.JWT_SECRET, VERIFY_OPTS);

  const idRaw = payload.id ?? payload.sub;
  const id = Number.isInteger(idRaw) ? idRaw : Number(idRaw);

  if (!id || id <= 0) {
    throw httpError(401, 'INVALID_TOKEN_PAYLOAD', 'Token payload does not contain a valid user id');
  }

  const role = payload.role || 'user';
  const login = payload.login || undefined;

  return { id, role, login };
}

async function authRequired(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const m = /^Bearer\s+(.+)$/.exec(h);
    if (!m) return next(unauthorized('Auth required'));

    const rawToken = m[1];

    let payload;
    try {
      payload = verifyToken(rawToken);
    } catch {
      return next(unauthorized('Invalid token'));
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const [rows] = await pool.execute(
      'SELECT 1 FROM token_blacklist WHERE token_hash = ? AND expires_at > NOW() LIMIT 1',
      [tokenHash]
    );
    if (rows.length) {
      return next(unauthorized('Token revoked', 'TOKEN_REVOKED'));
    }

    req.user = payload;
    return next();
  } catch (err) {
    return next(err);
  }
}

function authOptional(req, res, next) {
  const h = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/.exec(h);
  if (!m) return next();
  try {
    const rawToken = m[1];
    req.user = verifyToken(rawToken);
  } catch { }
  return next();
}
function unauthorized(message = 'Unauthorized', code = 'UNAUTHORIZED') {
  const err = new Error(message);
  err.status = 401;
  err.code = code;
  return err;
}

module.exports = {
  authOptional,
  authRequired,
  getTokenFromHeader,
};