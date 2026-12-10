import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const MCP_NAME = 'campusbite';
const MCP_VERSION = '1.0.0';
const MAX_RATE_LIMIT_WAIT_MS = 5000;
const LIVE_READ_ONLY_TOOL_NAMES = new Set([
  'get_addresses',
  'search_restaurants',
  'get_restaurant_menu',
  'search_menu',
  'get_food_orders',
  'get_food_order_details',
  'track_food_order',
  'get_food_delivery_status'
]);
const SAFE_CLIENT_ERROR_CODES = new Set([
  'MCP_TOOL_ERROR',
  'SWIGGY_MCP_AUTHENTICATION_FAILED',
  'SWIGGY_MCP_ENDPOINT_INVALID',
  'SWIGGY_MCP_RATE_LIMITED',
  'SWIGGY_MCP_REQUEST_FAILED',
  'SWIGGY_NOT_CONNECTED',
  'SWIGGY_OAUTH_FAILED',
  'SWIGGY_OAUTH_INVALID_GRANT',
  'SWIGGY_OAUTH_INVALID_STATE',
  'SWIGGY_OAUTH_NETWORK_ERROR',
  'SWIGGY_OAUTH_REAUTH_REQUIRED',
  'SWIGGY_OAUTH_UNAVAILABLE',
  'SWIGGY_OAUTH_UNAUTHORIZED',
  'SWIGGY_OAUTH_UPSTREAM_ERROR',
  'SWIGGY_OAUTH_TOKEN_PROVIDER_MISSING',
  'SWIGGY_OAUTH_TOKEN_UNAVAILABLE',
  'SWIGGY_TOKEN_STORAGE_INVALID'
]);

export function isLiveReadOnlyTool(name) {
  return LIVE_READ_ONLY_TOOL_NAMES.has(name);
}

function retryAfterMilliseconds(value, now) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const retryAfter = value.trim();
  if (/^\d+$/.test(retryAfter)) {
    const seconds = Number(retryAfter);
    return Number.isSafeInteger(seconds) ? seconds * 1000 : null;
  }

  const isHttpDate = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(retryAfter);
  if (!isHttpDate) return null;
  const timestamp = Date.parse(retryAfter);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toUTCString() !== retryAfter) return null;
  return Math.max(0, timestamp - now);
}

function isSafeRetryRequest(init) {
  const method = String(init?.method || 'GET').toUpperCase();
  if (method === 'GET') return true;
  if (method !== 'POST' || typeof init?.body !== 'string') return false;

  let message;
  try {
    message = JSON.parse(init.body);
  } catch {
    return false;
  }
  const messages = Array.isArray(message) ? message : [message];
  return messages.length > 0 && messages.every(item =>
    item?.method === 'initialize' ||
    item?.method === 'tools/list' ||
    (item?.method === 'tools/call' && isLiveReadOnlyTool(item?.params?.name))
  );
}

export function createRateLimitAwareFetch({
  fetchImpl = fetch,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  now = Date.now
} = {}) {
  return async (input, init) => {
    const response = await fetchImpl(input, init);
    if (response.status !== 429 || !isSafeRetryRequest(init)) return response;

    const delay = retryAfterMilliseconds(response.headers.get('Retry-After'), now());
    if (delay === null || delay > MAX_RATE_LIMIT_WAIT_MS) return response;

    await response.body?.cancel();
    await sleep(delay);
    return fetchImpl(input, init);
  };
}

function isAuthenticationError(error) {
  const codes = [
    error?.status,
    error?.code,
    error?.cause?.status,
    error?.cause?.code,
    error?.error?.code,
    error?.data?.code,
    error?.data?.error?.code,
    error?.structuredContent?.error?.code
  ];
  if (codes.some(code => typeof code === 'string' &&
      (code.startsWith('SWIGGY_OAUTH_') || code === 'SWIGGY_NOT_CONNECTED'))) {
    return false;
  }
  return codes.some(code =>
    Number(code) === 401 ||
    Number(code) === 419 ||
    Number(code) === -32001 ||
    code === 'SWIGGY_MCP_AUTHENTICATION_FAILED'
  );
}

function safeMcpAuthenticationError() {
  return Object.assign(new Error('Swiggy MCP authentication failed.'), {
    status: 401,
    code: 'SWIGGY_MCP_AUTHENTICATION_FAILED'
  });
}

function safeMcpRequestError() {
  return Object.assign(new Error('Swiggy MCP request failed.'), {
    status: 502,
    code: 'SWIGGY_MCP_REQUEST_FAILED'
  });
}

function safeMcpRateLimitError() {
  return Object.assign(new Error('Swiggy MCP rate limit reached. Retry later.'), {
    status: 429,
    code: 'SWIGGY_MCP_RATE_LIMITED'
  });
}

