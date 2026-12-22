import crypto from 'node:crypto';
import { TokenCipher, decodeEncryptionKey } from './tokenCipher.js';

const STATE_TTL_MS = 10 * 60 * 1000;
const ACCESS_TOKEN_REFRESH_WINDOW_MS = 60 * 1000;
const SWIGGY_ORIGIN = 'https://mcp.swiggy.com';

function oauthError(message, status = 502, code = 'SWIGGY_OAUTH_FAILED') {
  return Object.assign(new Error(message), { status, code });
}

function trustedUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === SWIGGY_ORIGIN &&
      !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

function requireString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw oauthError(`Swiggy OAuth ${label} is missing or invalid.`);
  }
  return value;
}

export class SwiggyOAuthService {
  constructor({ config, inspectDb, transact, logger, fetchImpl = fetch, now = Date.now }) {
    this.config = config;
    this.inspectDb = inspectDb;
    this.transact = transact;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.clientRegistration = null;
    this.registrationPromise = null;
    this.refreshes = new Map();
    const key = decodeEncryptionKey(config.oauth.encryptionKey);
    this.cipher = key ? new TokenCipher(key) : null;
  }

  assertEnabled() {
    if (!this.config.oauth.enabled || !this.cipher) {
      throw Object.assign(
        new Error('Swiggy account linking is unavailable until delegated OAuth is approved and configured.'),
        { status: 503, code: 'SWIGGY_OAUTH_UNAVAILABLE' }
      );
    }
  }

  async requestJson(url, { method = 'GET', body, headers = {} } = {}) {
    let response;
    try {
      response = await this.fetchImpl(url, {
        method,
        redirect: 'error',
        headers: {
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15000)
      });
    } catch (error) {
      throw oauthError('Could not reach the Swiggy OAuth service.', 502, 'SWIGGY_OAUTH_NETWORK_ERROR');
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw oauthError('The Swiggy OAuth service returned an invalid response.');
    }
    if (!response.ok) {
      if (payload?.error === 'invalid_grant') {
        throw oauthError(
          'The Swiggy session is expired or revoked and must be reconnected.',
          401,
          'SWIGGY_OAUTH_INVALID_GRANT'
        );
      }
      if (response.status === 401 || response.status === 419) {
        throw oauthError('The Swiggy OAuth session is no longer valid.', 401, 'SWIGGY_OAUTH_UNAUTHORIZED');
      }
      throw oauthError('The Swiggy OAuth service rejected the request.', 502, 'SWIGGY_OAUTH_UPSTREAM_ERROR');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw oauthError('The Swiggy OAuth service returned an invalid response.');
    }
    return payload;
  }

  async loadMetadata() {
    const [resource, server] = await Promise.all([
      this.requestJson(this.config.oauth.resourceMetadataUrl),
      this.requestJson(this.config.oauth.serverMetadataUrl)
    ]);

    const resourceUrl = requireString(resource.resource, 'protected resource');
    const authorizationEndpoint = requireString(server.authorization_endpoint, 'authorization endpoint');
    const tokenEndpoint = requireString(server.token_endpoint, 'token endpoint');
    const registrationEndpoint = requireString(server.registration_endpoint, 'registration endpoint');
    if (!trustedUrl(resourceUrl) || !trustedUrl(authorizationEndpoint) ||
        !trustedUrl(tokenEndpoint) || !trustedUrl(registrationEndpoint)) {
      throw oauthError('Swiggy OAuth metadata contains an untrusted endpoint.');
    }
    if (!Array.isArray(server.code_challenge_methods_supported) ||
        !server.code_challenge_methods_supported.includes('S256')) {
      throw oauthError('Swiggy OAuth server does not advertise PKCE S256.');
    }

    return { resource: resourceUrl, authorizationEndpoint, tokenEndpoint, registrationEndpoint };
  }

