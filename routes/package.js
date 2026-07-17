const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { verifyToken, verifyAdmin } = require('../middleware/auth');

// 1. GET ALL PACKAGES (Public)
router.get('/', async (req, res) => {
  try {
    const { search, category, difficulty, minPrice, maxPrice, minDuration, maxDuration, sort } = req.query;
    let query = 'SELECT * FROM packages WHERE is_active = 1';
    const params = [];

    if (search) { 
        query += ' AND (name LIKE ? OR description LIKE ? OR region LIKE ?)'; 
        const s = `%${search}%`; params.push(s, s, s); 
    }
    if (category) { query += ' AND category = ?'; params.push(category); }
    if (difficulty) { query += ' AND difficulty = ?'; params.push(difficulty); }
    if (minPrice) { query += ' AND price >= ?'; params.push(minPrice); }
    if (maxPrice) { query += ' AND price <= ?'; params.push(maxPrice); }
    if (minDuration) { query += ' AND duration >= ?'; params.push(minDuration); }
    if (maxDuration) { query += ' AND duration <= ?'; params.push(maxDuration); }

    const sortMap = { 
        price_asc: 'price ASC', price_desc: 'price DESC', 
        rating: 'rating DESC', duration: 'duration ASC', popular: 'review_count DESC' 
    };
    query += ` ORDER BY ${sortMap[sort] || 'rating DESC'}`;

    const [rows] = await db.query(query, params);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("Error fetching packages:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// 1.5. GET DISTINCT CATEGORIES
router.get('/meta/categories', async (req, res) => {
  try {
    const [rows] = await db.query('SELECT DISTINCT category FROM packages WHERE is_active = 1 AND category IS NOT NULL AND category != ""');
    res.json({ success: true, data: rows.map(row => row.category) });
  } catch (err) { res.status(500).json({ success: false, message: 'Server error' }); }
});

// 2. GET SINGLE PACKAGE
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM packages WHERE id = ? AND is_active = 1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Package not found' });
    await db.query('INSERT INTO package_views (package_id) VALUES (?)', [req.params.id]).catch(() => {});
    const [reviews] = await db.query(`SELECT r.*, u.name as user_name FROM reviews r JOIN users u ON r.user_id = u.id WHERE r.package_id = ? ORDER BY r.created_at DESC LIMIT 10`, [req.params.id]);
    res.json({ success: true, data: { ...rows[0], reviews } });
  } catch (err) { res.status(500).json({ success: false, message: 'Server error' }); }
});

// 3. POST CREATE NEW PACKAGE
router.post('/', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const { name, description, price, duration, difficulty, max_people, region, category, max_altitude, image_url, includes, excludes } = req.body;
    const query = `INSERT INTO packages (name, description, price, duration, difficulty, max_people, region, category, max_altitude, image_url, includes, excludes, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`;
    const [result] = await db.query(query, [name, description, price, duration, difficulty, max_people, region, category, max_altitude || 0, image_url, JSON.stringify(includes || []), JSON.stringify(excludes || [])]);
    res.json({ success: true, message: 'Package created successfully!', id: result.insertId });
  } catch (err) { res.status(500).json({ success: false, message: 'Database error' }); }
});

// 4. POST SUBMIT REVIEW
router.post('/:id/review', verifyToken, async (req, res) => {
  try {
    const { rating, comment } = req.body;
    const [booked] = await db.query('SELECT id FROM bookings WHERE user_id = ? AND package_id = ? AND status IN ("confirmed","completed")', [req.user.id, req.params.id]);
    if (booked.length === 0) return res.status(403).json({ success: false, message: 'Only customers who booked this tour can leave a review' });
    await db.query('INSERT INTO reviews (user_id, package_id, rating, comment) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE rating=VALUES(rating), comment=VALUES(comment)', [req.user.id, req.params.id, rating, comment || null]);
    const [avg] = await db.query('SELECT AVG(rating) as avg, COUNT(*) as cnt FROM reviews WHERE package_id = ?', [req.params.id]);
    await db.query('UPDATE packages SET rating = ?, review_count = ? WHERE id = ?', [avg[0].avg, avg[0].cnt, req.params.id]);
    res.json({ success: true, message: 'Review submitted' });
  } catch (err) { res.status(500).json({ success: false, message: 'Server error' }); }
});

module.exports = router;