const jwt = require('jsonwebtoken');
const { httpError } = require('../middlewares/errors');

const DEFAULT_ALG = 'HS256';

function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw httpError(500, 'JWT_MISCONFIGURED', 'JWT secret is not configured');
  }
  return secret;
}

/**
 * @param {object} payload 
 * @param {object} [opts]
 * @param {string|number} [opts.expiresIn] 
 * @returns {string}
 */
function signToken(payload, opts = {}) {
  if (payload == null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('signToken: payload must be a non-null object');
  }

  const secret = getSecret();

  const signOptions = {
    algorithm: DEFAULT_ALG,
    expiresIn: opts.expiresIn || process.env.JWT_EXPIRES || '7d',
  };

  if (process.env.JWT_ISSUER)  signOptions.issuer  = process.env.JWT_ISSUER;
  if (process.env.JWT_AUDIENCE) signOptions.audience = process.env.JWT_AUDIENCE;

  return jwt.sign(payload, secret, signOptions);
}

/**
 * @param {string} token
 * @returns {object}
 */
function verifyToken(token) {
  if (typeof token !== 'string' || token.trim() === '') {
    throw httpError(401, 'INVALID_TOKEN', 'Invalid authentication token');
  }

  const secret = getSecret();

  const verifyOptions = {
    algorithms: [DEFAULT_ALG],
  };
  if (process.env.JWT_ISSUER)  verifyOptions.issuer  = process.env.JWT_ISSUER;
  if (process.env.JWT_AUDIENCE) verifyOptions.audience = process.env.JWT_AUDIENCE;

  return jwt.verify(token, secret, verifyOptions);
}

module.exports = {
  signToken,
  verifyToken,
};