  async getClientRegistration(metadata) {
    this.assertEnabled();
    if (this.clientRegistration) return this.clientRegistration;
    if (this.registrationPromise) return this.registrationPromise;

    this.registrationPromise = (async () => {
      const saved = await this.inspectDb(db =>
        db.swiggyOAuthClients.find(client => client.id === 'swiggy') || null
      );
      if (saved?.clientId && saved.redirectUri === this.config.oauth.redirectUri) {
        this.clientRegistration = { clientId: saved.clientId };
        return this.clientRegistration;
      }

      const registration = await this.requestJson(metadata.registrationEndpoint, {
        method: 'POST',
        body: {
          client_name: 'CampusBite',
          redirect_uris: [this.config.oauth.redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none'
        }
      });
      const clientId = requireString(registration.client_id, 'registered client identifier');
      if (registration.token_endpoint_auth_method &&
          registration.token_endpoint_auth_method !== 'none') {
        throw oauthError('Swiggy OAuth registered an unsupported client authentication method.');
      }
      const clientSecret = typeof registration.client_secret === 'string' && registration.client_secret
        ? this.cipher.encrypt(registration.client_secret, 'swiggy-oauth-client:secret')
        : null;
      const registrationAccessToken = typeof registration.registration_access_token === 'string' &&
        registration.registration_access_token
        ? this.cipher.encrypt(registration.registration_access_token, 'swiggy-oauth-client:registration-token')
        : null;
      const record = {
        id: 'swiggy',
        clientId,
        redirectUri: this.config.oauth.redirectUri,
        clientSecret,
        registrationAccessToken,
        createdAt: new Date(this.now()).toISOString()
      };
      await this.transact(db => {
        db.swiggyOAuthClients = db.swiggyOAuthClients.filter(client => client.id !== 'swiggy');
        db.swiggyOAuthClients.push(record);
      });
      this.clientRegistration = { clientId };
      return this.clientRegistration;
    })();

    try {
      return await this.registrationPromise;
    } finally {
      this.registrationPromise = null;
    }
  }

  async startConnection(studentId) {
    this.assertEnabled();
    if (!studentId) throw oauthError('A CampusBite student session is required.', 401);
    const metadata = await this.loadMetadata();
    const { clientId } = await this.getClientRegistration(metadata);
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const state = crypto.randomBytes(32).toString('base64url');
    const stateHash = crypto.createHash('sha256').update(state).digest('hex');
    const expiresAt = this.now() + STATE_TTL_MS;
    const encryptedVerifier = this.cipher.encrypt(verifier, `swiggy-oauth-state:${stateHash}:verifier`);

    await this.transact(db => {
      db.swiggyOAuthStates = db.swiggyOAuthStates.filter(item => item.expiresAt > this.now());
      db.swiggyOAuthStates.push({
        stateHash,
        studentId,
        verifier: encryptedVerifier,
        expiresAt
      });
    });

    const authorizationUrl = new URL(metadata.authorizationEndpoint);
    authorizationUrl.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: this.config.oauth.redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      scope: 'mcp:tools',
      resource: metadata.resource
    }).toString();

