const fs = require('fs');
const path = require('path');
const multer = require('multer');

const UPLOADS_DIR = process.env.UPLOADS_DIR || 'uploads';
const MAX_AVATAR_MB = Number(process.env.MAX_AVATAR_MB || 2);
const MAX_POST_IMAGE_MB = Number(process.env.MAX_POST_IMAGE_MB || 5);
const MAX_POST_IMAGES_COUNT = Number(process.env.MAX_POST_IMAGES_COUNT || 10);

const UPLOADS_ABS = path.resolve(UPLOADS_DIR);

const AVATARS_SUBDIR = 'avatars';
const POST_IMAGES_SUBDIR = 'post-images';

const AVATARS_ABS = path.join(UPLOADS_ABS, AVATARS_SUBDIR);
const POST_IMAGES_ABS = path.join(UPLOADS_ABS, POST_IMAGES_SUBDIR);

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

ensureDir(UPLOADS_ABS);
ensureDir(AVATARS_ABS);
ensureDir(POST_IMAGES_ABS);

function imageFileFilter(req, file, cb) {
  if (!file || !file.mimetype || !ALLOWED_IMAGE_MIME.has(file.mimetype)) {
    const err = new multer.MulterError('LIMIT_UNEXPECTED_FILE');
    err.message = 'Only image files are allowed';
    return cb(err);
  }
  cb(null, true);
}

function extFromMime(mimetype) {
  switch (mimetype) {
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

function makeFilename(prefix) {
  return function (_req, file, cb) {
    const origExt = path.extname(file.originalname || '') || extFromMime(file.mimetype) || '';
    const safeExt = origExt.toLowerCase().slice(0, 10); 
    const unique = `${Date.now()}_${Math.round(Math.random() * 1e9)}`;
    cb(null, `${prefix}_${unique}${safeExt}`);
  };
}

const storageAvatars = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, AVATARS_ABS),
  filename: makeFilename('avatar'),
});

const storagePostImages = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, POST_IMAGES_ABS),
  filename: makeFilename('post'),
});

const uploadAvatar = multer({
  storage: storageAvatars,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: MAX_AVATAR_MB * 1024 * 1024,
    files: 1,
  },
});

const uploadPostImages = multer({
  storage: storagePostImages,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: MAX_POST_IMAGE_MB * 1024 * 1024,
    files: MAX_POST_IMAGES_COUNT,
  },
});

module.exports = {
  uploadAvatar,
  uploadPostImages,
  imageFileFilter,
  paths: {
    root: UPLOADS_ABS,
    avatars: AVATARS_ABS,
    postImages: POST_IMAGES_ABS,
    rel: {
      avatars: `${UPLOADS_DIR}/${AVATARS_SUBDIR}`,
      postImages: `${UPLOADS_DIR}/${POST_IMAGES_SUBDIR}`,
    },
  },
};

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}