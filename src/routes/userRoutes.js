const express = require('express');
const router = require('express').Router(); 

const { authRequired, authOptional } = require('../middlewares/auth');
const { requireRole, allowSelfOrRole } = require('../middlewares/roles');
const validate = require('../middlewares/validate');
const userCtrl = require('../controllers/userController');
const { uploadAvatar } = require('../config/multer');

router.get(
  '/',
  authRequired,
  requireRole('admin'),
  userCtrl.list
);

router.get('/:id', authOptional, userCtrl.getById);

router.patch(
  '/avatar',
  authRequired,
  uploadAvatar.single('avatar'),
  userCtrl.updateAvatar
);

router.post(
  '/',
  authRequired,
  requireRole('admin'),
  userCtrl.create
);

router.patch(
  '/:id',
  authRequired,
  allowSelfOrRole('id', 'admin'),
   ...validate.userUpdate(), 
  userCtrl.update
);

router.delete(
  '/:id',
  authRequired,
  requireRole('admin'),
  userCtrl.remove
);

module.exports = router;
