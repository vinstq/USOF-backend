const { randomUUID } = require('crypto');

const isProd = process.env.NODE_ENV === 'production';

function httpError(status, code, message, details) {
  const err = new Error(message || code || 'Error');
  err.status = Number.isInteger(status) ? status : 500;
  err.code = code || 'ERROR';
  if (details !== undefined) err.details = details;
  return err;
}

function notFound(req, res, next) {
  next(httpError(404, 'NOT_FOUND', 'Route not found'));
}

function errorHandler(err, req, res, next) {
  const requestId = req.id || req.headers['x-request-id'] || randomUUID();
  req.id = requestId;

  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Internal server error';
  let details;

  if (Number.isInteger(err.status)) {
    status = err.status;
    code = err.code || code;
    message = err.message || message;
    details = err.details;
  } else {
    if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
      status = 400;
      code = 'INVALID_JSON';
      message = 'Malformed JSON in request body';
    }
    else if (err.name === 'TokenExpiredError') {
      status = 401;
      code = 'TOKEN_EXPIRED';
      message = 'Authentication token expired';
    } else if (err.name === 'JsonWebTokenError') {
      status = 401;
      code = 'INVALID_TOKEN';
      message = 'Invalid authentication token';
    }
    else if (err.name === 'MulterError') {
      status = 400;
      code = 'UPLOAD_ERROR';
      message = err.message || 'File upload error';
    }
    else if (err.code === 'ER_DUP_ENTRY') {
      status = 409; 
      code = 'DUPLICATE';
      message = 'Duplicate entry';
    } else if (err.code === 'ER_NO_REFERENCED_ROW_2' || err.code === 'ER_ROW_IS_REFERENCED_2') {
      status = 409; 
      code = 'FK_CONSTRAINT';
      message = 'Data integrity constraint error';
    } else if (err.code === 'ER_BAD_FIELD_ERROR') {
      status = 400;
      code = 'BAD_FIELD';
      message = 'Unknown or invalid field';
    }
  }

  const payload = {
    error: {
      code,
      message,
    },
    request_id: requestId,
    path: req.originalUrl,
  };

  if (details && status < 500) {
    payload.error.details = details;
  }

  if (status >= 500 && !isProd) {
    payload.debug = {
      stack: err.stack,
      raw: { name: err.name, code: err.code, message: err.message },
    };
  }

  res.status(status).json(payload);
}

module.exports = {
  httpError,
  notFound,
  errorHandler,
};