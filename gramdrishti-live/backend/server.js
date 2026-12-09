'use strict';

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.GRAMDRISHTI_API_KEY || '';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'gramdrishti.json');
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '*').split(',').map(x => x.trim()).filter(Boolean);

if (!API_KEY || API_KEY.length < 16) {
  console.error('Set GRAMDRISHTI_API_KEY to a random value of at least 16 characters.');
  process.exit(1);
}

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin not allowed by CORS'));
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Api-Key']
}));
app.use(express.json({ limit: '25mb' }));

function emptyStore() {
  return { orders: {}, inspectionRedo: [], inspections: {}, results: {}, revision: 0, updatedAt: null };
}
function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return { ...emptyStore(), ...parsed };
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Could not read data file; starting empty:', err.message);
    return emptyStore();
  }
}
let store = loadStore();
function persist() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
function changed() {
  store.revision += 1;
  store.updatedAt = new Date().toISOString();
  persist();
}
function authorized(req, res, next) {
  const supplied = String(req.get('X-Api-Key') || '');
  const a = Buffer.from(supplied);
  const b = Buffer.from(API_KEY);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Unauthorized: missing or incorrect X-Api-Key' });
  }
  next();
}
function cleanTargetOrder(order) {
  if (!order || typeof order !== 'object' || !order.id) return null;
  return order;
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'GramDrishti API', revision: store.revision }));

// BDO -> Field Inspector: publish orders and redo requests.
app.post('/gramdrishti/orders', authorized, (req, res) => {
  const body = req.body || {};
  const incoming = Array.isArray(body.orders) ? body.orders : [];
  let accepted = 0;
  for (const raw of incoming) {
    const order = cleanTargetOrder(raw);
    if (!order) continue;
    store.orders[String(order.id)] = order;
    accepted += 1;
  }
  if (Array.isArray(body.inspectionRedo)) store.inspectionRedo = body.inspectionRedo.filter(x => x && x.id);
  changed();
  res.json({ ok: true, accepted, totalOrders: Object.keys(store.orders).length, revision: store.revision });
});

// Field Inspector <- BDO: fetch active Panchayat orders.
app.get('/gramdrishti/orders', authorized, (req, res) => {
  const target = String(req.query.target || 'panchayat').toLowerCase();
  const orders = Object.values(store.orders).filter(order => {
    const targets = Array.isArray(order.targets) ? order.targets.map(x => String(x).toLowerCase()) : [];
    return !targets.length || targets.includes(target);
  });
  res.json({ source: 'GramDrishti API', target, orders, inspectionRedo: store.inspectionRedo, revision: store.revision, updatedAt: store.updatedAt });
});

// Field Inspector -> BDO: save inspection reports and order status results.
app.post('/gramdrishti/inspections', authorized, (req, res) => {
  const body = req.body || {};
  const reports = Array.isArray(body.inspections) ? body.inspections : (Array.isArray(body) ? body : []);
  let accepted = 0;
  for (const report of reports) {
    if (!report || !report.id || !report.pan) continue;
    store.inspections[String(report.id)] = report;
    accepted += 1;
  }
  if (Array.isArray(body.results)) {
    for (const result of body.results) {
      if (!result || !result.id) continue;
      store.results[String(result.id)] = result;
      // Once an order has been submitted by the field team, remove it from the active queue.
      if (result.status === 'Submitted' && store.orders[String(result.id)]) {
        store.orders[String(result.id)] = { ...store.orders[String(result.id)], status: 'Submitted' };
      }
    }
  }
  changed();
  res.json({ ok: true, accepted, revision: store.revision });
});

// BDO <- Field Inspector: poll reports and order result statuses.
app.get('/gramdrishti/inspections', authorized, (_req, res) => {
  res.json({
    inspections: Object.values(store.inspections),
    results: Object.values(store.results),
    revision: store.revision,
    updatedAt: store.updatedAt
  });
});

app.use((err, _req, res, _next) => {
  console.error(err.message);
  if (res.headersSent) return;
  res.status(err.message.includes('CORS') ? 403 : 400).json({ error: err.message || 'Request failed' });
});

app.listen(PORT, () => console.log(`GramDrishti API listening on port ${PORT}`));
