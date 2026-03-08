const express = require('express');
const { pool } = require('../config/db');
const { authenticate, isAdmin } = require('../middleware/auth');
const router = express.Router();

// Get loyalty info for current user
router.get('/my', authenticate, async (req, res) => {
  try {
    const { rows: transactions } = await pool.query(
      'SELECT * FROM loyalty_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20',
      [req.user.id]
    );
    res.json({
      points: req.user.loyalty_points,
      dollar_value: ((req.user.loyalty_points / 100) * 5).toFixed(2),
      transactions
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch loyalty info' });
  }
});

module.exports = router;
