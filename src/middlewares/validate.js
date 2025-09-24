'use strict';
const { validationResult, matchedData } = require('express-validator');
console.log('[validate.js] loaded from:', __filename);

function requireBoth(keys = [], message) {
  return (req, res, next) => {
    const data = req.body || {};
    const present = keys.map(k => Object.prototype.hasOwnProperty.call(data, k));
    const any = present.some(Boolean);
    const all = present.every(Boolean);
    if (any && !all) {
      return next(badField(message || `Fields ${keys.join(' and ')} must be provided together`));
    }
    next();
  };
}

function userUpdate() {
  const schema = {
    full_name:     { type: 'string', trim: true, minLength: 1, maxLength: 100 },
    email:         { type: 'email' },
    password_old:  { type: 'string', minLength: 6 },
    password_new:  { type: 'string', minLength: 6 },
    role:          { type: 'enum', in: ['user', 'admin'] },
  };

  return [
    makeValidator('body', schema, { allowUnknown: false, atLeastOne: true }),
    requireBoth(['password_old', 'password_new'], 'Both password_old and password_new are required'),
  ];
}

function requestPasswordReset() {
  return (req, res, next) => {
    console.log('[validate] requestPasswordReset body=', req.body);
    const body  = req.body && typeof req.body === 'object' ? req.body : {};
    const email = typeof body.email === 'string' ? body.email.trim() : undefined;
    const login = typeof body.login === 'string' ? body.login.trim() : undefined;

    const hasEmail = !!email;
    const hasLogin = !!login;

    if ((!hasEmail && !hasLogin) || (hasEmail && hasLogin)) {
      return next(badField('Provide either "email" or "login" (exactly one)'));
    }
    if (hasEmail && !isEmail(email)) {
      return next(badField('email must be a valid email'));
    }

    if (hasEmail) {
      req.body = { email };
    } else {
      req.body = { login };
    }
    next();
  };
}

function replaceInPlace(target, src = {}) {
  if (!target || typeof target !== 'object') return;
    for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, src);
}

function setNewPassword() {
  return (req, res, next) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const password = typeof body.password === 'string' ? body.password : undefined;
    const confirm  = typeof body.confirmPassword === 'string' ? body.confirmPassword : undefined;

    if (!password || password.length < 6) {
      return next(badField('password is required and must be at least 6 characters'));
    }

    if (confirm != null && confirm !== password) {
      return next(badField('Passwords do not match'));
    }

    replaceInPlace(req.body, { password });
    next();
  };
}

function badField(message = 'Unknown or invalid field') {
  const err = new Error(message);
  err.status = 400;
  err.code = 'BAD_FIELD';
  return err;
}

function isEmail(v) {
  return typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

function isISODate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true') return true;
    if (s === 'false') return false;
  }
  return v;
}

function toNumber(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  return v;
}

function normalizeString(v, { trim } = {}) {
  if (typeof v !== 'string') return v;
  return trim ? v.trim() : v;
}

function ensureArrayFromCsvOrArray(v, { csv, arrayOf }) {
  let arr = v;
  if (csv && typeof v === 'string') {
    arr = v.split(',').map(s => s.trim()).filter(s => s !== '');
  }
  if (!Array.isArray(arr)) return { ok: false, value: v };

  if (arrayOf === 'number') {
    const nums = arr.map(toNumber);
    if (nums.some(n => typeof n !== 'number' || Number.isNaN(n))) {
      return { ok: false, value: v };
    }
    arr = nums;
  } else if (arrayOf === 'string') {
    arr = arr.map(String);
  }
  return { ok: true, value: arr };
}

