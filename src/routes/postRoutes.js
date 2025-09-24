const express = require('express');
const router = require('express').Router(); 

const postCtrl = require('../controllers/postController');
const { authRequired } = require('../middlewares/auth');
const { requireRole } = require('../middlewares/roles');

router.get('/', postCtrl.list);

router.get('/:id', postCtrl.getById);

router.get('/:id/comments', postCtrl.listComments);

router.post('/:id/comments', authRequired, postCtrl.addComment);

router.get('/:id/categories', postCtrl.getCategories);

router.get('/:id/like', postCtrl.getLikes);

router.post('/', authRequired, postCtrl.create);

router.post('/:id/like', authRequired, postCtrl.like);

router.delete('/:id/like', authRequired, postCtrl.unlike);

router.patch('/:id', authRequired, postCtrl.update);

router.delete('/:id', authRequired, postCtrl.remove);

router.patch('/:id/status', authRequired, requireRole('admin'), postCtrl.setStatus);

module.exports = router;