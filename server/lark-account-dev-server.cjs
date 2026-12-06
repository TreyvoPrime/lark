/**
 * Lark Account & Sync — Zero-dependency local/dev reference server.
 * Implements the exact /v1/* API contract of lark-account-server (Rust + Axum + PostgreSQL)
 * for local development, multi-device testing, and automated integration tests.
 */
'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.LARK_ACCOUNT_PORT || 43210);
const DATA_FILE = process.env.LARK_ACCOUNT_DEV_DB || '';
const MAX_BODY = 768 * 1024;

function loadStore() {
  if (DATA_FILE && fs.existsSync(DATA_FILE)) {
    try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (_) {}
  }
  return {
    accounts: {},      // accountId -> { accountId, emailHash, emailMasked, passwordHash, username, usernameLower, displayName, birdAvatar, privacy }
    sessions: {},      // tokenHash -> { refreshHash, accountId, deviceId, expiresAt }
    devices: {},       // `${accountId}:${deviceId}` -> { accountId, deviceId, deviceName, deviceOs, lastSyncAt, revoked }
    syncs: {},         // accountId -> { revision, payload }
    friendships: [],   // [a, b] sorted
    friendRequests: {},// requestId -> { requestId, fromAccountId, toAccountId, createdAt }
    blocks: [],        // [blockerId, blockedId]
    presence: {},      // accountId -> { status, updatedAt }
    invites: {},       // inviteId -> { inviteId, kind, fromAccountId, toAccountId, sessionId, sessionName, invitation, status, expiresAt }
    reports: [],
    pkceCodes: {},
  };
}

