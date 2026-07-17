require('dotenv').config(); 
const express = require('express');
const cors = require('cors');
const path = require('path');

// Route Imports
const authRoutes = require('./routes/auth');
const packageRoutes = require('./routes/package'); 
const adminRoutes = require('./routes/admin'); 
const bookingRoutes = require('./routes/bookings'); // 👈 ADD THIS: Import bookings route
const userRoutes = require('./routes/users');
const app = express();

// --- 1. Global Middleware ---
app.use(cors());
app.use(express.json({ limit: '10mb' })); 
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// --- 2. Static File Serving ---
app.use('/pages', express.static(path.join(__dirname, '../frontend/pages')));
app.use('/css', express.static(path.join(__dirname, '../frontend/css')));
app.use('/js', express.static(path.join(__dirname, '../frontend/js')));
app.use('/assets', express.static(path.join(__dirname, '../frontend/assets')));

// --- 3. API Routes ---
app.use('/api/auth', authRoutes);
app.use('/api/packages', packageRoutes); // Public routes (search, details)
app.use('/api/admin', adminRoutes);       // Admin routes (stats, users, admin packages)
app.use('/api/bookings', bookingRoutes);
app.use('/api/users', userRoutes);  //  ADD THIS: Mount user routes under /api/users

// --- 4. Special Redirects ---
app.get('/', (req, res) => {
  res.redirect('/pages/index.html');
});

// --- 5. Error Handling ---
app.use((err, req, res, next) => {
  console.error("🔥 Server Error:", err.stack);
  res.status(500).json({ success: false, message: "Something went wrong on the server!" });
});

// --- 6. Start Server ---
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 Nepal Nirvana Server running on http://localhost:${PORT}`);
  console.log(`📊 Admin panel: http://localhost:${PORT}/pages/admin-np2024.html`);
});