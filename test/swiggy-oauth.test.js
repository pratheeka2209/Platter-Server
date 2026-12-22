import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getSwiggyConfig } from '../swiggy/config.js';
import { SwiggyOAuthService } from '../swiggy/oauthService.js';
import { TokenCipher } from '../swiggy/tokenCipher.js';

const serverMetadata = {
  authorization_endpoint: 'https://mcp.swiggy.com/auth/authorize',
  token_endpoint: 'https://mcp.swiggy.com/auth/token',
  registration_endpoint: 'https://mcp.swiggy.com/auth/register',
  code_challenge_methods_supported: ['S256']
};
const resourceMetadata = { resource: 'https://mcp.swiggy.com' };

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function makeEnabledConfig(key = crypto.randomBytes(32).toString('base64')) {
  return getSwiggyConfig({
    SWIGGY_MCP_MODE: 'live',
    SWIGGY_OAUTH_ENABLED: 'true',
    SWIGGY_OAUTH_APPROVED: 'true',
    SWIGGY_OAUTH_REDIRECT_URI: 'https://campusbite.example/api/swiggy/oauth/callback',
    SWIGGY_TOKEN_ENCRYPTION_KEY: key
  });
}

function makeStore() {
  const db = { swiggyConnections: [], swiggyOAuthClients: [], swiggyOAuthStates: [] };
  return {
    db,
    inspectDb: async callback => callback(db),
    transact: async callback => callback(db)
  };
}

function makeOAuthHarness({
  now = () => Date.now(),
  refreshResponse = () => jsonResponse({
    access_token: 'rotated-access-token',
    refresh_token: 'rotated-refresh-token',
    token_type: 'Bearer',
    expires_in: 3600,
    scope: 'mcp:tools'
  })
} = {}) {
  const store = makeStore();
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsedUrl = new URL(url);
    calls.push({ url: parsedUrl.toString(), options });
    if (parsedUrl.pathname.endsWith('oauth-protected-resource')) {
      return jsonResponse(resourceMetadata);
    }
    if (parsedUrl.pathname.endsWith('oauth-authorization-server')) {
      return jsonResponse(serverMetadata);
    }
    if (parsedUrl.pathname === '/auth/register') {
      return jsonResponse({ client_id: 'test-campusbite-client' }, 201);
    }
    if (parsedUrl.pathname === '/auth/token') {
      const body = JSON.parse(options.body);
      if (body.grant_type === 'authorization_code') {
        return jsonResponse({
          access_token: `access-for-${body.code}`,
          refresh_token: `refresh-for-${body.code}`,
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'mcp:tools'
        });
      }
      if (body.grant_type === 'refresh_token') return refreshResponse(body);
    }
    if (parsedUrl.pathname === '/auth/logout') return new Response(null, { status: 204 });
    return jsonResponse({ error: 'unexpected request' }, 404);
  };
  const service = new SwiggyOAuthService({
    config: makeEnabledConfig(),
    ...store,
    fetchImpl,
    now
  });
  return { service, store, calls };
}

test('AES-256-GCM token envelopes are randomized and bound to their student context', () => {
  const cipher = new TokenCipher(crypto.randomBytes(32));
  const first = cipher.encrypt('private-token', 'student-a');
  const second = cipher.encrypt('private-token', 'student-a');
  assert.notEqual(first.iv, second.iv);
  assert.equal(cipher.decrypt(first, 'student-a'), 'private-token');
  assert.throws(() => cipher.decrypt(first, 'student-b'));
  assert.throws(() => cipher.decrypt({ ...first, ciphertext: 'dGFtcGVyZWQ=' }, 'student-a'));
});

test('OAuth configuration remains disabled without explicit live approval and key', () => {
  const defaults = getSwiggyConfig({});
  assert.equal(defaults.mode, 'mock');
  assert.equal(defaults.oauth.enabled, false);
  assert.equal(defaults.oauth.unavailableReason, 'mock_mode');

  const noApproval = getSwiggyConfig({
    SWIGGY_MCP_MODE: 'live',
    SWIGGY_OAUTH_ENABLED: 'true',
    SWIGGY_OAUTH_REDIRECT_URI: 'https://campusbite.example/api/swiggy/oauth/callback',
    SWIGGY_TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64')
  });
  assert.equal(noApproval.oauth.enabled, false);
  assert.equal(noApproval.oauth.unavailableReason, 'approval_not_confirmed');

  const badKey = makeEnabledConfig('not-a-valid-key');
  assert.equal(badKey.oauth.enabled, false);
  assert.equal(badKey.oauth.unavailableReason, 'encryption_key_missing_or_invalid');

  const untrustedMetadata = getSwiggyConfig({
    SWIGGY_MCP_MODE: 'live',
    SWIGGY_OAUTH_ENABLED: 'true',
    SWIGGY_OAUTH_APPROVED: 'true',
    SWIGGY_OAUTH_REDIRECT_URI: 'https://campusbite.example/api/swiggy/oauth/callback',
    SWIGGY_OAUTH_SERVER_METADATA_URL: 'https://untrusted.example/oauth',
    SWIGGY_TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64')
  });
  assert.equal(untrustedMetadata.oauth.enabled, false);
  assert.equal(untrustedMetadata.oauth.unavailableReason, 'swiggy_metadata_url_invalid');
});