    return { authorizationUrl: authorizationUrl.toString() };
  }

  async consumeState(state) {
    if (typeof state !== 'string' || state.length < 20 || state.length > 200) {
      throw oauthError('Swiggy authorization state is invalid or expired.', 400, 'SWIGGY_OAUTH_INVALID_STATE');
    }
    const stateHash = crypto.createHash('sha256').update(state).digest('hex');
    const result = await this.transact(db => {
      const states = db.swiggyOAuthStates || [];
      const index = states.findIndex(item => item.stateHash === stateHash);
      if (index < 0) return null;
      const [saved] = states.splice(index, 1);
      db.swiggyOAuthStates = states;
      return saved;
    });
    if (!result || result.expiresAt <= this.now()) {
      throw oauthError('Swiggy authorization state is invalid or expired.', 400, 'SWIGGY_OAUTH_INVALID_STATE');
    }
    return {
      studentId: result.studentId,
      verifier: this.cipher.decrypt(result.verifier, `swiggy-oauth-state:${stateHash}:verifier`)
    };
  }

  async exchangeCode({ code, verifier, metadata, clientId }) {
    const response = await this.requestJson(metadata.tokenEndpoint, {
      method: 'POST',
      body: {
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: this.config.oauth.redirectUri,
        resource: metadata.resource
      }
    });
    return this.validateTokenResponse(response);
  }

  validateTokenResponse(response) {
    const accessToken = requireString(response.access_token, 'access token');
    const refreshToken = requireString(response.refresh_token, 'refresh token');
    const expiresIn = Number(response.expires_in);
    if (!Number.isSafeInteger(expiresIn) || expiresIn <= 0 || expiresIn > 31 * 24 * 60 * 60) {
      throw oauthError('Swiggy OAuth returned an invalid token lifetime.');
    }
    if (response.token_type && String(response.token_type).toLowerCase() !== 'bearer') {
      throw oauthError('Swiggy OAuth returned an unsupported token type.');
    }
    return {
      accessToken,
      refreshToken,
      expiresIn,
      scope: typeof response.scope === 'string' ? response.scope : ''
    };
  }

  async completeCallback({ code, state, providerError }) {
    this.assertEnabled();
    const { studentId, verifier } = await this.consumeState(state);
    if (providerError) {
      throw oauthError('Swiggy authorization was not completed.', 400, 'SWIGGY_OAUTH_DENIED');
    }
    if (typeof code !== 'string' || !code || code.length > 4096) {
      throw oauthError('Swiggy authorization code is missing or invalid.', 400);
    }

    const metadata = await this.loadMetadata();
    const { clientId } = await this.getClientRegistration(metadata);
    const tokenSet = await this.exchangeCode({ code, verifier, metadata, clientId });
    await this.saveTokens(studentId, tokenSet);
    return { connected: true };
  }

  async saveTokens(studentId, tokenSet, connectedAt) {
    const now = this.now();
    const record = {
      studentId,
      accessToken: this.cipher.encrypt(tokenSet.accessToken, `swiggy-connection:${studentId}:access`),
      refreshToken: this.cipher.encrypt(tokenSet.refreshToken, `swiggy-connection:${studentId}:refresh`),
      expiresAt: now + tokenSet.expiresIn * 1000,
      scope: tokenSet.scope,
      connectedAt: connectedAt || new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString()
    };
    await this.transact(db => {
      db.swiggyConnections = db.swiggyConnections.filter(item => item.studentId !== studentId);
      db.swiggyConnections.push(record);
    });
  }

  async getStatus(studentId) {
    const connection = await this.inspectDb(db =>
      db.swiggyConnections.find(item => item.studentId === studentId) || null
    );
    return connection
      ? {
          connected: true,
          expiresAt: connection.expiresAt,
          connectedAt: connection.connectedAt,
          scope: connection.scope
        }
      : { connected: false };
  }

  async getAccessToken(studentId, { forceRefresh = false } = {}) {
    this.assertEnabled();
    if (!studentId) throw oauthError('A CampusBite student session is required.', 401);

    let connection = await this.inspectDb(db =>
      db.swiggyConnections.find(item => item.studentId === studentId) || null
    );
    if (!connection) {
      throw oauthError('No Swiggy account is connected.', 404, 'SWIGGY_NOT_CONNECTED');
    }

    if (!forceRefresh &&
        Number.isFinite(connection.expiresAt) &&
        connection.expiresAt > this.now() + ACCESS_TOKEN_REFRESH_WINDOW_MS) {
      try {
        return this.cipher.decrypt(
          connection.accessToken,
          `swiggy-connection:${studentId}:access`
        );
      } catch {
        // A damaged access-token envelope can be recovered only through the encrypted refresh token.
      }
    }

    await this.refresh(studentId);
    connection = await this.inspectDb(db =>
      db.swiggyConnections.find(item => item.studentId === studentId) || null
    );
    if (!connection) {
      throw oauthError('No Swiggy account is connected.', 404, 'SWIGGY_NOT_CONNECTED');
    }
    try {
      return this.cipher.decrypt(
        connection.accessToken,
        `swiggy-connection:${studentId}:access`
      );
    } catch {
      throw oauthError(
        'The stored Swiggy credentials could not be decrypted. Reconnect the account.',
        503,
        'SWIGGY_TOKEN_STORAGE_INVALID'
      );
    }
  }

  async refresh(studentId) {
    this.assertEnabled();
    const running = this.refreshes.get(studentId);
    if (running) return running;
    const operation = this.performRefresh(studentId);
    this.refreshes.set(studentId, operation);
    try {
      return await operation;
    } finally {
      this.refreshes.delete(studentId);
    }
  }

  async performRefresh(studentId) {
    const connection = await this.inspectDb(db =>
      db.swiggyConnections.find(item => item.studentId === studentId) || null
    );
    if (!connection) throw oauthError('No Swiggy account is connected.', 404, 'SWIGGY_NOT_CONNECTED');
    let refreshToken;
    try {
      refreshToken = this.cipher.decrypt(
        connection.refreshToken,
        `swiggy-connection:${studentId}:refresh`
      );
    } catch {
      await this.removeConnection(studentId);
      throw oauthError(
        'The stored Swiggy credentials could not be decrypted. Reconnect the account.',
        503,
        'SWIGGY_TOKEN_STORAGE_INVALID'
      );
    }
    const metadata = await this.loadMetadata();
    const { clientId } = await this.getClientRegistration(metadata);
    let response;
    try {
      response = await this.requestJson(metadata.tokenEndpoint, {
        method: 'POST',
        body: {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
          resource: metadata.resource
        }
      });
    } catch (error) {
      if (error.code === 'SWIGGY_OAUTH_INVALID_GRANT') {
        await this.removeConnection(studentId);
        throw oauthError(
          'The Swiggy session is expired or revoked. Reconnect the Swiggy account.',
          401,
          'SWIGGY_OAUTH_REAUTH_REQUIRED'
        );
      }
      throw error;
    }
    const tokenSet = this.validateTokenResponse(response);
    await this.saveTokens(studentId, tokenSet, connection.connectedAt);
    return { connected: true, expiresAt: this.now() + tokenSet.expiresIn * 1000 };
  }

  async removeConnection(studentId) {
    await this.transact(db => {
      db.swiggyConnections = db.swiggyConnections.filter(item => item.studentId !== studentId);
    });
  }

  async disconnect(studentId) {
    const connection = await this.inspectDb(db =>
      db.swiggyConnections.find(item => item.studentId === studentId) || null
    );
    if (!connection) return { connected: false, remoteRevocation: 'not_needed' };

    let remoteRevocation = 'succeeded';
    try {
      if (!this.config.oauth.enabled || !this.cipher) {
        throw new Error('Swiggy remote logout is unavailable.');
      }
      const accessToken = this.cipher.decrypt(
        connection.accessToken,
        `swiggy-connection:${studentId}:access`
      );
      const response = await this.fetchImpl(this.config.oauth.logoutUrl, {
        method: 'POST',
        redirect: 'error',
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) remoteRevocation = 'failed';
    } catch {
      remoteRevocation = 'failed';
    }

    await this.transact(db => {
      db.swiggyConnections = db.swiggyConnections.filter(item => item.studentId !== studentId);
    });
    if (remoteRevocation === 'failed') {
      this.logger?.warn('swiggy_remote_logout_failed', { mode: this.config.mode });
    }
    return { connected: false, remoteRevocation };
  }
}
