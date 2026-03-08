const express = require('express');
const { pool } = require('../config/db');
const { authenticate, isAdmin } = require('../middleware/auth');
const router = express.Router();

// Get all categories
router.get('/categories', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM categories ORDER BY sort_order');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

// Get all menu items (with optional category filter)
router.get('/items', async (req, res) => {
  try {
    const { category, featured, search } = req.query;
    let query = `
      SELECT m.*, c.name AS category_name,
        COALESCE(AVG(r.rating), 0) AS avg_rating,
        COUNT(r.id) AS review_count
      FROM menu_items m
      LEFT JOIN categories c ON c.id = m.category_id
      LEFT JOIN reviews r ON r.menu_item_id = m.id
      WHERE m.is_available = TRUE
    `;
    const params = [];
    if (category) { params.push(category); query += ` AND c.name ILIKE $${params.length}`; }
    if (featured === 'true') { query += ` AND m.is_featured = TRUE`; }
    if (search) { params.push(`%${search}%`); query += ` AND m.name ILIKE $${params.length}`; }
    query += ' GROUP BY m.id, c.name ORDER BY m.is_featured DESC, m.name';

    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch menu items' });
  }
});

// Get single menu item
router.get('/items/:id', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT m.*, c.name AS category_name,
        COALESCE(AVG(r.rating), 0) AS avg_rating,
        COUNT(r.id) AS review_count
      FROM menu_items m
      LEFT JOIN categories c ON c.id = m.category_id
      LEFT JOIN reviews r ON r.menu_item_id = m.id
      WHERE m.id = $1
      GROUP BY m.id, c.name`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Item not found' });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch item' });
  }
});

// Admin: Add menu item
router.post('/items', authenticate, isAdmin, async (req, res) => {
  try {
    const { category_id, name, description, price, image_url, is_featured, allergens, calories, prep_time_minutes } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO menu_items (category_id, name, description, price, image_url, is_featured, allergens, calories, prep_time_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [category_id, name, description, price, image_url, is_featured || false, allergens || [], calories, prep_time_minutes || 15]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to add item' });
  }
});

// Admin: Update menu item
router.put('/items/:id', authenticate, isAdmin, async (req, res) => {
  try {
    const { name, description, price, image_url, is_available, is_featured, allergens, calories } = req.body;
    const { rows } = await pool.query(
      `UPDATE menu_items SET name=$1, description=$2, price=$3, image_url=$4, is_available=$5, is_featured=$6, allergens=$7, calories=$8
       WHERE id=$9 RETURNING *`,
      [name, description, price, image_url, is_available, is_featured, allergens, calories, req.params.id]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update item' });
  }
});

// Admin: Delete menu item
router.delete('/items/:id', authenticate, isAdmin, async (req, res) => {
  try {
    await pool.query('DELETE FROM menu_items WHERE id = $1', [req.params.id]);
    res.json({ message: 'Item deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete item' });
  }
});

// Add review
router.post('/items/:id/reviews', authenticate, async (req, res) => {
  try {
    const { rating, comment } = req.body;
    const { rows } = await pool.query(
      'INSERT INTO reviews (user_id, menu_item_id, rating, comment) VALUES ($1,$2,$3,$4) RETURNING *',
      [req.user.id, req.params.id, rating, comment]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to add review' });
  }
});

module.exports = router;
