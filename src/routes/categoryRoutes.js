const express = require('express');
const router = require('express').Router();

const categoryCtrl = require('../controllers/categoryController');
const { authRequired, authOptional } = require('../middlewares/auth');
const { requireRole } = require('../middlewares/roles');

router.get('/', categoryCtrl.list);

router.get('/:id', categoryCtrl.getById);

router.get('/:id/posts', authOptional, categoryCtrl.listPosts);

router.post('/', authRequired, requireRole('admin'), categoryCtrl.create);

router.patch('/:id', authRequired, requireRole('admin'), categoryCtrl.update);

router.delete('/:id', authRequired, requireRole('admin'), categoryCtrl.remove);

module.exports = router;