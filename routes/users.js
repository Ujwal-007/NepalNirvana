const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { verifyToken } = require('../middleware/auth');

// Get profile
router.get('/profile', verifyToken, async (req, res) => {
  try {
    const [rows] = await db.query('SELECT id, name, email, phone, address, avatar, role, created_at FROM users WHERE id = ?', [req.user.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'User not found' });

    const [prefs] = await db.query('SELECT * FROM user_preferences WHERE user_id = ?', [req.user.id]);
    
    // Updated Query: Counts grouped by status
    const [bookingStats] = await db.query(
      `SELECT 
         COUNT(*) as total,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
         SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed,
         SUM(CASE WHEN status != 'cancelled' THEN total_price ELSE 0 END) as spent
       FROM bookings WHERE user_id = ?`,
      [req.user.id]
    );

    res.json({
      success: true,
      data: {
        ...rows[0],
        preferences: prefs[0] || null,
        stats: bookingStats[0]
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Update profile
router.put('/profile', verifyToken, async (req, res) => {
  try {
    const { name, phone, address } = req.body;
    if (!name) return res.status(400).json({ success: false, message: 'Name is required' });

    await db.query('UPDATE users SET name = ?, phone = ?, address = ? WHERE id = ?',
      [name, phone || null, address || null, req.user.id]);

    res.json({ success: true, message: 'Profile updated successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Change password
router.put('/change-password', verifyToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) return res.status(400).json({ success: false, message: 'Both passwords required' });
    if (newPassword.length < 6) return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });

    const [rows] = await db.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    const match = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!match) return res.status(401).json({ success: false, message: 'Current password is incorrect' });

    const hash = await bcrypt.hash(newPassword, 10);
    await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, req.user.id]);
    res.json({ success: true, message: 'Password changed successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Update preferences
router.put('/preferences', verifyToken, async (req, res) => {
  try {
    const { preferred_difficulty, preferred_duration_min, preferred_duration_max, budget_min, budget_max, preferred_regions, preferred_categories } = req.body;

    await db.query(
      `INSERT INTO user_preferences (user_id, preferred_difficulty, preferred_duration_min, preferred_duration_max, budget_min, budget_max, preferred_regions, preferred_categories)
       VALUES (?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE preferred_difficulty=VALUES(preferred_difficulty), preferred_duration_min=VALUES(preferred_duration_min),
       preferred_duration_max=VALUES(preferred_duration_max), budget_min=VALUES(budget_min), budget_max=VALUES(budget_max),
       preferred_regions=VALUES(preferred_regions), preferred_categories=VALUES(preferred_categories)`,
      [req.user.id, preferred_difficulty || 'Moderate', preferred_duration_min || 1, preferred_duration_max || 14,
       budget_min || 0, budget_max || 150000,
       JSON.stringify(preferred_regions || []), JSON.stringify(preferred_categories || [])]
    );

    res.json({ success: true, message: 'Preferences saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
