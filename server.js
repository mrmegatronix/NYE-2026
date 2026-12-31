const http = require('http');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 8096);
const HOST = '0.0.0.0';
const ADMIN_PIN = String(process.env.NYE_ADMIN_PIN || '123456');
const DATA_DIR = path.join(__dirname, 'data');
const STATE_PATH = path.join(DATA_DIR, 'state.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const TV_LAYOUT = {
  1: { id: 1, name: 'TV 1 — North Left', zone: 'north', xNorm: 0.16, yNorm: 0.04, orientation: 'horizontal' },
  2: { id: 2, name: 'TV 2 — North Right', zone: 'north', xNorm: 0.36, yNorm: 0.04, orientation: 'horizontal' },
  3: { id: 3, name: 'TV 3 — West Wall', zone: 'west', xNorm: 0.03, yNorm: 0.62, orientation: 'vertical' },
  4: { id: 4, name: 'TV 4 — SW Bar', zone: 'bar', xNorm: 0.09, yNorm: 0.85, orientation: 'horizontal' },
  5: { id: 5, name: 'TV 5 — South Pair 1A', zone: 'south-left', xNorm: 0.27, yNorm: 0.94, orientation: 'horizontal' },
  6: { id: 6, name: 'TV 6 — South Pair 1B', zone: 'south-left', xNorm: 0.43, yNorm: 0.94, orientation: 'horizontal' },
  7: { id: 7, name: 'TV 7 — South Pair 2A', zone: 'south-right', xNorm: 0.66, yNorm: 0.94, orientation: 'horizontal' },
  8: { id: 8, name: 'TV 8 — South Pair 2B', zone: 'south-right', xNorm: 0.82, yNorm: 0.94, orientation: 'horizontal' }
};

function defaultState() {
  return {
    slideDurationSec: 20,
    paused: false,
    locked: false,
    skyMode: 'realtime', // 'realtime' | 'sunset' | 'twilight' | 'night'
    globalOverride: null, // null | 'countdown' | 'karaoke' | 'wanted' | 'ambient' | 'midnight'
    testTargetEpochMs: null, // when set, overrides real NYE target for synchronized 10s test countdown
    tvModes: {
      1: 'auto',
      2: 'auto',
      3: 'auto',
      4: 'auto',
      5: 'auto',
      6: 'auto',
      7: 'auto',
      8: 'auto'
    },
    karaoke: {
      nowSinging: 'OPEN MIC — SIGN UP NOW!',
      songTitle: 'WESTERN KARAOKE PARTY FROM 8PM',
      upNext: 'COASTERS OUTLAWS',
      upNextSong: 'COUNTRY ROADS • FRIENDS IN LOW PLACES'
    },
    wanted: {
      headline: 'WESTERN N.Y.E. KARAOKE PARTY',
      message: 'BEST DRESSED COWBOY & COWGIRL PRIZES!',
      subtext: 'KARAOKE FROM 8PM • COUNTDOWN TO 2027 • COASTERS TAVERN REDWOOD'
    },
    lastFireworksAt: 0,
    updatedAt: Date.now()
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
      return { ...defaultState(), ...parsed };
    }
  } catch (e) {}
  return defaultState();
}

let state = loadState();

function saveState() {
  state.updatedAt = Date.now();
  try {
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
  } catch (e) {}
}

const app = express();
app.use(express.json({ limit: '512kb' }));

// Block private server files from static serving
app.use((req, res, next) => {
  const blocked = ['/server.js', '/package.json', '/package-lock.json', '/data', '/node_modules'];
  if (blocked.some((b) => req.path === b || req.path.startsWith(b + '/'))) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
});

app.use(express.static(__dirname));

const connectedClients = new Map(); // ws -> { tvId, role, connectedAt }

function getOnlineTVs() {
  const online = {};
  for (let i = 1; i <= 8; i++) online[i] = 0;
  for (const meta of connectedClients.values()) {
    if (meta.role === 'tv' && meta.tvId >= 1 && meta.tvId <= 8) {
      online[meta.tvId] += 1;
    }
  }
  return online;
}

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  for (const ws of connectedClients.keys()) {
    if (ws.readyState === 1) {
      ws.send(msg);
    }
  }
}

function broadcastSync() {
  broadcast({
    type: 'sync',
    serverTime: Date.now(),
    state,
    layout: TV_LAYOUT,
    onlineTVs: getOnlineTVs()
  });
}

function verifyPin(req, res, next) {
  const pin = String(req.headers['x-nye-pin'] || req.body?.pin || '');
  if (pin !== ADMIN_PIN) {
    return res.status(401).json({ ok: false, error: 'Invalid PIN' });
  }
  next();
}

