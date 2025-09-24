const { httpError } = require('./errors');

function isAdmin(req) {
  return !!(req.user && req.user.role === 'admin');
}

function assertAuth(req) {
  if (!req.user) throw httpError(401, 'UNAUTHORIZED', 'Auth required');
}

function readNumericId(req, paramName) {
  const raw = req.params?.[paramName];
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw httpError(400, 'BAD_PARAM', `Invalid parameter '${paramName}'`);
  }
  return id;
}

function requireRole(role) {
  return (req, res, next) => {
    console.log('[requireRole]', { user: req.user });

    try {
      assertAuth(req);
      if (req.user.role !== role) {
        return next(httpError(403, 'FORBIDDEN', 'Insufficient permissions'));
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

function requireAnyRole(...roles) {
  const allowed = roles.flat();
  return (req, res, next) => {
    try {
      assertAuth(req);
      if (!allowed.includes(req.user.role)) {
        return next(httpError(403, 'FORBIDDEN', 'Insufficient permissions'));
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

function allowSelfOrRole(paramName, role) {
  return (req, res, next) => {
    try {
      assertAuth(req);
      const targetId = readNumericId(req, paramName);
      const isSelf = Number(req.user.id) === targetId;
      const hasRole = req.user.role === role;
      if (!isSelf && !hasRole) {
        return next(httpError(403, 'FORBIDDEN', 'Insufficient permissions'));
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

function allowSelfOrRoles(paramName, roles) {
  const allowed = Array.isArray(roles) ? roles : [roles];
  return (req, res, next) => {
    try {
      assertAuth(req);
      const targetId = readNumericId(req, paramName);
      const isSelf = Number(req.user.id) === targetId;
      const hasRole = allowed.includes(req.user.role);
      if (!isSelf && !hasRole) {
        return next(httpError(403, 'FORBIDDEN', 'Insufficient permissions'));
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

function allowSelfOrAdmin(paramName = 'id') {
  return allowSelfOrRole(paramName, 'admin');
}

module.exports = {
  isAdmin,               
  requireRole,
  requireAnyRole,
  allowSelfOrRole,
  allowSelfOrRoles,
  allowSelfOrAdmin,
};