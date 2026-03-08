const express = require('express');
const { pool } = require('../config/db');
const { authenticate, isAdmin } = require('../middleware/auth');
const router = express.Router();

const LOYALTY_RATE = 10; // 1 point per $10 spent
const DELIVERY_FEE = 3.99;

// Place an order
router.post('/', authenticate, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { items, order_type, delivery_address, special_instructions, redeem_points } = req.body;

    if (!items || !items.length) return res.status(400).json({ error: 'No items in order' });

    // Validate items & calculate total
    let subtotal = 0;
    const orderItems = [];
    for (const item of items) {
      const { rows } = await client.query('SELECT * FROM menu_items WHERE id = $1 AND is_available = TRUE', [item.menu_item_id]);
      if (!rows.length) return res.status(400).json({ error: `Item ${item.menu_item_id} not available` });
      subtotal += rows[0].price * item.quantity;
      orderItems.push({ ...item, unit_price: rows[0].price });
    }

    const delivery_fee = order_type === 'delivery' ? DELIVERY_FEE : 0;
    let discount_amount = 0;

    // Redeem loyalty points (100 points = $5 discount)
    if (redeem_points && req.user.loyalty_points >= 100) {
      const pointsToUse = Math.min(req.user.loyalty_points, Math.floor(subtotal / 5) * 100);
      discount_amount = (pointsToUse / 100) * 5;
      await client.query('UPDATE users SET loyalty_points = loyalty_points - $1 WHERE id = $2', [pointsToUse, req.user.id]);
      await client.query(
        'INSERT INTO loyalty_transactions (user_id, points, type, description) VALUES ($1,$2,$3,$4)',
        [req.user.id, -pointsToUse, 'redeemed', `Redeemed for order discount`]
      );
    }

    const total_amount = subtotal + delivery_fee - discount_amount;
    const estimated = new Date(Date.now() + 45 * 60000); // 45 min estimate

    // Create order
    const { rows: orderRows } = await client.query(
      `INSERT INTO orders (user_id, order_type, delivery_address, total_amount, delivery_fee, discount_amount, special_instructions, estimated_delivery_time)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.user.id, order_type || 'delivery', delivery_address, total_amount, delivery_fee, discount_amount, special_instructions, estimated]
    );
    const order = orderRows[0];

    // Insert order items
    for (const item of orderItems) {
      await client.query(
        'INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, customization) VALUES ($1,$2,$3,$4,$5)',
        [order.id, item.menu_item_id, item.quantity, item.unit_price, item.customization || null]
      );
    }

    // Earn loyalty points
    const pointsEarned = Math.floor(total_amount / LOYALTY_RATE);
    if (pointsEarned > 0) {
      await client.query('UPDATE users SET loyalty_points = loyalty_points + $1 WHERE id = $2', [pointsEarned, req.user.id]);
      await client.query(
        'INSERT INTO loyalty_transactions (user_id, order_id, points, type, description) VALUES ($1,$2,$3,$4,$5)',
        [req.user.id, order.id, pointsEarned, 'earned', `Points earned from order`]
      );
    }

    await client.query('COMMIT');
    res.status(201).json({ order, points_earned: pointsEarned });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to place order' });
  } finally {
    client.release();
  }
});

// Get user's orders
router.get('/my', authenticate, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT o.*, 
        json_agg(json_build_object(
          'id', oi.id, 'quantity', oi.quantity, 'unit_price', oi.unit_price,
          'subtotal', oi.subtotal, 'name', m.name, 'image_url', m.image_url
        )) AS items
      FROM orders o
      LEFT JOIN order_items oi ON oi.order_id = o.id
      LEFT JOIN menu_items m ON m.id = oi.menu_item_id
      WHERE o.user_id = $1
      GROUP BY o.id ORDER BY o.created_at DESC`, [req.user.id]);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Get single order
router.get('/:id', authenticate, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT o.*, 
        json_agg(json_build_object(
          'id', oi.id, 'quantity', oi.quantity, 'unit_price', oi.unit_price,
          'subtotal', oi.subtotal, 'name', m.name, 'image_url', m.image_url
        )) AS items
      FROM orders o
      LEFT JOIN order_items oi ON oi.order_id = o.id
      LEFT JOIN menu_items m ON m.id = oi.menu_item_id
      WHERE o.id = $1 AND (o.user_id = $2 OR $3 = 'admin')
      GROUP BY o.id`, [req.params.id, req.user.id, req.user.role]);
    if (!rows.length) return res.status(404).json({ error: 'Order not found' });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// Admin: Get all orders
router.get('/', authenticate, isAdmin, async (req, res) => {
  try {
    const { status } = req.query;
    let query = `
      SELECT o.*, u.name AS customer_name, u.email AS customer_email,
        COUNT(oi.id) AS item_count
      FROM orders o
      LEFT JOIN users u ON u.id = o.user_id
      LEFT JOIN order_items oi ON oi.order_id = o.id
    `;
    const params = [];
    if (status) { params.push(status); query += ` WHERE o.status = $1`; }
    query += ' GROUP BY o.id, u.name, u.email ORDER BY o.created_at DESC';
    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Admin: Update order status
router.patch('/:id/status', authenticate, isAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    const validStatuses = ['pending','confirmed','preparing','ready','out_for_delivery','delivered','cancelled'];
    if (!validStatuses.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const { rows } = await pool.query(
      'UPDATE orders SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING *',
      [status, req.params.id]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update order' });
  }
});

module.exports = router;