app.get('/api/state', (_req, res) => {
  res.json({
    serverTime: Date.now(),
    state,
    layout: TV_LAYOUT,
    onlineTVs: getOnlineTVs()
  });
});

app.post('/api/auth', (req, res) => {
  const pin = String(req.body?.pin || '');
  if (pin === ADMIN_PIN) {
    return res.json({ ok: true });
  }
  return res.status(401).json({ ok: false, error: 'Invalid code, try again' });
});

app.post('/api/state', verifyPin, (req, res) => {
  const body = req.body || {};
  if (typeof body.slideDurationSec === 'number') {
    state.slideDurationSec = Math.max(10, Math.min(90, Math.round(body.slideDurationSec)));
  }
  if (typeof body.paused === 'boolean') state.paused = body.paused;
  if (typeof body.locked === 'boolean') state.locked = body.locked;
  if (typeof body.skyMode === 'string') state.skyMode = body.skyMode;
  if ('globalOverride' in body) state.globalOverride = body.globalOverride || null;
  if (body.tvModes && typeof body.tvModes === 'object') {
    for (const [k, v] of Object.entries(body.tvModes)) {
      const id = Number(k);
      if (id >= 1 && id <= 8) state.tvModes[id] = String(v);
    }
  }
  if (body.karaoke && typeof body.karaoke === 'object') {
    state.karaoke = { ...state.karaoke, ...body.karaoke };
  }
  if (body.wanted && typeof body.wanted === 'object') {
    state.wanted = { ...state.wanted, ...body.wanted };
  }
  saveState();
  broadcastSync();
  res.json({ ok: true, state });
});

app.post('/api/trigger', verifyPin, (req, res) => {
  const { action } = req.body || {};
  if (action === 'fireworks') {
    state.lastFireworksAt = Date.now();
    saveState();
    broadcast({ type: 'fireworks', serverTime: Date.now() });
    return res.json({ ok: true });
  }
  if (action === 'test10s') {
    state.globalOverride = null;
    state.testTargetEpochMs = Date.now() + 12000;
    saveState();
    broadcastSync();
    return res.json({ ok: true, testTargetEpochMs: state.testTargetEpochMs });
  }
  if (action === 'test1155') {
    state.globalOverride = null;
    state.testTargetEpochMs = Date.now() + 295000;
    saveState();
    broadcastSync();
    return res.json({ ok: true, testTargetEpochMs: state.testTargetEpochMs });
  }
  if (action === 'midnightNow') {
    state.testTargetEpochMs = null;
    state.globalOverride = 'midnight';
    state.lastFireworksAt = Date.now();
    saveState();
    broadcastSync();
    broadcast({ type: 'fireworks', serverTime: Date.now() });
    return res.json({ ok: true });
  }
  if (action === 'resetAuto') {
    state.testTargetEpochMs = null;
    state.globalOverride = null;
    state.paused = false;
    state.locked = false;
    for (let i = 1; i <= 8; i++) state.tvModes[i] = 'auto';
    saveState();
    broadcastSync();
    return res.json({ ok: true });
  }
  res.status(400).json({ ok: false, error: 'Unknown action' });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const role = url.searchParams.get('role') || 'tv';
  const tvId = Number(url.searchParams.get('tv') || 1);

  connectedClients.set(ws, { tvId, role, connectedAt: Date.now() });

  ws.send(
    JSON.stringify({
      type: 'sync',
      serverTime: Date.now(),
      state,
      layout: TV_LAYOUT,
      onlineTVs: getOnlineTVs()
    })
  );

  // Notify admins of updated online TV count
  broadcast({ type: 'presence', onlineTVs: getOnlineTVs(), serverTime: Date.now() });

  ws.on('message', (raw) => {
    try {
      const data = JSON.parse(raw.toString());
      if (data.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', clientTime: data.clientTime, serverTime: Date.now() }));
      }
    } catch (e) {}
  });

  ws.on('close', () => {
    connectedClients.delete(ws);
    broadcast({ type: 'presence', onlineTVs: getOnlineTVs(), serverTime: Date.now() });
  });
});

// Periodic clock-sync heartbeat every 15s
setInterval(() => {
  broadcast({ type: 'heartbeat', serverTime: Date.now(), onlineTVs: getOnlineTVs() });
}, 15000);

server.listen(PORT, HOST, () => {
  console.log(`NYE-2026 Multi-TV Server listening on http://${HOST}:${PORT}`);
});
