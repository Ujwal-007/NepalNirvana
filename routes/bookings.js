const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');
const db = require('../config/db');
const { verifyToken } = require('../middleware/auth');

// Setup eSewa Constants from Environment Variables
const ESEWA_SECRET_KEY = process.env.ESEWA_SECRET_KEY || '8gBm/:&EnhH.1/q'; 
const ESEWA_PRODUCT_CODE = process.env.ESEWA_PRODUCT_CODE || 'EPAYTEST';
const ESEWA_STATUS_URL = process.env.NODE_ENV === 'production'
  ? 'https://epay.esewa.com.np/api/epay/transaction/status'
  : 'https://rc-epay.esewa.com.np/api/epay/transaction/status';

// =========================================================================
// HELPER FUNCTIONS
// =========================================================================

/**
 * Generates an eSewa v2 compliant signature string using HMAC-SHA256
 * Format must be exact: total_amount=X,transaction_uuid=Y,product_code=Z
 */
function generateEsewaSignature(totalAmount, transactionUuid, productCode) {
  const message = `total_amount=${totalAmount},transaction_uuid=${transactionUuid},product_code=${productCode}`;
  return crypto
    .createHmac('sha256', ESEWA_SECRET_KEY)
    .update(message)
    .digest('base64');
}

/**
 * Dynamically updates or inserts customer preferences for Nepal Nirvana's Recommendation Engine
 */
async function updateUserPreferences(userId, pkg) {
  try {
    const [existing] = await db.query('SELECT * FROM user_preferences WHERE user_id = ?', [userId]);
    
    const minDuration = Math.max(1, pkg.duration - 3);
    const maxDuration = pkg.duration + 3;
    const budgetMax = pkg.price * 1.5;

    if (existing.length === 0) {
      await db.query(
        `INSERT INTO user_preferences 
          (user_id, preferred_difficulty, preferred_duration_min, preferred_duration_max, budget_max) 
         VALUES (?, ?, ?, ?, ?)`,
        [userId, pkg.difficulty, minDuration, maxDuration, budgetMax]
      );
    } else {
      await db.query(
        `UPDATE user_preferences 
         SET preferred_difficulty = ?, 
             preferred_duration_min = ?, 
             preferred_duration_max = ?, 
             budget_max = ? 
         WHERE user_id = ?`,
        [pkg.difficulty, minDuration, maxDuration, budgetMax, userId]
      );
    }
  } catch (e) { 
    console.warn("⚠️ Non-critical preference update failed:", e.message); 
  }
}