function isSafeClientError(error) {
  return SAFE_CLIENT_ERROR_CODES.has(error?.code);
}

function sanitizeMcpError(error) {
  if ([error?.status, error?.code, error?.cause?.status, error?.cause?.code]
    .some(status => Number(status) === 429)) {
    return safeMcpRateLimitError();
  }
  if (error instanceof McpToolUnavailableError || isSafeClientError(error)) return error;
  return safeMcpRequestError();
}

export class McpToolUnavailableError extends Error {
  constructor(toolName) {
    super(`The Swiggy MCP server does not advertise the requested tool.`);
    this.name = 'McpToolUnavailableError';
    this.status = 404;
    this.toolName = toolName;
  }
}

export class SwiggyMcpClient {
  constructor({
    mode,
    liveUrl,
    accessTokenProvider,
    transportFactory,
    liveTransportFactory,
    logger,
    maxArgumentsBytes = 32 * 1024,
    fetchImpl,
    sleep,
    now
  } = {}) {
    if (!['mock', 'live'].includes(mode)) throw new Error('Unsupported Swiggy MCP mode.');
    this.mode = mode;
    this.liveUrl = liveUrl;
    this.accessTokenProvider = accessTokenProvider;
    this.transportFactory = transportFactory;
    this.liveTransportFactory = liveTransportFactory;
    this.logger = logger;
    this.maxArgumentsBytes = maxArgumentsBytes;
    this.liveFetch = createRateLimitAwareFetch({ fetchImpl, sleep, now });
    this.client = this.createClient();
    this.toolCache = null;
    this.connected = false;
    this.accessTokenFingerprint = null;
  }

  createClient() {
    return new Client({ name: MCP_NAME, version: MCP_VERSION }, { capabilities: {} });
  }

  async getAccessToken(forceRefresh = false) {
    if (typeof this.accessTokenProvider !== 'function') {
      throw Object.assign(
        new Error('A per-student Swiggy OAuth connection is required.'),
        { status: 503, code: 'SWIGGY_OAUTH_TOKEN_PROVIDER_MISSING' }
      );
    }
    let token;
    try {
      token = await this.accessTokenProvider({ forceRefresh });
    } catch (error) {
      throw sanitizeMcpError(error);
    }
    if (typeof token !== 'string' || !token) {
      throw Object.assign(
        new Error('The Swiggy OAuth service did not provide an access token.'),
        { status: 401, code: 'SWIGGY_OAUTH_TOKEN_UNAVAILABLE' }
      );
    }
    return token;
  }

