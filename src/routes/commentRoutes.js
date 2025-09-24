const express = require('express');
const router = require('express').Router();  

const commentCtrl = require('../controllers/commentController');
const { authRequired, authOptional } = require('../middlewares/auth');

router.get('/:id', authOptional, commentCtrl.getById);

router.get('/:id/like', authOptional, commentCtrl.getLikes);

router.post('/:id/like', authRequired, commentCtrl.like);

router.delete('/:id/like', authRequired, commentCtrl.unlike);

router.patch('/:id', authRequired, commentCtrl.updateStatus);

router.delete('/:id', authRequired, commentCtrl.remove);

module.exports = router;