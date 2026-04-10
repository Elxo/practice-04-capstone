/**
 * Order Service
 *
 * Implemented using Option A — Node-RED is the entry point.
 * This service is called BY Node-RED to persist the order record.
 * It does not trigger any downstream orchestration itself.
 */

const express = require('express');
const { v4: uuidv4 } = require('uuid');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3001;

// Option B only — not used in Option A
const NODERED_URL = process.env.NODERED_URL;
const PAYMENT_URL = process.env.PAYMENT_URL;
const INVENTORY_URL = process.env.INVENTORY_URL;
const NOTIFICATION_URL = process.env.NOTIFICATION_URL;

// ─────────────────────────────────────────────
// In-memory order store
// ─────────────────────────────────────────────
const orders = new Map();

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'order-service' });
});

// ─────────────────────────────────────────────
// POST /orders
//
// Called by Node-RED after the canonical message is built.
// Persists the order record and returns orderId + correlationId.
// ─────────────────────────────────────────────
app.post('/orders', (req, res) => {
  // 1. Generate orderId
  const orderId = 'ord-' + uuidv4().slice(0, 8);

  // 2. Use correlationId from Node-RED (already generated at entry point)
  //    or generate one as a fallback if this service is called directly.
  const correlationId =
    req.body.correlationId ||
    req.headers['x-correlation-id'] ||
    uuidv4();

  // 3. Build order object
  const order = {
    orderId,
    correlationId,
    ...req.body,
    receivedAt: new Date().toISOString(),
    status: 'received',
  };

  // 4. Store in memory
  orders.set(orderId, order);

  console.log(`[order-service] Order created | orderId=${orderId} | correlationId=${correlationId}`);

  // 5 & 6. Option A — just return the persisted record.
  //        Node-RED continues the orchestration from here.
  return res.status(201).json({
    orderId,
    correlationId,
    status: 'received',
  });
});

// ─────────────────────────────────────────────
// GET /orders/:id
// ─────────────────────────────────────────────
app.get('/orders/:id', (req, res) => {
  // 1 & 2. Look up orderId; return 404 if missing
  const order = orders.get(req.params.id);
  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }
  return res.status(200).json(order);
});

app.listen(PORT, () => {
  console.log(`[order-service] Running on port ${PORT}`);
});