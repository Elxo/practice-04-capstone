/**
 * Payment Service
 */

const express = require('express');
const { v4: uuidv4 } = require('uuid');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3002;
const PAYMENT_FAIL_MODE = process.env.PAYMENT_FAIL_MODE || 'never';

const callLog = [];

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'payment-service' });
});

// ─────────────────────────────────────────────
// POST /payment/authorize
// ─────────────────────────────────────────────
app.post('/payment/authorize', (req, res) => {
  // 1. Extract correlationId from body or header
  const correlationId =
    req.body.correlationId ||
    req.headers['x-correlation-id'] ||
    null;

  const { orderId } = req.body;

  // 2. Log the call
  callLog.push({
    endpoint: '/payment/authorize',
    correlationId,
    orderId,
    timestamp: new Date().toISOString(),
  });

  // 3. Decide success/failure based on PAYMENT_FAIL_MODE
  const shouldFail =
    PAYMENT_FAIL_MODE === 'always' ||
    (PAYMENT_FAIL_MODE === 'random' && Math.random() < 0.2);

  // 4 & 5. Respond accordingly
  if (shouldFail) {
    console.log(`[payment-service] Payment rejected | correlationId=${correlationId}`);
    return res.status(422).json({
      status: 'rejected',
      reason: 'Payment declined',
      correlationId,
    });
  }

  const transactionId = uuidv4();
  console.log(`[payment-service] Payment authorized | correlationId=${correlationId} | transactionId=${transactionId}`);
  return res.status(200).json({
    status: 'authorized',
    transactionId,
    correlationId,
  });
});

// ─────────────────────────────────────────────
// POST /payment/refund
// ─────────────────────────────────────────────
app.post('/payment/refund', (req, res) => {
  // 1. Extract correlationId from body or header
  const correlationId =
    req.body.correlationId ||
    req.headers['x-correlation-id'] ||
    null;

  const { orderId } = req.body;

  // 2. Log the call
  callLog.push({
    endpoint: '/payment/refund',
    correlationId,
    orderId,
    timestamp: new Date().toISOString(),
  });

  // 3. Refunds always succeed
  console.log(`[payment-service] Payment refunded | correlationId=${correlationId}`);
  return res.status(200).json({
    status: 'refunded',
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
  console.log('[payment-service] Call log cleared');
  res.json({ status: 'ok', message: 'Call log cleared' });
});

app.listen(PORT, () => {
  console.log(`[payment-service] Running on port ${PORT} | PAYMENT_FAIL_MODE=${PAYMENT_FAIL_MODE}`);
});