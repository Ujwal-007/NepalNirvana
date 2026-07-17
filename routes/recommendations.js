const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { verifyToken } = require('../middleware/auth');
const { getRecommendations } = require('../algorithms/recommendation');

router.get('/', verifyToken, async (req, res) => {
  try {
    const [packages] = await db.query('SELECT * FROM packages WHERE is_active = 1');
    const [prefs] = await db.query('SELECT * FROM user_preferences WHERE user_id = ?', [req.user.id]);

    // Get user history (last 10 bookings/views)
    const [history] = await db.query(
      `SELECT p.category, p.difficulty, p.region FROM bookings b 
       JOIN packages p ON b.package_id = p.id 
       WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 10`,
      [req.user.id]
    );

    const recommendations = getRecommendations(prefs[0] || {}, packages, history, 8);
    res.json({ success: true, data: recommendations });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