test('delegated OAuth uses runtime metadata, PKCE state, encrypted tokens and one-use callbacks', async () => {
  const { service, store, calls } = makeOAuthHarness();
  const started = await service.startConnection('student-a');
  const authorize = new URL(started.authorizationUrl);
  const state = authorize.searchParams.get('state');
  const challenge = authorize.searchParams.get('code_challenge');
  const savedState = store.db.swiggyOAuthStates[0];
  const cipher = new TokenCipher(
    Buffer.from(service.config.oauth.encryptionKey, 'base64')
  );
  const verifier = cipher.decrypt(
    savedState.verifier,
    `swiggy-oauth-state:${savedState.stateHash}:verifier`
  );

  assert.equal(authorize.origin, 'https://mcp.swiggy.com');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
  assert.equal(authorize.searchParams.get('resource'), resourceMetadata.resource);
  assert.equal(savedState.studentId, 'student-a');
  assert.notEqual(savedState.stateHash, state);

  assert.deepEqual(await service.completeCallback({ code: 'code-a', state }), { connected: true });
  const status = await service.getStatus('student-a');
  assert.equal(status.connected, true);
  assert.equal(status.scope, 'mcp:tools');
  assert.ok(status.expiresAt > Date.now());
  assert.ok(status.connectedAt);
  assert.deepEqual(await service.getStatus('student-b'), { connected: false });
  assert.equal(JSON.stringify(store.db).includes('access-for-code-a'), false);
  assert.equal(JSON.stringify(store.db).includes('refresh-for-code-a'), false);
  assert.equal(JSON.stringify(store.db).includes(verifier), false);

  const exchange = calls.find(call =>
    call.url.endsWith('/auth/token') &&
    JSON.parse(call.options.body).grant_type === 'authorization_code'
  );
  assert.equal(JSON.parse(exchange.options.body).code_verifier, verifier);
  await assert.rejects(
    service.completeCallback({ code: 'replay', state }),
    error => error.status === 400 && error.code === 'SWIGGY_OAUTH_INVALID_STATE'
  );
});

test('refresh rotates the per-student token pair and disconnect revokes then deletes it', async () => {
  const { service, store, calls } = makeOAuthHarness();
  const { authorizationUrl } = await service.startConnection('student-a');
  await service.completeCallback({
    code: 'student-a',
    state: new URL(authorizationUrl).searchParams.get('state')
  });

  const refreshed = await service.refresh('student-a');
  assert.equal(refreshed.connected, true);
  const connection = store.db.swiggyConnections[0];
  const cipher = new TokenCipher(Buffer.from(service.config.oauth.encryptionKey, 'base64'));
  assert.equal(
    cipher.decrypt(connection.accessToken, 'swiggy-connection:student-a:access'),
    'rotated-access-token'
  );
  assert.equal(
    cipher.decrypt(connection.refreshToken, 'swiggy-connection:student-a:refresh'),
    'rotated-refresh-token'
  );
  assert.equal(JSON.stringify(store.db).includes('rotated-access-token'), false);

  await assert.rejects(
    service.refresh('student-b'),
    error => error.status === 404 && error.code === 'SWIGGY_NOT_CONNECTED'
  );
  const disconnected = await service.disconnect('student-a');
  assert.deepEqual(disconnected, { connected: false, remoteRevocation: 'succeeded' });
  assert.equal(store.db.swiggyConnections.length, 0);
  const logoutCall = calls.find(call => new URL(call.url).pathname === '/auth/logout');
  assert.equal(logoutCall.options.headers.authorization, 'Bearer rotated-access-token');
});

