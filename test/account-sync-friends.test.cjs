'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const { server } = require('../server/lark-account-dev-server.cjs');
const NATIVE_BIN = path.join(__dirname, '..', 'packaging', 'lark-native.exe');

function startRustWorker(larkHome, apiUrl) {
  const proc = spawn(NATIVE_BIN, ['serve'], {
    env: { ...process.env, LARK_HOME: larkHome, LARK_ACCOUNT_API: apiUrl },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let seq = 1;
  let buf = '';
  const pending = new Map();
  proc.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const cb = pending.get(msg.id);
      if (cb) {
        pending.delete(msg.id);
        cb(msg);
      }
    }
  });
  return {
    rpc(op, payload = {}) {
      return new Promise((resolve, reject) => {
        const id = seq++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`RPC timeout for ${op}`));
        }, 8000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        proc.stdin.write(JSON.stringify({ id, op, ...payload }) + '\n');
      });
    },
    async close() {
      try { await this.rpc('shutdown'); } catch (_) {}
      proc.kill();
    },
  };
}

test('Lark Account, Multi-Device Sync, Backup/Restore, Friends, Privacy & Deletion', async (t) => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const apiUrl = `http://127.0.0.1:${port}`;

  const homeA = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-acc-a-'));
  const homeB = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-acc-b-'));
  const homeC = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-acc-c-'));

  const devA = startRustWorker(homeA, apiUrl);
  const devB = startRustWorker(homeB, apiUrl);
  const devC = startRustWorker(homeC, apiUrl);

  t.after(async () => {
    await devA.close();
    await devB.close();
    await devC.close();
    server.close();
    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(homeC, { recursive: true, force: true });
  });

  // 1. Account creation + initial sync on Device A (excludes sensitive/local keys)
  const regA = await devA.rpc('account.register', {
    email: 'alice@lark.rocks',
    password: 'password123',
    username: 'alice_lark',
    displayName: 'Alice',
    birdAvatar: 'blue-jay',
    localSettings: {
      theme: 'obsidian',
      fontSize: 16,
      githubToken: 'gho_should_never_sync',
      lastProject: 'C:\\Users\\alice\\Proj',
      terminalShell: 'powershell',
    },
  });
  assert.equal(regA.ok, true);
  assert.equal(regA.signedIn, true);
  assert.equal(regA.profile.username, 'alice_lark');

  // Verify exported portable payload excludes sensitive keys
  const exp = await devA.rpc('account.syncExport', {
    localSettings: {
      theme: 'obsidian',
      githubToken: 'gho_secret',
      lastProject: 'C:\\Secret',
      scaleFiles: 120,
    },
  });
  assert.equal(exp.exported.settings.theme, 'obsidian');
  assert.equal(exp.exported.settings.githubToken, undefined);
  assert.equal(exp.exported.settings.lastProject, undefined);
  assert.equal(exp.exported.settings.scaleFiles, undefined);

  // 2. Wrong password rejected
  const badLogin = await devB.rpc('account.login', {
    identifier: 'alice_lark',
    password: 'wrong-password',
  });
  assert.equal(badLogin.ok, false);

  // 3. Device B signs in -> detects existing remote settings -> Use synced settings + backup created
  const loginB = await devB.rpc('account.login', {
    identifier: 'alice_lark',
    password: 'password123',
    localSettings: { theme: 'lark-dark', fontSize: 13 },
  });
  assert.equal(loginB.ok, true);
  assert.equal(loginB.firstTimeChoicePending, true);

  const firstSyncB = await devB.rpc('account.syncFirstTime', {
    strategy: 'use_synced',
    localSettings: { theme: 'lark-dark', fontSize: 13 },
  });
  assert.equal(firstSyncB.ok, true);
  assert.equal(firstSyncB.appliedSettings.theme, 'obsidian');
  assert.equal(firstSyncB.appliedSettings.fontSize, 16);
  assert.equal(firstSyncB.hasLocalBackup, true);

  // Restore backup on Device B
  const restored = await devB.rpc('account.syncRestoreBackup');
  assert.equal(restored.ok, true);
  assert.equal(restored.restoredSettings.theme, 'lark-dark');

  // 4. Connected devices list & revocation
  const devs = await devA.rpc('account.devices');
  assert.equal(devs.devices.length, 2);
  const bDev = devs.devices.find((d) => !d.isCurrent);
  assert.ok(bDev);
  const revRes = await devA.rpc('account.deviceRevoke', { deviceId: bDev.deviceId });
  assert.equal(revRes.ok, true);

  // 5. Register second user (Bob) on Device C and test Friends, Username change, Presence, Invites, Blocking
  const regC = await devC.rpc('account.register', {
    email: 'bob@lark.rocks',
    password: 'password123',
    username: 'bob_bird',
    displayName: 'Bob',
    birdAvatar: 'cardinal',
  });
  assert.equal(regC.ok, true);

  // Self-friend prevented
  const selfReq = await devA.rpc('friends.request', { username: 'alice_lark' });
  assert.equal(selfReq.ok, false);

  // Alice sends friend request to Bob
  const req1 = await devA.rpc('friends.request', { username: 'bob_bird' });
  assert.equal(req1.ok, true);

  // Duplicate request prevented
  const dupReq = await devA.rpc('friends.request', { username: 'bob_bird' });
  assert.equal(dupReq.ok, false);

  // Bob sees incoming request and accepts
  const bobList1 = await devC.rpc('friends.list');
  assert.equal(bobList1.requests.incoming.length, 1);
  const accRes = await devC.rpc('friends.accept', { requestId: bobList1.requests.incoming[0].requestId });
  assert.equal(accRes.ok, true);

  // Presence is offline by default (sharePresence = false)
  await devC.rpc('account.presenceSet', { presence: 'online' });
  const aliceList1 = await devA.rpc('friends.list');
  assert.equal(aliceList1.friends.length, 1);
  assert.equal(aliceList1.friends[0].presence, 'offline');

  // Bob enables sharePresence -> Alice sees online
  await devC.rpc('account.privacyUpdate', {
    privacy: {
      allowFriendRequests: true,
      sharePresence: true,
      allowCollabInvites: true,
      allowJoinRequests: true,
      dndSuppressNotifications: true,
    },
  });
  const aliceList2 = await devA.rpc('friends.list');
  assert.equal(aliceList2.friends[0].presence, 'online');

  // Username change preserves friendship
  await devC.rpc('account.profileUpdate', { username: 'bob_renamed' });
  const aliceList3 = await devA.rpc('friends.list');
  assert.equal(aliceList3.friends[0].username, 'bob_renamed');

  // Direct Share invitation & accept
  const invRes = await devA.rpc('friends.shareInvite', {
    recipientAccountId: aliceList3.friends[0].accountId,
    sessionId: 'sess_123',
    sessionName: 'DemoProject',
    invitation: 'secret_invite_token_abc',
  });
  assert.equal(invRes.ok, true);
  const bobEvents = await devC.rpc('account.events');
  assert.equal(bobEvents.events.length, 1);
  assert.equal(bobEvents.events[0].sessionName, 'DemoProject');
  const bobAcceptInv = await devC.rpc('friends.shareRespond', {
    inviteId: bobEvents.events[0].inviteId,
    accept: true,
  });
  assert.equal(bobAcceptInv.ok, true);
  assert.equal(bobAcceptInv.invitation, 'secret_invite_token_abc');

  // Blocking removes friendship & prevents future requests
  await devA.rpc('friends.block', { accountId: aliceList3.friends[0].accountId });
  const aliceAfterBlock = await devA.rpc('friends.list');
  assert.equal(aliceAfterBlock.friends.length, 0);
  const blockedReq = await devC.rpc('friends.request', { username: 'alice_lark' });
  assert.equal(blockedReq.ok, false);

  // Account deletion requires exact username
  const badDel = await devA.rpc('account.delete', { confirmUsername: 'wrong' });
  assert.equal(badDel.ok, false);
  const goodDel = await devA.rpc('account.delete', { confirmUsername: 'alice_lark' });
  assert.equal(goodDel.ok, true);
  assert.equal(goodDel.signedIn, false);

  // 6. Browser PKCE OAuth flow end-to-end (authorize POST -> 302 loopback -> oauthPoll -> signedIn)
  const oauthStart = await devA.rpc('account.oauthStart', { provider: 'email' });
  assert.equal(oauthStart.ok, true);
  assert.ok(oauthStart.authorizeUrl.includes('/v1/auth/oauth/authorize'));
  const authUrl = new URL(oauthStart.authorizeUrl);
  const formRes = await fetch(`${apiUrl}/v1/auth/oauth/authorize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      mode: 'register',
      state: authUrl.searchParams.get('state'),
      challenge: authUrl.searchParams.get('code_challenge'),
      redirect_uri: authUrl.searchParams.get('redirect_uri'),
      email: 'pkce@lark.rocks',
      username: 'pkce_user',
      password: 'password123',
    }),
  });
  assert.equal(formRes.status, 200); // Followed 302 redirect to loopback listener -> 200 OK HTML page!

  let oauthResult = null;
  for (let i = 0; i < 20; i++) {
    const p = await devA.rpc('account.oauthPoll');
    if (!p.pending) { oauthResult = p; break; }
    await new Promise((r) => setTimeout(r, 80));
  }
  assert.ok(oauthResult && oauthResult.ok && oauthResult.signedIn);
  assert.equal(oauthResult.profile.username, 'pkce_user');

  // Duplicate & invalid registration validation
  const dupReg = await devB.rpc('account.register', {
    email: 'pkce@lark.rocks',
    password: 'password123',
    username: 'other_user',
  });
  assert.equal(dupReg.ok, false);
  const badReg = await devB.rpc('account.register', {
    email: 'not-an-email',
    password: '123',
    username: 'x',
  });
  assert.equal(badReg.ok, false);

  // OAuth preflight fails fast when Account Server is unreachable (never opens dead browser tab)
  const unreachable = await devB.rpc('account.oauthStart', {
    apiUrl: 'http://127.0.0.1:9',
    provider: 'email',
  });
  assert.equal(unreachable.ok, false);
  assert.equal(unreachable.status, 503);
});
