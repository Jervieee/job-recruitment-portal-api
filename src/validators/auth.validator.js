const { body } = require('express-validator');

const registerValidator = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('Full name is required')
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be between 2 and 100 characters'),
  body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Please provide a valid email address')
    .normalizeEmail(),
  body('password')
    .notEmpty()
    .withMessage('Password is required')
    .isLength({ min: 8, max: 128 })
    .withMessage('Password must be between 8 and 128 characters')
    .matches(/^(?=.*[A-Za-z])(?=.*\d).+$/)
    .withMessage('Password must contain at least one letter and one number'),
  body('role')
    .optional()
    .isIn(['job_seeker', 'employer'])
    .withMessage('Self-registration role must be either job_seeker or employer'),
];

const loginValidator = [
  body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Please provide a valid email address')
    .normalizeEmail(),
  body('password').notEmpty().withMessage('Password is required'),
];

const updatePasswordValidator = [
  body('currentPassword')
    .notEmpty()
    .withMessage('Current password is required'),
  body('newPassword')
    .notEmpty()
    .withMessage('New password is required')
    .isLength({ min: 8, max: 128 })
    .withMessage('New password must be between 8 and 128 characters')
    .matches(/^(?=.*[A-Za-z])(?=.*\d).+$/)
    .withMessage('New password must contain at least one letter and one number'),
];

const updateMeValidator = [
  body('name')
    .optional()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be between 2 and 100 characters'),
  body('nickname')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 60 })
    .withMessage('Nickname cannot exceed 60 characters'),
  body('jobTitle')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 100 })
    .withMessage('Job title cannot exceed 100 characters'),
  body('avatarUrl')
    .optional({ checkFalsy: true })
    .custom((val) => {
      if (!val) return true;
      if (val.startsWith('/uploads/avatars/') || val.startsWith('/images/')) return true;
      return /^https?:\/\/.+/.test(val);
    })
    .withMessage('Avatar URL must be a valid http(s) URL or uploaded photo path'),
];

module.exports = {
  registerValidator,
  loginValidator,
  updatePasswordValidator,
  updateMeValidator,
};