let db = loadStore();
function saveStore() {
  if (!DATA_FILE) return;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
  } catch (_) {}
}

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(pw, salt, 32).toString('hex');
  return `${salt}:${key}`;
}
function verifyPassword(pw, stored) {
  const [salt, key] = String(stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(pw, salt, 32);
  const expected = Buffer.from(key, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}
function maskEmail(email) {
  const [l, d] = String(email).split('@');
  if (!d) return '***';
  return `${l[0] || '*'}***@${d}`;
}
function validUsername(u) {
  return typeof u === 'string' && /^[A-Za-z0-9_-]{3,24}$/.test(u);
}
function send(res, status, data) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let len = 0;
    const chunks = [];
    req.on('data', c => {
      len += c.length;
      if (len > MAX_BODY) { reject(Object.assign(new Error('Payload too large'), { status: 413 })); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function auth(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  const tok = h.slice(7).trim();
  const s = db.sessions[sha256(tok)];
  if (!s || s.expiresAt < Date.now()) return null;
  const dev = db.devices[`${s.accountId}:${s.deviceId}`];
  if (!dev || dev.revoked) return null;
  const acc = db.accounts[s.accountId];
  if (!acc) return null;
  return { acc, session: s, tokenHash: sha256(tok) };
}

function issueSession(accountId, deviceId, deviceName, deviceOs) {
  const did = deviceId || 'dev_' + crypto.randomBytes(8).toString('hex');
  db.devices[`${accountId}:${did}`] = {
    accountId,
    deviceId: did,
    deviceName: deviceName || 'Lark Device',
    deviceOs: deviceOs || 'Desktop',
    lastSyncAt: (db.devices[`${accountId}:${did}`] || {}).lastSyncAt || 0,
    revoked: false,
  };
  const accessToken = 'lark_tok_' + crypto.randomBytes(24).toString('hex');
  const refreshToken = 'lark_ref_' + crypto.randomBytes(24).toString('hex');
  db.sessions[sha256(accessToken)] = {
    refreshHash: sha256(refreshToken),
    accountId,
    deviceId: did,
    expiresAt: Date.now() + 14 * 24 * 60 * 60 * 1000,
  };
  saveStore();
  return { accessToken, refreshToken };
}

function publicAccount(acc) {
  return {
    accountId: acc.accountId,
    username: acc.username,
    displayName: acc.displayName,
    birdAvatar: acc.birdAvatar,
    emailMasked: acc.emailMasked,
    privacy: acc.privacy,
  };
}

function isBlocked(a, b) {
  return db.blocks.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

function areFriends(a, b) {
  const [x, y] = a < b ? [a, b] : [b, a];
  return db.friendships.some(([fa, fb]) => fa === x && fb === y);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  const m = req.method;

  if (m === 'GET' && p === '/health') return send(res, 200, { ok: true, mode: 'dev' });

  // Browser PKCE OAuth authorize page (supports Sign In & Create Account)
  if (m === 'GET' && p === '/v1/auth/oauth/authorize') {
    const state = url.searchParams.get('state') || '';
    const challenge = url.searchParams.get('code_challenge') || '';
    const redirectUri = url.searchParams.get('redirect_uri') || '';
    const errText = url.searchParams.get('error') || '';
    const esc = (v) => String(v || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const html = `<!doctype html><html><body style="font-family:system-ui;background:#111419;color:#e6edf3;padding:40px;max-width:440px;margin:0 auto">
      <h2>Lark Account</h2>
      ${errText ? `<p style="color:#f85149;background:rgba(248,81,73,.12);padding:10px;border-radius:6px">${esc(errText)}</p>` : ''}
      <form method="POST" action="/v1/auth/oauth/authorize" style="margin-bottom:24px;padding-bottom:20px;border-bottom:1px solid #2b323d">
        <input type="hidden" name="mode" value="login">
        <input type="hidden" name="state" value="${esc(state)}">
        <input type="hidden" name="challenge" value="${esc(challenge)}">
        <input type="hidden" name="redirect_uri" value="${esc(redirectUri)}">
        <h3>Sign in</h3>
        <label>Username or Email<br><input name="identifier" required style="width:100%;padding:8px;margin:6px 0 12px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px"></label>
        <label>Password<br><input name="password" type="password" required style="width:100%;padding:8px;margin:6px 0 16px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px"></label>
        <button type="submit" style="padding:10px 16px;background:#3a86ff;color:#fff;border:0;border-radius:6px;cursor:pointer">Sign in to Lark</button>
      </form>
      <form method="POST" action="/v1/auth/oauth/authorize">
        <input type="hidden" name="mode" value="register">
        <input type="hidden" name="state" value="${esc(state)}">
        <input type="hidden" name="challenge" value="${esc(challenge)}">
        <input type="hidden" name="redirect_uri" value="${esc(redirectUri)}">
        <h3>Create account</h3>
        <label>Email<br><input name="email" type="email" required style="width:100%;padding:8px;margin:6px 0 10px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px"></label>
        <label>Username<br><input name="username" required pattern="[A-Za-z0-9_\\-]{3,24}" style="width:100%;padding:8px;margin:6px 0 10px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px"></label>
        <label>Password (8+ characters)<br><input name="password" type="password" minlength="8" required style="width:100%;padding:8px;margin:6px 0 16px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px"></label>
        <button type="submit" style="padding:10px 16px;background:#238636;color:#fff;border:0;border-radius:6px;cursor:pointer">Create account &amp; continue</button>
      </form></body></html>`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  if (m === 'POST' && p === '/v1/auth/oauth/authorize') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const mode = form.get('mode') || 'login';
      const state = form.get('state') || '';
      const challenge = form.get('challenge') || '';
      const redirectUri = form.get('redirect_uri') || '';
      if (!/^http:\/\/127\.0\.0\.1:\d+\/lark-oauth-callback$/.test(redirectUri) || !challenge || !state) {
        return send(res, 400, { error: 'Invalid OAuth callback parameters.' });
      }
      let acc = null;
      let errMsg = '';
      if (mode === 'register') {
        const email = String(form.get('email') || '').trim().toLowerCase();
        const username = String(form.get('username') || '').trim();
        const password = String(form.get('password') || '');
        if (!email.includes('@') || password.length < 8) errMsg = 'Valid email and 8+ character password required.';
        else if (!validUsername(username)) errMsg = 'Username must be 3-24 characters (letters, numbers, _ or -).';
        else {
          const emailHash = sha256(email);
          const exists = Object.values(db.accounts).some(a => a.emailHash === emailHash || a.usernameLower === username.toLowerCase());
          if (exists) errMsg = 'That email or username is already registered.';
          else {
            const accountId = crypto.randomUUID();
            acc = {
              accountId, emailHash, emailMasked: maskEmail(email), passwordHash: hashPassword(password),
              username, usernameLower: username.toLowerCase(), displayName: username, birdAvatar: 'classic',
              privacy: { allowFriendRequests: true, sharePresence: false, allowCollabInvites: true, allowJoinRequests: true, dndSuppressNotifications: true },
            };
            db.accounts[accountId] = acc;
          }
        }
      } else {
        const ident = String(form.get('identifier') || '').trim().toLowerCase();
        const password = String(form.get('password') || '');
        const identHash = sha256(ident);
        const found = Object.values(db.accounts).find(a => a.emailHash === identHash || a.usernameLower === ident);
        if (!found || !verifyPassword(password, found.passwordHash)) errMsg = 'Invalid username/email or password.';
        else acc = found;
      }
      if (errMsg || !acc) {
        const retryUrl = `/v1/auth/oauth/authorize?state=${encodeURIComponent(state)}&code_challenge=${encodeURIComponent(challenge)}&redirect_uri=${encodeURIComponent(redirectUri)}&error=${encodeURIComponent(errMsg || 'Sign-in failed')}`;
        res.writeHead(302, { Location: retryUrl });
        return res.end();
      }
      const code = 'lark_code_' + crypto.randomBytes(20).toString('hex');
      db.pkceCodes[code] = { accountId: acc.accountId, codeChallenge: challenge, redirectUri, expiresAt: Date.now() + 5 * 60 * 1000 };
      saveStore();
      const target = `${redirectUri}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
      res.writeHead(302, { Location: target });
      res.end();
    });
    return;
  }

  let body = {};
  try { body = await readBody(req); }
  catch (e) { return send(res, e.status || 400, { error: e.message }); }

  if (m === 'POST' && p === '/v1/auth/register') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const username = String(body.username || '').trim();
    if (!email.includes('@') || password.length < 8) return send(res, 400, { error: 'Valid email and password (8+ chars) required.' });
    if (!validUsername(username)) return send(res, 400, { error: 'Username must be 3-24 characters (letters, numbers, _ or -).' });
    const emailHash = sha256(email);
    const exists = Object.values(db.accounts).some(a => a.emailHash === emailHash || a.usernameLower === username.toLowerCase());
    if (exists) return send(res, 409, { error: 'Email or username is already registered.' });

    const accountId = crypto.randomUUID();
    db.accounts[accountId] = {
      accountId,
      emailHash,
      emailMasked: maskEmail(email),
      passwordHash: hashPassword(password),
      username,
      usernameLower: username.toLowerCase(),
      displayName: String(body.displayName || '').trim() || username,
      birdAvatar: String(body.birdAvatar || 'classic'),
      privacy: {
        allowFriendRequests: true,
        sharePresence: false,
        allowCollabInvites: true,
        allowJoinRequests: true,
        dndSuppressNotifications: true,
      },
    };
    const tokens = issueSession(accountId, body.deviceId, body.deviceName, body.deviceOs);
    return send(res, 200, { ...tokens, account: publicAccount(db.accounts[accountId]) });
  }

  if (m === 'POST' && p === '/v1/auth/login') {
    const ident = String(body.identifier || '').trim().toLowerCase();
    const identHash = sha256(ident);
    const acc = Object.values(db.accounts).find(a => a.emailHash === identHash || a.usernameLower === ident);
    if (!acc || !verifyPassword(body.password, acc.passwordHash)) {
      return send(res, 401, { error: 'Invalid credentials.' });
    }
    const tokens = issueSession(acc.accountId, body.deviceId, body.deviceName, body.deviceOs);
    return send(res, 200, { ...tokens, account: publicAccount(acc) });
  }

  if (m === 'POST' && p === '/v1/auth/refresh') {
    const refHash = sha256(body.refreshToken || '');
    const oldEntry = Object.entries(db.sessions).find(([, s]) => s.refreshHash === refHash && s.deviceId === body.deviceId);
    if (!oldEntry) return send(res, 401, { error: 'Invalid refresh token.' });
    delete db.sessions[oldEntry[0]];
    const tokens = issueSession(oldEntry[1].accountId, body.deviceId, 'Lark Device', 'Desktop');
    return send(res, 200, tokens);
  }

  if (m === 'POST' && p === '/v1/auth/oauth/token') {
    const entry = db.pkceCodes[body.code];
    if (!entry || entry.expiresAt < Date.now() || entry.redirectUri !== body.redirectUri) {
      return send(res, 400, { error: 'Invalid or expired authorization code.' });
    }
    const challenge = crypto.createHash('sha256').update(String(body.codeVerifier || '')).digest('base64url');
    if (challenge !== entry.codeChallenge) return send(res, 400, { error: 'PKCE verification failed.' });
    delete db.pkceCodes[body.code];
    const acc = db.accounts[entry.accountId];
    if (!acc) return send(res, 404, { error: 'Account not found.' });
    const tokens = issueSession(acc.accountId, body.deviceId, body.deviceName, body.deviceOs);
    return send(res, 200, { ...tokens, account: publicAccount(acc) });
  }

  const caller = auth(req);
  if (!caller) return send(res, 401, { error: 'Unauthorized.' });
  const { acc, session } = caller;

  if (m === 'POST' && p === '/v1/auth/logout') {
    delete db.sessions[caller.tokenHash];
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'PATCH' && p === '/v1/account/profile') {
    if (body.username != null) {
      const nextU = String(body.username).trim();
      if (!validUsername(nextU)) return send(res, 400, { error: 'Invalid username format.' });
      const clash = Object.values(db.accounts).some(a => a.accountId !== acc.accountId && a.usernameLower === nextU.toLowerCase());
      if (clash) return send(res, 409, { error: 'Username is already taken.' });
      acc.username = nextU;
      acc.usernameLower = nextU.toLowerCase();
    }
    if (body.displayName != null) acc.displayName = String(body.displayName).trim() || acc.username;
    if (body.birdAvatar != null) acc.birdAvatar = String(body.birdAvatar).trim() || 'classic';
    saveStore();
    return send(res, 200, { ok: true, account: publicAccount(acc) });
  }

  if (m === 'PUT' && p === '/v1/account/privacy') {
    acc.privacy = {
      allowFriendRequests: !!body.allowFriendRequests,
      sharePresence: !!body.sharePresence,
      allowCollabInvites: !!body.allowCollabInvites,
      allowJoinRequests: !!body.allowJoinRequests,
      dndSuppressNotifications: !!body.dndSuppressNotifications,
    };
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && p === '/v1/account/delete') {
    if (String(body.confirmUsername || '').trim() !== acc.username) {
      return send(res, 400, { error: 'Confirmation username does not match.' });
    }
    const aid = acc.accountId;
    delete db.accounts[aid];
    delete db.syncs[aid];
    delete db.presence[aid];
    for (const [k, s] of Object.entries(db.sessions)) if (s.accountId === aid) delete db.sessions[k];
    for (const k of Object.keys(db.devices)) if (k.startsWith(aid + ':')) delete db.devices[k];
    db.friendships = db.friendships.filter(([a, b]) => a !== aid && b !== aid);
    for (const [k, r] of Object.entries(db.friendRequests)) if (r.fromAccountId === aid || r.toAccountId === aid) delete db.friendRequests[k];
    db.blocks = db.blocks.filter(([a, b]) => a !== aid && b !== aid);
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'GET' && p === '/v1/sync') {
    const cur = db.syncs[acc.accountId] || { revision: 0, payload: null };
    return send(res, 200, cur);
  }
  if (m === 'PUT' && p === '/v1/sync') {
    const cur = db.syncs[acc.accountId] || { revision: 0, payload: null };
    if (Number(body.baseRevision || 0) !== cur.revision) {
      return send(res, 409, { error: 'Remote configuration has a newer revision.', revision: cur.revision });
    }
    const nextRev = cur.revision + 1;
    db.syncs[acc.accountId] = { revision: nextRev, payload: body.payload };
    const dev = db.devices[`${acc.accountId}:${session.deviceId}`];
    if (dev) dev.lastSyncAt = Date.now();
    saveStore();
    return send(res, 200, { ok: true, revision: nextRev });
  }
  if (m === 'DELETE' && p === '/v1/sync') {
    delete db.syncs[acc.accountId];
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'GET' && p === '/v1/devices') {
    const devices = Object.values(db.devices)
      .filter(d => d.accountId === acc.accountId && !d.revoked)
      .map(d => ({ ...d, isCurrent: d.deviceId === session.deviceId }));
    return send(res, 200, { ok: true, devices });
  }
  if (m === 'DELETE' && p.startsWith('/v1/devices/')) {
    const did = decodeURIComponent(p.slice('/v1/devices/'.length));
    const dev = db.devices[`${acc.accountId}:${did}`];
    if (dev) dev.revoked = true;
    for (const [k, s] of Object.entries(db.sessions)) {
      if (s.accountId === acc.accountId && s.deviceId === did) delete db.sessions[k];
    }
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'GET' && p === '/v1/friends') {
    const aid = acc.accountId;
    const friends = db.friendships
      .filter(([a, b]) => a === aid || b === aid)
      .map(([a, b]) => db.accounts[a === aid ? b : a])
      .filter(Boolean)
      .map(f => {
        const pinfo = db.presence[f.accountId];
        const raw = pinfo ? pinfo.status : 'offline';
        const visible = (!f.privacy.sharePresence || raw === 'invisible') ? 'offline' : raw;
        return { accountId: f.accountId, username: f.username, displayName: f.displayName, birdAvatar: f.birdAvatar, presence: visible };
      });
    const incoming = Object.values(db.friendRequests)
      .filter(r => r.toAccountId === aid)
      .map(r => {
        const f = db.accounts[r.fromAccountId];
        return f ? { requestId: r.requestId, accountId: f.accountId, username: f.username, displayName: f.displayName, birdAvatar: f.birdAvatar } : null;
      }).filter(Boolean);
    const outgoing = Object.values(db.friendRequests)
      .filter(r => r.fromAccountId === aid)
      .map(r => {
        const f = db.accounts[r.toAccountId];
        return f ? { requestId: r.requestId, accountId: f.accountId, username: f.username, displayName: f.displayName, birdAvatar: f.birdAvatar } : null;
      }).filter(Boolean);
    const blocked = db.blocks
      .filter(([blocker]) => blocker === aid)
      .map(([, blockedId]) => db.accounts[blockedId])
      .filter(Boolean)
      .map(b => ({ accountId: b.accountId, username: b.username, displayName: b.displayName, birdAvatar: b.birdAvatar }));
    return send(res, 200, { ok: true, friends, requests: { incoming, outgoing }, blocked });
  }

  if (m === 'POST' && p === '/v1/friends/request') {
    const targetU = String(body.username || '').trim().toLowerCase();
    const target = Object.values(db.accounts).find(a => a.usernameLower === targetU);
    if (!target) return send(res, 404, { error: 'No Lark user found with that username.' });
    if (target.accountId === acc.accountId) return send(res, 400, { error: 'You cannot add yourself as a friend.' });
    if (isBlocked(acc.accountId, target.accountId)) return send(res, 403, { error: 'Cannot send request to this account.' });
    if (!target.privacy.allowFriendRequests) return send(res, 403, { error: 'This user is not accepting friend requests.' });
    if (areFriends(acc.accountId, target.accountId)) return send(res, 409, { error: 'You are already friends.' });
    const dup = Object.values(db.friendRequests).some(r =>
      (r.fromAccountId === acc.accountId && r.toAccountId === target.accountId) ||
      (r.fromAccountId === target.accountId && r.toAccountId === acc.accountId)
    );
    if (dup) return send(res, 409, { error: 'A friend request is already pending.' });
    const requestId = crypto.randomUUID();
    db.friendRequests[requestId] = { requestId, fromAccountId: acc.accountId, toAccountId: target.accountId, createdAt: Date.now() };
    saveStore();
    return send(res, 200, { ok: true, requestId });
  }

  if (m === 'POST' && p === '/v1/friends/accept') {
    const r = db.friendRequests[body.requestId];
    if (!r || r.toAccountId !== acc.accountId) return send(res, 404, { error: 'Friend request not found.' });
    delete db.friendRequests[body.requestId];
    if (!areFriends(r.fromAccountId, r.toAccountId)) {
      const pair = r.fromAccountId < r.toAccountId ? [r.fromAccountId, r.toAccountId] : [r.toAccountId, r.fromAccountId];
      db.friendships.push(pair);
    }
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && p === '/v1/friends/decline') {
    const r = db.friendRequests[body.requestId];
    if (r && r.toAccountId === acc.accountId) delete db.friendRequests[body.requestId];
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && p === '/v1/friends/cancel') {
    const r = db.friendRequests[body.requestId];
    if (r && r.fromAccountId === acc.accountId) delete db.friendRequests[body.requestId];
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'DELETE' && p.startsWith('/v1/friends/')) {
    const tid = decodeURIComponent(p.slice('/v1/friends/'.length));
    const pair = acc.accountId < tid ? [acc.accountId, tid] : [tid, acc.accountId];
    db.friendships = db.friendships.filter(([a, b]) => !(a === pair[0] && b === pair[1]));
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && p === '/v1/blocks') {
    const tid = String(body.accountId || '');
    if (tid && tid !== acc.accountId && !db.blocks.some(([a, b]) => a === acc.accountId && b === tid)) {
      db.blocks.push([acc.accountId, tid]);
    }
    const pair = acc.accountId < tid ? [acc.accountId, tid] : [tid, acc.accountId];
    db.friendships = db.friendships.filter(([a, b]) => !(a === pair[0] && b === pair[1]));
    for (const [k, r] of Object.entries(db.friendRequests)) {
      if ((r.fromAccountId === acc.accountId && r.toAccountId === tid) || (r.fromAccountId === tid && r.toAccountId === acc.accountId)) {
        delete db.friendRequests[k];
      }
    }
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'DELETE' && p.startsWith('/v1/blocks/')) {
    const tid = decodeURIComponent(p.slice('/v1/blocks/'.length));
    db.blocks = db.blocks.filter(([a, b]) => !(a === acc.accountId && b === tid));
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && p === '/v1/reports') {
    db.reports.push({ reportId: crypto.randomUUID(), reporterId: acc.accountId, targetId: body.accountId, reason: String(body.reason || ''), createdAt: Date.now() });
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'PUT' && p === '/v1/presence') {
    db.presence[acc.accountId] = { status: String(body.presence || 'online'), updatedAt: Date.now() };
    saveStore();
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && p === '/v1/share/invite') {
    const rid = String(body.recipientAccountId || '');
    const target = db.accounts[rid];
    if (!target || !areFriends(acc.accountId, rid) || isBlocked(acc.accountId, rid)) {
      return send(res, 403, { error: 'You can only invite accepted friends.' });
    }
    if (!target.privacy.allowCollabInvites) {
      return send(res, 403, { error: 'This friend has disabled collaboration invitations.' });
    }
    const inviteId = crypto.randomUUID();
    db.invites[inviteId] = {
      inviteId,
      kind: 'invite',
      fromAccountId: acc.accountId,
      toAccountId: rid,
      sessionId: String(body.sessionId || ''),
      sessionName: String(body.sessionName || 'Lark Share'),
      invitation: String(body.invitation || ''),
      status: 'pending',
      expiresAt: Date.now() + 15 * 60 * 1000,
    };
    saveStore();
    return send(res, 200, { ok: true, inviteId });
  }

  if (m === 'POST' && p === '/v1/share/respond') {
    const inv = db.invites[body.inviteId];
    if (!inv || inv.toAccountId !== acc.accountId || inv.expiresAt < Date.now() || inv.status !== 'pending') {
      return send(res, 404, { error: 'Invitation expired or not found.' });
    }
    inv.status = body.accept ? 'accepted' : 'declined';
    saveStore();
    return send(res, 200, { ok: true, accepted: !!body.accept, invitation: body.accept ? inv.invitation : '', sessionName: inv.sessionName });
  }

  if (m === 'POST' && p === '/v1/share/request-join') {
    const hid = String(body.hostAccountId || '');
    const host = db.accounts[hid];
    if (!host || !areFriends(acc.accountId, hid) || isBlocked(acc.accountId, hid)) {
      return send(res, 403, { error: 'You can only request access from accepted friends.' });
    }
    if (!host.privacy.allowJoinRequests) {
      return send(res, 403, { error: 'This friend does not accept join requests.' });
    }
    const inviteId = crypto.randomUUID();
    db.invites[inviteId] = {
      inviteId,
      kind: 'join_request',
      fromAccountId: acc.accountId,
      toAccountId: hid,
      sessionId: '',
      sessionName: 'Hosted Session',
      invitation: '',
      status: 'pending',
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
    saveStore();
    return send(res, 200, { ok: true, inviteId });
  }

  if (m === 'GET' && p === '/v1/events') {
    const now = Date.now();
    const events = Object.values(db.invites)
      .filter(i => i.toAccountId === acc.accountId && i.status === 'pending' && i.expiresAt > now)
      .map(i => {
        const from = db.accounts[i.fromAccountId];
        return from ? {
          type: i.kind,
          inviteId: i.inviteId,
          sessionName: i.sessionName,
          fromAccountId: from.accountId,
          fromUsername: from.username,
          fromDisplayName: from.displayName,
          fromBirdAvatar: from.birdAvatar,
        } : null;
      }).filter(Boolean);
    return send(res, 200, { ok: true, events });
  }

  send(res, 404, { error: 'Not found.' });
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Lark Account Dev Server listening on http://127.0.0.1:${PORT}`);
  });
}

module.exports = { server };