function makeValidator(target, schema = {}, opts = {}) {
  const {
    allowUnknown = false,
    atLeastOne = false,
  } = opts;

  return (req, res, next) => {
    const data = target === 'body' ? (req.body || {}) : (req.query || {});
    const keys = Object.keys(data);

    if (!allowUnknown) {
      for (const k of keys) {
        if (!Object.prototype.hasOwnProperty.call(schema, k)) {
          return next(badField(`Unknown field: ${k}`));
        }
      }
    }

    if (atLeastOne) {
      const hasAny = keys.some(k => Object.prototype.hasOwnProperty.call(schema, k));
      if (!hasAny) return next(badField('No updatable fields provided'));
    }

    const out = { ...data };

    for (const [key, rule] of Object.entries(schema)) {
      let v = out[key];

      const isProvided = v !== undefined;
      if (rule.required && !isProvided) {
        return next(badField(`Missing required field: ${key}`));
      }
      if (!isProvided) continue;

      if (rule.type === 'string') {
        if (typeof v !== 'string') return next(badField(`${key} must be string`));
        v = normalizeString(v, { trim: !!rule.trim });
        if (rule.minLength && v.length < rule.minLength) {
          return next(badField(`${key} is too short`));
        }
        if (rule.maxLength && v.length > rule.maxLength) {
          return next(badField(`${key} is too long`));
        }
        out[key] = v;
        continue;
      }

      if (rule.type === 'email') {
        if (!isEmail(v)) return next(badField(`${key} must be a valid email`));
        out[key] = String(v).trim();
        continue;
      }

      if (rule.type === 'number') {
        const n = toNumber(v);
        if (typeof n !== 'number' || Number.isNaN(n)) {
          return next(badField(`${key} must be number`));
        }
        if (rule.min !== undefined && n < rule.min) return next(badField(`${key} must be >= ${rule.min}`));
        if (rule.max !== undefined && n > rule.max) return next(badField(`${key} must be <= ${rule.max}`));
        out[key] = n;
        continue;
      }

      if (rule.type === 'boolean') {
        const b = toBool(v);
        if (typeof b !== 'boolean') return next(badField(`${key} must be boolean`));
        out[key] = b;
        continue;
      }

      if (rule.type === 'enum') {
        if (!Array.isArray(rule.in) || !rule.in.length) {
          return next(badField(`Enum for ${key} is not configured`));
        }
        if (!rule.in.includes(v)) return next(badField(`${key} must be one of: ${rule.in.join(', ')}`));
        out[key] = v;
        continue;
      }

      if (rule.type === 'array') {
        const { ok, value } = ensureArrayFromCsvOrArray(v, { csv: !!rule.csv, arrayOf: rule.arrayOf });
        if (!ok) return next(badField(`${key} must be array${rule.arrayOf ? ' of ' + rule.arrayOf : ''}`));
        if (rule.minItems !== undefined && value.length < rule.minItems) {
          return next(badField(`${key} must have at least ${rule.minItems} items`));
        }
        if (rule.maxItems !== undefined && value.length > rule.maxItems) {
          return next(badField(`${key} must have at most ${rule.maxItems} items`));
        }
        if (rule.unique) {
          const s = new Set(value.map(JSON.stringify));
          if (s.size !== value.length) return next(badField(`${key} must contain unique items`));
        }
        out[key] = value;
        continue;
      }

      if (rule.type === 'date') {
        if (!isISODate(v)) return next(badField(`${key} must be YYYY-MM-DD`));
        out[key] = v;
        continue;
      }

      return next(badField(`Unknown rule type for ${key}`));
    }

    if (target === 'body') replaceInPlace(req.body, out);
    else replaceInPlace(req.query, out);

    return next();
  };
}

function pagination({ sortIn = [], defaultSort = null, defaultOrder = 'DESC', maxLimit = 100 } = {}) {
  return (req, res, next) => {
    const q = req.query || {};
    let page = toNumber(q.page);
    if (!Number.isInteger(page) || page <= 0) page = 1;

    let limit = toNumber(q.limit);
    if (!Number.isInteger(limit) || limit <= 0) limit = 10;
    if (maxLimit && limit > maxLimit) limit = maxLimit;

    let sort = q.sort || defaultSort || (sortIn[0] || null);
    if (sortIn.length && sort && !sortIn.includes(String(sort))) {
      return next(badField(`sort must be one of: ${sortIn.join(', ')}`));
    }

    let order = (q.order || defaultOrder || 'DESC').toString().toUpperCase();
    if (!['ASC', 'DESC'].includes(order)) {
      return next(badField(`order must be ASC or DESC`));
    }

    Object.assign(q, { page, limit, sort, order });
    next();
  };
}

function applyValidated(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: errors.array() } });
  }

  req.validated = {
    query:  matchedData(req, { locations: ['query'] }),
    body:   matchedData(req, { locations: ['body'] }),
    params: matchedData(req, { locations: ['params'] }),
  };

  next();
}

module.exports = {
  body: (schema, opts) => makeValidator('body', schema, opts || {}),
  query: (schema, opts) => makeValidator('query', schema, opts || {}),
  pagination,
  badField, 
  requireBoth,
  userUpdate,
  requestPasswordReset,
  setNewPassword,
  applyValidated,
};