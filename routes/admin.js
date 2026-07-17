const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { verifyAdmin } = require('../middleware/auth');

// Dashboard Stats
router.get('/stats', verifyAdmin, async (req, res) => {
  try {
    const [[users]] = await db.query('SELECT COUNT(*) as total FROM users WHERE role = "customer"');
    const [[bookingsCount]] = await db.query('SELECT COUNT(*) as total FROM bookings');
    const [[revenue]] = await db.query('SELECT COALESCE(SUM(total_price),0) as total FROM bookings WHERE status != "cancelled"');
    const [[packages]] = await db.query('SELECT COUNT(*) as total FROM packages WHERE is_active = 1');
    const [[pending]] = await db.query('SELECT COUNT(*) as total FROM bookings WHERE status = "pending"');

    // Corrected: JOIN both users and packages to grab relational name values
    const [recentBookings] = await db.query(`
      SELECT 
        b.id, 
        u.name AS user_name, 
        p.name AS package_name, 
        b.total_price, 
        b.status, 
        b.created_at 
      FROM bookings b
      JOIN users u ON b.user_id = u.id
      JOIN packages p ON b.package_id = p.id
      ORDER BY b.created_at DESC 
      LIMIT 10
    `);

    // Grouping by the package name from the packages join table instead of an isolated string
    const [topPackages] = await db.query(`
      SELECT 
        p.name AS name, 
        COUNT(b.id) AS bookings, 
        COALESCE(SUM(b.total_price), 0) AS revenue
      FROM bookings b
      JOIN packages p ON b.package_id = p.id
      WHERE b.status != "cancelled"
      GROUP BY p.name 
      ORDER BY bookings DESC 
      LIMIT 5
    `);

    res.json({
      success: true,
      data: { 
        users: users.total, 
        bookings: bookingsCount.total, 
        revenue: revenue.total, 
        packages: packages.total, 
        pendingBookings: pending.total, 
        recentBookings, 
        topPackages 
      }
    });
  } catch (err) {
    console.error("Dashboard Stats Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Get all bookings
router.get('/bookings', verifyAdmin, async (req, res) => {
  try {
    const { status } = req.query;
    
    // Corrected: JOIN both users and packages to grab relational name values
    let query = `
      SELECT 
        b.id, 
        u.name AS user_name, 
        p.name AS package_name, 
        b.total_price, 
        b.status, 
        b.created_at 
      FROM bookings b
      JOIN users u ON b.user_id = u.id
      JOIN packages p ON b.package_id = p.id
    `;
    
    const params = [];
    if (status) { 
      query += ' WHERE b.status = ?'; 
      params.push(status); 
    }
    query += ' ORDER BY b.created_at DESC';

    const [rows] = await db.query(query, params);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("Get Bookings Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Update booking status
router.put('/bookings/:id', verifyAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['pending', 'confirmed', 'cancelled', 'completed'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    await db.query('UPDATE bookings SET status = ? WHERE id = ?', [status, req.params.id]);
    res.json({ success: true, message: 'Booking status updated' });
  } catch (err) {
    console.error("Update Booking Status Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Get all users
router.get('/users', verifyAdmin, async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT id, name, email, phone, role, created_at FROM users WHERE role = "customer" ORDER BY created_at DESC'
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("Get Users Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Get all packages (admin)
router.get('/packages', verifyAdmin, async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM packages ORDER BY created_at DESC');
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("Get Packages Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Add package
router.post('/packages', verifyAdmin, async (req, res) => {
  try {
    const { 
      name, description, price, duration, difficulty, 
      region, category, max_people, image_url, 
      includes, excludes, altitude, max_altitude 
    } = req.body;

    if (!name || !price || !duration) {
      return res.status(400).json({ success: false, message: 'Name, price and duration are required' });
    }

    const finalAltitude = altitude || max_altitude || 0;

    const [result] = await db.query(
      `INSERT INTO packages (
        name, description, price, duration, difficulty, 
        region, category, max_people, image_url, 
        includes, excludes, altitude
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        name, description, price, duration, difficulty || 'Moderate', 
        region, category || 'Trekking', max_people || 20, image_url, 
        Array.isArray(includes) ? JSON.stringify(includes) : includes, 
        Array.isArray(excludes) ? JSON.stringify(excludes) : excludes, 
        finalAltitude
      ]
    );

    res.status(201).json({ success: true, message: 'Package created', id: result.insertId });
  } catch (err) {
    console.error("Add Package Error:", err);
    res.status(500).json({ success: false, message: 'Database error: ' + err.message });
  }
});

// Update package
router.put('/packages/:id', verifyAdmin, async (req, res) => {
  try {
    const { 
      name, description, price, duration, difficulty, 
      region, category, max_people, image_url, 
      includes, excludes, altitude, max_altitude, is_active 
    } = req.body;

    const finalAltitude = altitude !== undefined ? altitude : (max_altitude || 0);

    await db.query(
      `UPDATE packages SET 
        name=?, description=?, price=?, duration=?, difficulty=?, 
        region=?, category=?, max_people=?, image_url=?, 
        includes=?, excludes=?, altitude=?, is_active=? 
      WHERE id=?`,
      [
        name, description, price, duration, difficulty, 
        region, category, max_people, image_url, 
        Array.isArray(includes) ? JSON.stringify(includes) : includes, 
        Array.isArray(excludes) ? JSON.stringify(excludes) : excludes, 
        finalAltitude, 
        is_active !== undefined ? is_active : 1, 
        req.params.id
      ]
    );
    res.json({ success: true, message: 'Package updated' });
  } catch (err) {
    console.error("Update Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Delete (soft) package
router.delete('/packages/:id', verifyAdmin, async (req, res) => {
  try {
    await db.query('UPDATE packages SET is_active = 0 WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Package removed' });
  } catch (err) {
    console.error("Delete Package Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Get single package for editing
router.get('/packages/:id', verifyAdmin, async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM packages WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error("Get Single Package Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;