test('access tokens are isolated per student and never included in OAuth status', async () => {
  const { service, store } = makeOAuthHarness();
  for (const studentId of ['student-a', 'student-b']) {
    const { authorizationUrl } = await service.startConnection(studentId);
    await service.completeCallback({
      code: studentId,
      state: new URL(authorizationUrl).searchParams.get('state')
    });
  }

  assert.equal(await service.getAccessToken('student-a'), 'access-for-student-a');
  assert.equal(await service.getAccessToken('student-b'), 'access-for-student-b');
  const status = await service.getStatus('student-a');
  assert.equal(status.connected, true);
  assert.equal(status.scope, 'mcp:tools');
  assert.equal(JSON.stringify(status).includes('access-for-'), false);
  assert.equal(JSON.stringify(store.db).includes('access-for-'), false);
});

test('accessing an expired token refreshes and persists the rotated encrypted token pair', async () => {
  let time = 1_700_000_000_000;
  const { service, store, calls } = makeOAuthHarness({ now: () => time });
  const { authorizationUrl } = await service.startConnection('student-a');
  await service.completeCallback({
    code: 'student-a',
    state: new URL(authorizationUrl).searchParams.get('state')
  });
  time += 3550 * 1000;

  assert.equal(await service.getAccessToken('student-a'), 'rotated-access-token');
  const refreshCall = calls.find(call =>
    call.url.endsWith('/auth/token') &&
    JSON.parse(call.options.body).grant_type === 'refresh_token'
  );
  assert.equal(JSON.parse(refreshCall.options.body).refresh_token, 'refresh-for-student-a');
  const connection = store.db.swiggyConnections[0];
  const cipher = new TokenCipher(Buffer.from(service.config.oauth.encryptionKey, 'base64'));
  assert.equal(
    cipher.decrypt(connection.refreshToken, 'swiggy-connection:student-a:refresh'),
    'rotated-refresh-token'
  );
  assert.equal(JSON.stringify(store.db).includes('rotated-access-token'), false);
});

test('missing and revoked Swiggy credentials fail closed and revoked connections are removed', async () => {
  const missing = makeOAuthHarness();
  await assert.rejects(
    missing.service.getAccessToken('student-without-link'),
    error => error.status === 404 && error.code === 'SWIGGY_NOT_CONNECTED'
  );

  let time = 1_700_000_000_000;
  const revoked = makeOAuthHarness({
    now: () => time,
    refreshResponse: () => jsonResponse({ error: 'invalid_grant' }, 400)
  });
  const { authorizationUrl } = await revoked.service.startConnection('student-a');
  await revoked.service.completeCallback({
    code: 'student-a',
    state: new URL(authorizationUrl).searchParams.get('state')
  });
  time += 3550 * 1000;
  await assert.rejects(
    revoked.service.getAccessToken('student-a'),
    error => error.status === 401 && error.code === 'SWIGGY_OAUTH_REAUTH_REQUIRED'
  );
  assert.equal(revoked.store.db.swiggyConnections.length, 0);
});

test('expired OAuth state cannot complete a connection', async () => {
  let time = 1_700_000_000_000;
  const { service } = makeOAuthHarness({ now: () => time });
  const { authorizationUrl } = await service.startConnection('student-a');
  time += 10 * 60 * 1000 + 1;
  await assert.rejects(
    service.completeCallback({
      code: 'late-code',
      state: new URL(authorizationUrl).searchParams.get('state')
    }),
    error => error.status === 400 && error.code === 'SWIGGY_OAUTH_INVALID_STATE'
  );
});

test('disconnect removes a stored connection even when live OAuth is disabled', async () => {
  const key = crypto.randomBytes(32).toString('base64');
  const config = getSwiggyConfig({ SWIGGY_TOKEN_ENCRYPTION_KEY: key });
  const store = makeStore();
  const cipher = new TokenCipher(Buffer.from(key, 'base64'));
  store.db.swiggyConnections.push({
    studentId: 'student-a',
    accessToken: cipher.encrypt('access-token', 'swiggy-connection:student-a:access'),
    refreshToken: cipher.encrypt('refresh-token', 'swiggy-connection:student-a:refresh'),
    expiresAt: Date.now() + 1000,
    connectedAt: new Date().toISOString()
  });
  const service = new SwiggyOAuthService({
    config,
    ...store,
    fetchImpl: async () => {
      throw new Error('Remote logout should not be attempted in mock mode.');
    }
  });

  assert.deepEqual(await service.disconnect('student-a'), {
    connected: false,
    remoteRevocation: 'failed'
  });
  assert.equal(store.db.swiggyConnections.length, 0);
});
