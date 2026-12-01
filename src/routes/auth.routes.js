const express = require('express');
const authController = require('../controllers/auth.controller');
const { protect } = require('../middleware/auth.middleware');
const { authLimiter } = require('../middleware/rateLimit.middleware');
const { uploadAvatar } = require('../middleware/upload.middleware');
const validate = require('../middleware/validate.middleware');
const {
  registerValidator,
  loginValidator,
  updatePasswordValidator,
  updateMeValidator,
} = require('../validators/auth.validator');

const router = express.Router();

router.post('/register', authLimiter, registerValidator, validate, authController.register);
router.post('/login', authLimiter, loginValidator, validate, authController.login);
router.get('/me', protect, authController.getMe);
router.patch('/me', protect, updateMeValidator, validate, authController.updateMe);
router.post('/me/avatar', protect, uploadAvatar.single('avatar'), authController.uploadMyAvatar);
router.patch(
  '/password',
  protect,
  updatePasswordValidator,
  validate,
  authController.updatePassword
);

module.exports = router;
