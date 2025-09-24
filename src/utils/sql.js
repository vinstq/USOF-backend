'use strict';

const fs = require('fs');

class SqlFilter {
  constructor(prefix = 'WHERE') {
    this.prefix = prefix;
    this.parts = [];
    this.params = [];
  }

  and(condition, ...params) {
    if (condition && typeof condition === 'string') {
      this.parts.push(condition);
      this.params.push(...params);
    }
    return this;
  }

  eq(col, value) {
    if (value !== undefined && value !== null) {
      this.parts.push(`${col} = ?`);
      this.params.push(value);
    }
    return this;
  }

  ne(col, value) {
    if (value !== undefined && value !== null) {
      this.parts.push(`${col} <> ?`);
      this.params.push(value);
    }
    return this;
  }

  in(col, values) {
    const list = toArray(values).filter(v => v !== undefined && v !== null);
    if (list.length > 0) {
      this.parts.push(`${col} IN (${placeholders(list.length)})`);
      this.params.push(...list);
    }
    return this;
  }

  notIn(col, values) {
    const list = toArray(values).filter(v => v !== undefined && v !== null);
    if (list.length > 0) {
      this.parts.push(`${col} NOT IN (${placeholders(list.length)})`);
      this.params.push(...list);
    }
    return this;
  }

  between(col, from, to, { inclusive = true } = {}) {
    if (from !== undefined && from !== null) {
      this.parts.push(`${col} ${inclusive ? '>=' : '>'} ?`);
      this.params.push(from);
    }
    if (to !== undefined && to !== null) {
      this.parts.push(`${col} ${inclusive ? '<=' : '<'} ?`);
      this.params.push(to);
    }
    return this;
  }

  betweenDate(col, dateFrom, dateTo) {
    if (dateFrom) {
      this.parts.push(`${col} >= ?`);
      this.params.push(String(dateFrom).trim() + ' 00:00:00');
    }
    if (dateTo) {
      this.parts.push(`${col} <= ?`);
      this.params.push(String(dateTo).trim() + ' 23:59:59');
    }
    return this;
  }

  like(col, term) {
    if (term !== undefined && term !== null && String(term).trim() !== '') {
      this.parts.push(`LOWER(${col}) LIKE ?`);
      this.params.push(`%${String(term).toLowerCase().trim()}%`);
    }
    return this;
  }

  search(columns, term) {
    const cols = Array.isArray(columns) ? columns.filter(Boolean) : [];
    const t = (term ?? '').toString().trim().toLowerCase();
    if (!cols.length || !t) return this;
    const orParts = cols.map(c => `LOWER(${c}) LIKE ?`);
    this.parts.push(`(${orParts.join(' OR ')})`);
    this.params.push(...Array(cols.length).fill(`%${t}%`));
    return this;
  }

  orGroup(builderFn) {
    const g = new SqlFilter('');
    builderFn(g);
    if (g.parts.length) {
      this.parts.push(`(${g.parts.join(' OR ')})`);
      this.params.push(...g.params);
    }
    return this;
  }

  toSql() {
    if (!this.parts.length) return '';
    return (this.prefix ? this.prefix + ' ' : '') + this.parts.join(' AND ');
  }
}

/**
 * @param {Object} cfg
 * @param {string}   cfg.sort          
 * @param {string}   cfg.order          
 * @param {string[]} cfg.allowed        
 * @param {Object}   cfg.map            
 * @param {string}   cfg.defaultSort   
 * @param {string}   cfg.defaultOrder   
 * @param {string}   cfg.secondary      
 * @returns {Object}
 */
function buildOrder({
  sort,
  order,
  allowed = [],
  map = {},
  defaultSort,
  defaultOrder = 'desc',
  secondary,
} = {}) {
  const safeOrder = sanitizeOrder(order || defaultOrder);
  const key = allowed.includes(String(sort)) ? String(sort) : String(defaultSort || allowed[0] || '');
  const expr = map[key];

  const orderExpr = expr || (isSafeOrderExpr(key) ? key : '');

  if (!orderExpr) {
    return { orderSql: '1', order: safeOrder, sort: key || null };
  }

  const parts = [`${orderExpr} ${safeOrder}`];
  if (secondary && typeof secondary === 'string' && secondary.trim()) {
    parts.push(secondary.trim());
  }
  return { orderSql: parts.join(', '), order: safeOrder, sort: key };
}

function isSafeOrderExpr(s) {
  if (!s) return false;
  return /^[a-z0-9_\.\(\)\s]+$/i.test(s);
}

function sanitizeOrder(v) {
  return String(v).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
}

/**
 * @returns {Object}
 */
function buildPagination({ page = 1, limit = 10, maxLimit = 100 } = {}) {
  const p = toInt(page, 1);
  const l = clamp(toInt(limit, 10), 1, maxLimit);
  const offset = (p - 1) * l;
  return {
    page: p,
    limit: l,
    offset,
    limitSql: 'LIMIT ? OFFSET ?',
    limitParams: [l, offset],
  };
}

function csvToIds(input) {
  if (Array.isArray(input)) {
    return input.map(Number).filter(n => Number.isInteger(n) && n > 0);
  }
  if (typeof input === 'string') {
    return input
      .split(',')
      .map(s => Number(s.trim()))
      .filter(n => Number.isInteger(n) && n > 0);
  }
  return [];
}

function placeholders(n) {
  if (!Number.isInteger(n) || n <= 0) return '';
  return Array(n).fill('?').join(',');
}

function toArray(v) {
  return Array.isArray(v) ? v : (v === undefined || v === null ? [] : [v]);
}

function toInt(v, def = 0) {
  const n = Number(v);
  return Number.isInteger(n) ? n : def;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

async function runSqlFile(pool, filePath) {
  const sql = fs.readFileSync(filePath, 'utf8');
  const statements = sql
    .split(/;\s*[\r\n]+/g)
    .map(s => s.trim())
    .filter(Boolean);

  const conn = await pool.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0;');
    for (const stmt of statements) {
      if (/^--/.test(stmt) || /^\/\*/.test(stmt)) continue;
      await conn.query(stmt);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1;');
  } finally {
    conn.release();
  }
}

module.exports = {
  SqlFilter,

  buildOrder,
  sanitizeOrder,

  buildPagination,

  csvToIds,
  placeholders,

  runSqlFile,
};