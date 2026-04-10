/**
 * Inventory Service
 */

const express = require('express');
const { v4: uuidv4 } = require('uuid');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3003;
const INVENTORY_FAIL_MODE = process.env.INVENTORY_FAIL_MODE || 'never';

const callLog = [];

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'inventory-service' });
});

// ─────────────────────────────────────────────
// POST /inventory/reserve
// ─────────────────────────────────────────────
app.post('/inventory/reserve', (req, res) => {
  // 1. Extract correlationId from body or header
  const correlationId =
    req.body.correlationId ||
    req.headers['x-correlation-id'] ||
    null;

  const { orderId } = req.body;

  // 2. Log the call
  callLog.push({
    endpoint: '/inventory/reserve',
    correlationId,
    orderId,
    timestamp: new Date().toISOString(),
  });

  // 3. Decide success/failure based on INVENTORY_FAIL_MODE
  const shouldFail =
    INVENTORY_FAIL_MODE === 'always' ||
    (INVENTORY_FAIL_MODE === 'random' && Math.random() < 0.1);

  // 4 & 5. Respond accordingly
  if (shouldFail) {
    console.log(`[inventory-service] Reservation unavailable | correlationId=${correlationId}`);
    return res.status(422).json({
      status: 'unavailable',
      reason: 'Insufficient stock',
      correlationId,
    });
  }

  const reservationId = uuidv4();
  console.log(`[inventory-service] Stock reserved | correlationId=${correlationId} | reservationId=${reservationId}`);
  return res.status(200).json({
    status: 'reserved',
    reservationId,
    correlationId,
  });
});

// ─────────────────────────────────────────────
// POST /inventory/release
// ─────────────────────────────────────────────
app.post('/inventory/release', (req, res) => {
  // 1. Extract correlationId from body or header
  const correlationId =
    req.body.correlationId ||
    req.headers['x-correlation-id'] ||
    null;

  const { orderId } = req.body;

  // 2. Log the call
  callLog.push({
    endpoint: '/inventory/release',
    correlationId,
    orderId,
    timestamp: new Date().toISOString(),
  });

  // 3. Releases always succeed
  console.log(`[inventory-service] Stock released | correlationId=${correlationId}`);
  return res.status(200).json({
    status: 'released',
    correlationId,
  });
});

// ─────────────────────────────────────────────
// Admin endpoints
// ─────────────────────────────────────────────
app.get('/admin/logs', (req, res) => {
  res.json(callLog);
});

app.post('/admin/reset', (req, res) => {
  callLog.length = 0;
  console.log('[inventory-service] Call log cleared');
  res.json({ status: 'ok', message: 'Call log cleared' });
});

app.listen(PORT, () => {
  console.log(`[inventory-service] Running on port ${PORT} | INVENTORY_FAIL_MODE=${INVENTORY_FAIL_MODE}`);
});