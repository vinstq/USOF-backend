const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');

function getUploadsDir() {
  return process.env.UPLOADS_DIR || 'uploads';
}

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'image/bmp',
  'image/heic',
  'image/heif',
]);

function normalizeUploadPath(p) {
  if (!p) return p;
  const clean = String(p).replace(/\\/g, '/').replace(/^\/+/, '');
  return clean.startsWith('uploads/') ? clean.slice('uploads/'.length) : clean;
}

function toAbsInUploads(relOrAbs) {
  const root = path.resolve(getUploadsDir());
  const p = String(relOrAbs || '');
  if (path.isAbsolute(p)) {
    return p;
  }
  return path.join(root, normalizeUploadPath(p));
}

function toRelInUploads(relOrAbs) {
  const root = path.resolve(getUploadsDir());
  const p = String(relOrAbs || '');
  if (path.isAbsolute(p)) {
    const rel = path.relative(root, p).replace(/\\/g, '/');
    return normalizeUploadPath(rel);
  }
  return normalizeUploadPath(p);
}

function buildPublicUrl(relPath, base = (process.env.APP_URL || '')) {
  const prefix = String(base || '').replace(/\/+$/, '');
  const rel = normalizeUploadPath(relPath || '');
  if (!rel) return null;
  return `${prefix}/uploads/${rel}`;
}

function ensureDirSync(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

function ensureParentDirSync(absFilePath) {
  ensureDirSync(path.dirname(absFilePath));
}

function safeUnlinkSync(relOrAbs, { withinUploads = true } = {}) {
  try {
    const abs = withinUploads ? toAbsInUploads(relOrAbs) : path.resolve(String(relOrAbs || ''));
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
  } catch (_) {}
}

async function safeUnlink(relOrAbs, { withinUploads = true } = {}) {
  try {
    const abs = withinUploads ? toAbsInUploads(relOrAbs) : path.resolve(String(relOrAbs || ''));
    await fsp.unlink(abs);
  } catch (_) {}
}

async function saveBufferToUploads(subdir, buffer, { prefix = 'file', ext = '' } = {}) {
  const name = uniqueFilename(prefix, ext);
  const rel = joinRel(subdir, name);
  const abs = toAbsInUploads(rel);
  ensureParentDirSync(abs);
  await fsp.writeFile(abs, buffer);
  return toRelInUploads(abs);
}

async function moveToUploads(srcAbsPath, subdir, filename = null, { prefix = 'file', ext = '' } = {}) {
  const name = filename || uniqueFilename(prefix, ext || path.extname(srcAbsPath));
  const rel = joinRel(subdir, name);
  const abs = toAbsInUploads(rel);
  ensureParentDirSync(abs);
  await fsp.rename(srcAbsPath, abs);
  return toRelInUploads(abs);
}

async function copyToUploads(srcAbsPath, subdir, filename = null, { prefix = 'file', ext = '' } = {}) {
  const name = filename || uniqueFilename(prefix, ext || path.extname(srcAbsPath));
  const rel = joinRel(subdir, name);
  const abs = toAbsInUploads(rel);
  ensureParentDirSync(abs);
  await fsp.copyFile(srcAbsPath, abs);
  return toRelInUploads(abs);
}

async function listInUploads(relDir) {
  const abs = toAbsInUploads(relDir);
  try {
    const items = await fsp.readdir(abs, { withFileTypes: true });
    return items.filter(d => d.isFile()).map(d => d.name);
  } catch {
    return [];
  }
}

async function cleanupOldFiles(relDir, olderThanMs) {
  const abs = toAbsInUploads(relDir);
  try {
    const now = Date.now();
    const items = await fsp.readdir(abs, { withFileTypes: true });
    await Promise.all(items.map(async (d) => {
      if (!d.isFile()) return;
      const p = path.join(abs, d.name);
      try {
        const st = await fsp.stat(p);
        if (now - st.mtimeMs > olderThanMs) {
          await fsp.unlink(p);
        }
      } catch (_) {}
    }));
  } catch (_) {}
}

function uniqueFilename(prefix = 'file', ext = '') {
  const safeExt = (ext || '').toString();
  const dotExt = safeExt && safeExt.startsWith('.') ? safeExt : (safeExt ? '.' + safeExt.replace(/^\./, '') : '');
  return `${String(prefix)}_${Date.now()}_${Math.round(Math.random() * 1e9)}${dotExt}`.replace(/\s+/g, '_');
}

function extFromMime(mimetype) {
  switch (String(mimetype || '').toLowerCase()) {
    case 'image/jpeg': return '.jpg';
    case 'image/png': return '.png';
    case 'image/webp': return '.webp';
    case 'image/gif': return '.gif';
    case 'image/svg+xml': return '.svg';
    case 'image/bmp': return '.bmp';
    case 'image/heic': return '.heic';
    case 'image/heif': return '.heif';
    default: return '';
  }
}

function isImageMime(mimetype) {
  return ALLOWED_IMAGE_MIME.has(String(mimetype || '').toLowerCase());
}

function joinRel(...parts) {
  const joined = path.join(...parts).replace(/\\/g, '/').replace(/^\/+/, '');
  return normalizeUploadPath(joined);
}

module.exports = {
  getUploadsDir,
  normalizeUploadPath,
  toAbsInUploads,
  toRelInUploads,
  buildPublicUrl,
  joinRel,

  ensureDirSync,
  ensureParentDirSync,
  safeUnlinkSync,
  safeUnlink,
  saveBufferToUploads,
  moveToUploads,
  copyToUploads,
  listInUploads,
  cleanupOldFiles,

  uniqueFilename,
  extFromMime,
  isImageMime,

  ALLOWED_IMAGE_MIME,
};