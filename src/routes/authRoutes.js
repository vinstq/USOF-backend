'use strict';

const router = require('express').Router();

const authCtrl = require('../controllers/authController');
const { authRequired } = require('../middlewares/auth');
const validate = require('../middlewares/validate');

router.post('/register', authCtrl.register);
router.post('/login', authCtrl.login);

router.post('/logout', authRequired, authCtrl.logout);
router.get('/me', authRequired, authCtrl.me);

router.post('/password-reset', validate.requestPasswordReset(), authCtrl.requestPasswordReset);
router.post('/password-reset/:token', validate.setNewPassword(), authCtrl.resetPassword);


router.get('/confirm-email/:token', authCtrl.confirmEmail);
router.post('/confirm-email/:token', authCtrl.confirmEmail);

module.exports = router;