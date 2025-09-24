const bcrypt = require('bcrypt');

const ROUNDS = (() => {
  const n = Number(process.env.BCRYPT_ROUNDS || 10);
  return Number.isInteger(n) && n >= 4 && n <= 15 ? n : 10;
})();

/**
 * @param {string} plain 
 * @returns {Promise<string>} 
 */
async function hashPassword(plain) {
  if (typeof plain !== 'string') {
    throw new TypeError('hashPassword: password must be a string');
  }
  const salt = await bcrypt.genSalt(ROUNDS);
  return bcrypt.hash(plain, salt);
}

/**
 * @param {string} plain
 * @param {string} hash 
 * @returns {Promise<boolean>} 
 */
async function comparePassword(plain, hash) {
  if (typeof plain !== 'string' || typeof hash !== 'string') {
    return false;
  }
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

module.exports = {
  hashPassword,
  comparePassword,
};