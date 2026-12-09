
'use strict';

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();

const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.GRAMDRISHTI_API_KEY || '';

// Use DATA_FILE if configured; otherwise use local backend storage.
// For Render Free, storage is temporary.
const DATA_FILE = process.env.DATA_FILE ||
  path.join(__dirname, 'data', 'gramdrishti.json');

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '*')
  .split(',')
  .map(x => x.trim())
  .filter(Boolean);

// Validate API key
if (!API_KEY || API_KEY.length < 16) {
  console.error('ERROR: Configure GRAMDRISHTI_API_KEY.');
  process.exit(1);
}

// Middleware
app.use(cors({
  origin(origin, callback) {
    if (
      !origin ||
      allowedOrigins.includes('*') ||
      allowedOrigins.includes(origin)
    ) {
      return callback(null, true);
    }

    return callback(new Error('Origin not allowed by CORS'));
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Api-Key']
}));

app.use(express.json({ limit: '25mb' }));

// Empty database
function emptyStore() {
  return {
    orders: {},
    inspectionRedo: [],
    inspections: {},
    results: {},
    revision: 0,
    updatedAt: null
  };
}

// Load database
function loadStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      return emptyStore();
    }

    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));

    return {
      ...emptyStore(),
      ...parsed
    };

  } catch (err) {
    console.error('Database loading error:', err.message);
    return emptyStore();
  }
}

let store = loadStore();

// Save database
function persist() {
  const directory = path.dirname(DATA_FILE);

  fs.mkdirSync(directory, { recursive: true });

  const tempFile = DATA_FILE + '.tmp';

  fs.writeFileSync(
    tempFile,
    JSON.stringify(store, null, 2)
  );

  fs.renameSync(tempFile, DATA_FILE);
}

// Update database revision
function changed() {
  store.revision++;
  store.updatedAt = new Date().toISOString();

  persist();
}

// API authentication
function authorized(req, res, next) {
  const supplied = String(req.get('X-Api-Key') || '');

  const a = Buffer.from(supplied);
  const b = Buffer.from(API_KEY);

  if (
    a.length !== b.length ||
    !crypto.timingSafeEqual(a, b)
  ) {
    return res.status(401).json({
      error: 'Unauthorized: Invalid API key'
    });
  }

  next();
}

// Validate order
function cleanTargetOrder(order) {
  if (!order || typeof order !== 'object' || !order.id) {
    return null;
  }

  return order;
}

// ==========================================
// ROOT ENDPOINT
// ==========================================

app.get('/', (_req, res) => {
  res.json({
    service: 'GramDrishti Live API',
    status: 'running',
    version: '1.0.0',
    endpoints: {
      health: '/healthz',
      orders: '/gramdrishti/orders',
      inspections: '/gramdrishti/inspections'
    }
  });
});

// ==========================================
// HEALTH CHECK
// ==========================================

function healthCheck(_req, res) {
  res.json({
    ok: true,
    service: 'GramDrishti API',
    status: 'online',
    revision: store.revision,
    updatedAt: store.updatedAt
  });
}

app.get('/health', healthCheck);
app.get('/healthz', healthCheck);

// ==========================================
// BDO -> FIELD INSPECTOR
// PUBLISH ORDERS
// ==========================================

app.post('/gramdrishti/orders', authorized, (req, res) => {
  const body = req.body || {};

  const incoming = Array.isArray(body.orders)
    ? body.orders
    : [];

  let accepted = 0;

  for (const raw of incoming) {
    const order = cleanTargetOrder(raw);

    if (!order) continue;

    store.orders[String(order.id)] = order;
    accepted++;
  }

  if (Array.isArray(body.inspectionRedo)) {
    store.inspectionRedo = body.inspectionRedo.filter(
      x => x && x.id
    );
  }

  try {
    changed();

    res.json({
      ok: true,
      accepted,
      totalOrders: Object.keys(store.orders).length,
      revision: store.revision
    });

  } catch (err) {
    console.error('Order save error:', err.message);

    res.status(500).json({
      error: 'Could not save orders'
    });
  }
});

// ==========================================
// FIELD INSPECTOR <- BDO
// FETCH ORDERS
// ==========================================

app.get('/gramdrishti/orders', authorized, (req, res) => {
  const target = String(
    req.query.target || 'panchayat'
  ).toLowerCase();

  const orders = Object.values(store.orders).filter(order => {
    const targets = Array.isArray(order.targets)
      ? order.targets.map(x => String(x).toLowerCase())
      : [];

    return !targets.length || targets.includes(target);
  });

  res.json({
    source: 'GramDrishti API',
    target,
    orders,
    inspectionRedo: store.inspectionRedo,
    revision: store.revision,
    updatedAt: store.updatedAt
  });
});

// ==========================================
// FIELD INSPECTOR -> BDO
// SAVE INSPECTIONS
// ==========================================

app.post('/gramdrishti/inspections', authorized, (req, res) => {
  const body = req.body || {};

  const reports = Array.isArray(body.inspections)
    ? body.inspections
    : (Array.isArray(body) ? body : []);

  let accepted = 0;

  for (const report of reports) {
    if (!report || !report.id || !report.pan) {
      continue;
    }

    store.inspections[String(report.id)] = report;
    accepted++;
  }

  if (Array.isArray(body.results)) {
    for (const result of body.results) {
      if (!result || !result.id) continue;

      store.results[String(result.id)] = result;

      if (
        result.status === 'Submitted' &&
        store.orders[String(result.id)]
      ) {
        store.orders[String(result.id)] = {
          ...store.orders[String(result.id)],
          status: 'Submitted'
        };
      }
    }
  }

  try {
    changed();

    res.json({
      ok: true,
      accepted,
      revision: store.revision
    });

  } catch (err) {
    console.error('Inspection save error:', err.message);

    res.status(500).json({
      error: 'Could not save inspections'
    });
  }
});

// ==========================================
// BDO <- FIELD INSPECTOR
// FETCH INSPECTIONS
// ==========================================

app.get('/gramdrishti/inspections', authorized, (_req, res) => {
  res.json({
    inspections: Object.values(store.inspections),
    results: Object.values(store.results),
    revision: store.revision,
    updatedAt: store.updatedAt
  });
});

// ==========================================
// ERROR HANDLER
// ==========================================

app.use((err, _req, res, _next) => {
  console.error(err.message);

  if (res.headersSent) return;

  res.status(
    err.message.includes('CORS') ? 403 : 400
  ).json({
    error: err.message || 'Request failed'
  });
});

// ==========================================
// START SERVER
// ==========================================

app.listen(PORT, '0.0.0.0', () => {
  console.log('================================');
  console.log(' GramDrishti API Started');
  console.log(' Port:', PORT);
  console.log(' Database:', DATA_FILE);
  console.log('================================');
});