  async createTransport(accessToken) {
    if (this.mode === 'mock') {
      if (!this.transportFactory) throw new Error('Mock MCP transport factory is required.');
      return this.transportFactory();
    }

    let url;
    try {
      url = new URL(this.liveUrl);
    } catch {
      throw Object.assign(new Error('The Swiggy MCP endpoint is not configured.'), {
        status: 503,
        code: 'SWIGGY_MCP_ENDPOINT_INVALID'
      });
    }
    if (url.protocol !== 'https:' ||
        url.origin !== 'https://mcp.swiggy.com' ||
        url.pathname !== '/food' ||
        url.search ||
        url.hash ||
        url.username ||
        url.password) {
      throw Object.assign(new Error('The Swiggy MCP endpoint is not trusted.'), {
        status: 503,
        code: 'SWIGGY_MCP_ENDPOINT_INVALID'
      });
    }

    const token = accessToken || await this.getAccessToken();
    this.accessTokenFingerprint = crypto.createHash('sha256').update(token).digest('hex');
    const options = {
      fetch: this.liveFetch,
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json, text/event-stream'
        }
      },
      redirectPolicy: 'same-origin'
    };
    if (this.liveTransportFactory) return this.liveTransportFactory(url, options);
    return new StreamableHTTPClientTransport(url, options);
  }

  async connect() {
    if (this.connected) return;
    const transport = await this.createTransport();
    await this.client.connect(transport);
    this.connected = true;
  }

  async reconnectWithToken(token) {
    if (this.connected) await this.client.close();
    this.connected = false;
    this.client = this.createClient();
    this.toolCache = null;
    const transport = await this.createTransport(token);
    await this.client.connect(transport);
    this.connected = true;
  }

  async ensureFreshConnection() {
    if (this.mode !== 'live' || !this.connected) return;
    const token = await this.getAccessToken();
    const fingerprint = crypto.createHash('sha256').update(token).digest('hex');
    if (fingerprint !== this.accessTokenFingerprint) {
      await this.reconnectWithToken(token);
    }
  }

  async refreshConnection() {
    const token = await this.getAccessToken(true);
    await this.reconnectWithToken(token);
  }

  async disconnect() {
    if (!this.connected) return;
    await this.client.close();
    this.connected = false;
    this.accessTokenFingerprint = null;
    this.toolCache = null;
  }

  async listTools({ forceRefresh = false, correlationId, retryAuth = true } = {}) {
    const started = Date.now();
    try {
      const wasConnected = this.connected;
      await this.connect();
      if (wasConnected) await this.ensureFreshConnection();
      if (!forceRefresh && this.toolCache) return this.toolCache;

      const result = await this.client.listTools();
      const tools = Array.isArray(result.tools) ? result.tools : [];
      this.toolCache = {
        tools,
        discoveredAt: new Date().toISOString()
      };
      this.logger?.info('mcp_tools_listed', {
        correlationId,
        mode: this.mode,
        toolCount: tools.length,
        durationMs: Date.now() - started
      });
      return this.toolCache;
    } catch (error) {
      let failure = sanitizeMcpError(error);
      if (this.mode === 'live' && isAuthenticationError(error)) {
        if (retryAuth) {
          await this.refreshConnection();
          return this.listTools({ forceRefresh: true, correlationId, retryAuth: false });
        }
        failure = safeMcpAuthenticationError();
      }
      this.logger?.warn('mcp_tools_list_failed', {
        correlationId,
        mode: this.mode,
        durationMs: Date.now() - started,
        error: failure?.name || 'McpError'
      });
      throw failure;
    }
  }

  validateArguments(argumentsObject) {
    if (argumentsObject === undefined) return {};
    if (!argumentsObject || typeof argumentsObject !== 'object' || Array.isArray(argumentsObject)) {
      throw Object.assign(new Error('Tool arguments must be a JSON object.'), { status: 400 });
    }
    const bytes = Buffer.byteLength(JSON.stringify(argumentsObject), 'utf8');
    if (bytes > this.maxArgumentsBytes) {
      throw Object.assign(new Error('Tool arguments are too large.'), { status: 413 });
    }
    return argumentsObject;
  }

  async callTool({
    name,
    arguments: argumentsObject = {},
    forceRefresh = false,
    correlationId,
    authRetried = false
  }) {
    if (typeof name !== 'string' || !name.trim()) {
      throw Object.assign(new Error('A tool name is required.'), { status: 400 });
    }
    const toolName = name.trim();
    if (toolName.length > 100) {
      throw Object.assign(new Error('Tool name is too long.'), { status: 400 });
    }
    const safeArguments = this.validateArguments(argumentsObject);
    const started = Date.now();
    try {
      const catalogue = await this.listTools({
        forceRefresh,
        correlationId,
        retryAuth: false
      });
      const advertised = catalogue.tools.some(tool => tool.name === toolName);
      if (!advertised) throw new McpToolUnavailableError(toolName);

      const result = await this.client.callTool({ name: toolName, arguments: safeArguments });
      if (result?.isError) {
        if (isAuthenticationError(result)) {
          throw Object.assign(new Error('Swiggy MCP authentication failed.'), {
            status: 401,
            code: 'SWIGGY_MCP_AUTHENTICATION_FAILED'
          });
        }
        throw Object.assign(new Error('The Swiggy MCP tool returned an error.'), {
          status: 502,
          code: 'MCP_TOOL_ERROR'
        });
      }
      this.logger?.info('mcp_tool_called', {
        correlationId,
        mode: this.mode,
        toolName,
        durationMs: Date.now() - started,
        status: 'ok'
      });

      const structured = result?.structuredContent;
      if (structured && typeof structured === 'object') {
        if (structured.success === false) {
          throw Object.assign(new Error('The Swiggy MCP tool returned an unsuccessful result.'), {
            status: 502,
            code: 'MCP_TOOL_ERROR'
          });
        }
        return structured.data && typeof structured.data === 'object'
          ? structured.data
          : structured;
      }

      return {
        content: Array.isArray(result?.content) ? result.content : []
      };
    } catch (error) {
      if (this.mode === 'live' && isAuthenticationError(error)) {
        if (!authRetried) {
          await this.refreshConnection();
          return this.callTool({
            name: toolName,
            arguments: safeArguments,
            forceRefresh: true,
            correlationId,
            authRetried: true
          });
        }
        error = safeMcpAuthenticationError();
      }
      error = sanitizeMcpError(error);
      if (!['MCP_TOOL_ERROR', 'McpToolUnavailableError'].includes(error?.code || error?.name)) {
        this.logger?.warn('mcp_tool_call_failed', {
          correlationId,
          mode: this.mode,
          toolName,
          durationMs: Date.now() - started,
          error: error?.name || 'McpError'
        });
      }
      throw error;
    }
  }
}
