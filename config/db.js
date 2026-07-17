const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD, // No fallback to empty, force .env value
  database: process.env.DB_NAME || 'nepalnirvana',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: '+05:45'
});

pool.getConnection()
  .then(conn => {
    console.log('✅ MySQL connected successfully to:', process.env.DB_NAME);
    conn.release();
  })
  .catch(err => {
    console.error('❌ MySQL connection failed! Check your .env file.');
    console.error('Error Details:', err.message);
    // Don't exit process so we can see the logs
  });

module.exports = pool;