// =========================================================================
// 1. CREATE PENDING BOOKING & GENERATE ESEWA PAYLOAD
// =========================================================================
router.post('/', verifyToken, async (req, res) => {
  try {
    const { package_id, booking_date, people, special_requests } = req.body;
    
    if (!package_id || !booking_date || !people) {
      return res.status(400).json({ success: false, message: 'package_id, booking_date and people are required' });
    }
    
    if (people < 1) {
      return res.status(400).json({ success: false, message: 'People must be at least 1' });
    }

    // Validate booking date normalized to midnight to support booking for "today"
    const inputDate = new Date(booking_date).setHours(0, 0, 0, 0);
    const today = new Date().setHours(0, 0, 0, 0);
    if (inputDate < today) {
      return res.status(400).json({ success: false, message: 'Booking date cannot be in the past' });
    }

    // Get active package details (Destructuring results cleanly as packages)
    const [packages] = await db.query('SELECT * FROM packages WHERE id = ? AND is_active = 1', [package_id]);
    if (packages.length === 0) {
      return res.status(404).json({ success: false, message: 'Package not found or inactive' });
    }
    const pkg = packages[0];

    // Group size limitation safeguard
    if (people > pkg.max_people) {
      return res.status(400).json({ success: false, message: `Maximum ${pkg.max_people} people allowed` });
    }

    // eSewa matches signatures exactly. Preserve standard 2-decimal string formatting
    const totalPrice = (pkg.price * people).toFixed(2);
    
    // Generate unique transaction UUID
    const transactionUuid = `NN-B-${Date.now()}-${req.user.id}`;

    // Insert booking into database with status 'pending'
    await db.query(
      `INSERT INTO bookings 
        (user_id, package_id, booking_date, people, total_price, special_requests, status, transaction_uuid, created_at) 
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NOW())`,
      [req.user.id, package_id, booking_date, people, totalPrice, special_requests || null, transactionUuid]
    );

    // Compute cryptographic signature 
    const signature = generateEsewaSignature(totalPrice, transactionUuid, ESEWA_PRODUCT_CODE);
    const esewaUrl = process.env.ESEWA_GATEWAY_URL || 'https://rc-epay.esewa.com.np/api/epay/main/v2/form';

    // Respond back with form configurations for the frontend auto-redirect
    res.status(201).json({
      success: true,
      message: 'Booking initialized successfully. Redirecting to payment...',
      payment_details: {
        amount: totalPrice,
        tax_amount: "0.00",
        total_amount: totalPrice,
        transaction_uuid: transactionUuid,
        product_code: ESEWA_PRODUCT_CODE,
        product_service_charge: "0.00",
        product_delivery_charge: "0.00",
        success_url: 'http://localhost:5000/api/bookings/payment/success', 
        failure_url: 'http://localhost:5000/api/bookings/payment/failure', 
        signature: signature,
        esewa_url: esewaUrl
      }
    });
  } catch (err) {
    console.error("Create Booking Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// =========================================================================
// 2. GENERATE ESEWA PAYLOAD FOR EXISTING UNPAID PENDING BOOKINGS
// =========================================================================
router.post('/:id/pay', verifyToken, async (req, res) => {
  try {
    const bookingId = req.params.id;

    // Fetch the pending booking and ensure it belongs to the logged-in user
    const [bookings] = await db.query(
      `SELECT b.*, p.price, p.max_people 
       FROM bookings b 
       JOIN packages p ON b.package_id = p.id 
       WHERE b.id = ? AND b.user_id = ?`,
      [bookingId, req.user.id]
    );

    if (bookings.length === 0) {
      return res.status(404).json({ success: false, message: 'Booking not found.' });
    }

    const booking = bookings[0];

    if (booking.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Only pending bookings can be processed for payment.' });
    }

    // Formulate variables exactly as eSewa v2 requires
    const totalPrice = parseFloat(booking.total_price).toFixed(2);
    const transactionUuid = booking.transaction_uuid || `NN-B-${Date.now()}-${req.user.id}`;

    // Update database with the transaction_uuid if it was missing
    if (!booking.transaction_uuid) {
      await db.query('UPDATE bookings SET transaction_uuid = ? WHERE id = ?', [transactionUuid, bookingId]);
    }

    // Compute cryptographic signature 
    const signature = generateEsewaSignature(totalPrice, transactionUuid, ESEWA_PRODUCT_CODE);
    const esewaUrl = process.env.ESEWA_GATEWAY_URL || 'https://rc-epay.esewa.com.np/api/epay/main/v2/form';

    res.status(200).json({
      success: true,
      payment_details: {
        amount: totalPrice,
        tax_amount: "0.00",
        total_amount: totalPrice,
        transaction_uuid: transactionUuid,
        product_code: ESEWA_PRODUCT_CODE,
        product_service_charge: "0.00",
        product_delivery_charge: "0.00",
        success_url: 'http://localhost:5000/api/bookings/payment/success', 
        failure_url: 'http://localhost:5000/api/bookings/payment/failure', 
        signature: signature,
        esewa_url: esewaUrl
      }
    });
  } catch (err) {
    console.error("Existing Booking Payment Initialization Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// =========================================================================
// 3. ESEWA PAYMENT SUCCESS CALLBACK (VERIFICATION & STATE SYNC)
// =========================================================================
router.get('/payment/success', async (req, res) => {
  const { data } = req.query;

  if (!data) {
    return res.status(400).send("Verification payload 'data' is missing.");
  }

  try {
    // 1. Decode the Base64 response data
    const decodedString = Buffer.from(data, 'base64').toString('utf-8');
    const paymentData = JSON.parse(decodedString);

    const {
      status,
      total_amount,
      transaction_uuid,
      product_code,
      signature
    } = paymentData;

    // 2. Local Signature Verification
    const verificationString = `total_amount=${total_amount},transaction_uuid=${transaction_uuid},product_code=${product_code}`;
    const computedSignature = crypto
      .createHmac('sha256', ESEWA_SECRET_KEY)
      .update(verificationString)
      .digest('base64');

    if (computedSignature !== signature) {
      return res.status(400).send("Cryptographic signature mismatch. Payment verification failed.");
    }

    // 3. Server-to-Server Verification (Defence-in-Depth)
    const statusCheckResponse = await axios.get(ESEWA_STATUS_URL, {
      params: {
        product_code: product_code,
        transaction_uuid: transaction_uuid,
        total_amount: total_amount // Strictly match the canonical string representation
      },
      timeout: 5000
    });

    const esewaStatus = statusCheckResponse.data;

    if (
      status !== 'COMPLETE' || 
      esewaStatus.status !== 'COMPLETE' || 
      parseFloat(esewaStatus.total_amount) !== parseFloat(total_amount)
    ) {
      return res.status(400).send("Transaction validation failed on eSewa's system.");
    }

    // 4. Update the Booking status in database
    const [bookings] = await db.query('SELECT * FROM bookings WHERE transaction_uuid = ?', [transaction_uuid]);
    if (bookings.length === 0) {
      return res.status(404).send("Booking reference not found.");
    }

    const booking = bookings[0];

    // Only update if it is currently pending to maintain database safety (Idempotency)
    if (booking.status === 'pending') {
      await db.query("UPDATE bookings SET status = 'completed' WHERE id = ?", [booking.id]);

      // 5. Update AI Recommendation Profile for the User
      const [packages] = await db.query('SELECT * FROM packages WHERE id = ?', [booking.package_id]);
      if (packages.length > 0) {
        await updateUserPreferences(booking.user_id, packages[0]);
      }
    }

    // 6. Redirect back to client dashboard with success status
    return res.redirect(`http://localhost:3000/dashboard?payment=success&booking_id=${booking.id}`);

  } catch (error) {
    console.error('eSewa Verification Flow Error:', error.message);
    return res.redirect('http://localhost:3000/dashboard?payment=failed');
  }
});

// =========================================================================
// 4. ESEWA PAYMENT FAILURE CALLBACK
// =========================================================================
router.get('/payment/failure', (req, res) => {
  res.redirect('http://localhost:3000/dashboard?payment=failed');
});

// =========================================================================
// 5. GET LOGGED-IN USER'S BOOKINGS
// =========================================================================
router.get('/my', verifyToken, async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT b.*, p.name as package_name, p.image_url, p.duration, p.difficulty, p.region
       FROM bookings b 
       JOIN packages p ON b.package_id = p.id
       WHERE b.user_id = ?
       ORDER BY b.created_at DESC`,
      [req.user.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("Fetch My Bookings Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// =========================================================================
// 6. CANCEL BOOKING
// =========================================================================
router.put('/:id/cancel', verifyToken, async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM bookings WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }
    if (rows[0].status === 'cancelled') {
      return res.status(400).json({ success: false, message: 'Already cancelled' });
    }
    if (rows[0].status === 'completed') {
      return res.status(400).json({ success: false, message: 'Cannot cancel completed booking' });
    }

    await db.query('UPDATE bookings SET status = ? WHERE id = ?', ['cancelled', req.params.id]);
    res.json({ success: true, message: 'Booking cancelled successfully' });
  } catch (err) {
    console.error("Cancel Booking Error:", err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;