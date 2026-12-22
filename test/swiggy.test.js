import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { MockMcpTransport } from '../swiggy/MockMcpTransport.js';
import { createRateLimitAwareFetch, SwiggyMcpClient } from '../swiggy/mcpClient.js';
import { SwiggyFoodDiscovery } from '../swiggy/foodDiscovery.js';
import { createSwiggyFoodOrdersRouter } from '../swiggy/foodOrders.js';
import { mockFoodTools } from '../swiggy/mockFoodData.js';
import { getSwiggyConfig } from '../swiggy/config.js';
import { redactValue, createSwiggyLogger } from '../swiggy/logger.js';

let server;
let tempDir;
let dbFile;
let base;
let userToken;

async function freePort() {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'campusbite-swiggy-test-'));
  dbFile = path.join(tempDir, 'db.json');
  await writeFile(dbFile, JSON.stringify({
    students: [], groups: [], orders: [], individualOrders: [], groupOrders: [],
    sessions: [], authSessions: [], favorites: [], connections: []
  }));
  const port = await freePort();
  base = `http://127.0.0.1:${port}/api`;
  server = spawn(process.execPath, ['index.js'], {
    cwd: path.resolve(process.cwd()),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      CAMPUSBITE_DATA_FILE: dbFile,
      SWIGGY_MCP_MODE: 'mock'
    },
    stdio: 'ignore'
  });

  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await fetch(`${base}/health`)).ok) break;
    } catch {}
    await delay(100);
  }

  const register = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Swiggy Test Student',
      email: 'swiggy-test@example.edu',
      password: 'correct horse battery staple'
    })
  });
  assert.equal(register.status, 201);
  userToken = (await register.json()).token;
});

after(async () => {
  server?.kill();
  if (tempDir) await rm(tempDir, { recursive: true });
});

test('mock MCP transport discovers tools at runtime', async () => {
  const client = new SwiggyMcpClient({
    mode: 'mock',
    transportFactory: () => new MockMcpTransport(),
    logger: createSwiggyLogger(),
    maxArgumentsBytes: 32 * 1024
  });
  const catalogue = await client.listTools();
  assert.ok(Array.isArray(catalogue.tools));
  assert.ok(catalogue.tools.every(tool => typeof tool.name === 'string'));
  const expectedTools = [
    'get_addresses',
    'search_restaurants',
    'get_restaurant_menu',
    'search_menu',
    'update_food_cart',
    'get_food_cart',
    'get_food_orders',
    'get_food_order_details',
    'track_food_order',
    'get_food_delivery_status'
  ];
  for (const name of expectedTools) {
    assert.ok(catalogue.tools.some(tool => tool.name === name));
  }
  assert.equal(catalogue.tools.find(tool => tool.name === 'get_addresses').inputSchema.properties.pageSize.maximum, 10);
  assert.ok(catalogue.tools.find(tool => tool.name === 'search_restaurants').inputSchema.required.includes('query'));
  assert.ok(catalogue.tools.find(tool => tool.name === 'get_restaurant_menu').inputSchema.required.includes('restaurantId'));
  assert.ok(catalogue.tools.find(tool => tool.name === 'search_menu').inputSchema.required.includes('query'));
  assert.ok(catalogue.tools.find(tool => tool.name === 'update_food_cart').inputSchema.required.includes('cartItems'));
  assert.ok(catalogue.tools.find(tool => tool.name === 'get_food_cart').inputSchema.required.includes('addressId'));
  assert.ok(catalogue.tools.find(tool => tool.name === 'get_food_orders').inputSchema.required.includes('addressId'));
  assert.ok(catalogue.tools.find(tool => tool.name === 'get_food_order_details').inputSchema.required.includes('orderId'));
  assert.ok(catalogue.tools.find(tool => tool.name === 'track_food_order').inputSchema.properties.orderId);
  assert.ok(catalogue.tools.find(tool => tool.name === 'get_food_delivery_status').inputSchema.required.includes('orderId'));
  await client.disconnect();
});

test('mock MCP tools/call only uses a tool from the runtime catalogue', async () => {
  const client = new SwiggyMcpClient({
    mode: 'mock',
    transportFactory: () => new MockMcpTransport(),
    logger: createSwiggyLogger()
  });
  const result = await client.callTool({
    name: 'search_restaurants',
    arguments: { query: 'popular restaurants' }
  });
  assert.ok(Array.isArray(result.restaurants));
  await assert.rejects(
    client.callTool({ name: 'tool_not_advertised', arguments: {} }),
    error => error.status === 404
  );
  await client.disconnect();
});

test('mock address retrieval supports empty lists and requires runtime-advertised get_addresses', async () => {
  const emptyDiscovery = new SwiggyFoodDiscovery({
    config: getSwiggyConfig({ SWIGGY_MCP_MODE: 'mock' }),
    transportFactory: () => new MockMcpTransport({ addresses: [] }),
    logger: createSwiggyLogger()
  });
  const empty = await emptyDiscovery.getAddresses('student-empty');
  assert.deepEqual(empty.addresses, []);
  assert.deepEqual(empty.pagination, {
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 0,
    hasMore: false
  });
  await emptyDiscovery.getClient('student-empty').disconnect();

  const noAddressTool = new SwiggyFoodDiscovery({
    config: getSwiggyConfig({ SWIGGY_MCP_MODE: 'mock' }),
    transportFactory: () => new MockMcpTransport({
      tools: mockFoodTools.filter(tool => tool.name !== 'get_addresses')
    }),
    logger: createSwiggyLogger()
  });
  await assert.rejects(
    noAddressTool.getAddresses('student-without-address-tool'),
    error => error.status === 501 && error.code === 'SWIGGY_ADDRESS_TOOL_UNAVAILABLE'
  );
  await noAddressTool.getClient('student-without-address-tool').disconnect();
});

test('Swiggy addresses use the selected student-owned address for live read-only tools', async () => {
  const config = getSwiggyConfig({
    SWIGGY_MCP_MODE: 'live',
    SWIGGY_OAUTH_ENABLED: 'true',
    SWIGGY_OAUTH_APPROVED: 'true',
    SWIGGY_OAUTH_REDIRECT_URI: 'https://campusbite.example/api/swiggy/oauth/callback',
    SWIGGY_TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64')
  });
  const address = {
    id: 'owned-address-a',
    addressLine: 'Room 12, Sample Hostel, North Campus',
    phoneNumber: '0000000000',
    addressCategory: 'Home'
  };
  const db = {
    swiggyAddressSelections: [{ studentId: 'student-a', addressId: address.id }]
  };
  const calls = [];
  const discovery = new SwiggyFoodDiscovery({
    config,
    inspectDb: callback => callback(db),
    transact: callback => callback(db),
    oauthService: {
      getAccessToken: async studentId => `token-for-${studentId}`
    },
    liveTransportFactory: (_studentId, _url, options) => {
      const transport = new MockMcpTransport({ addresses: [address] });
      const send = transport.send.bind(transport);
      transport.send = async message => {
        if (message.method === 'tools/call') {
          calls.push({
            name: message.params?.name,
            arguments: message.params?.arguments
          });
        }
        await send(message);
      };
      assert.match(options.requestInit.headers.Authorization, /^Bearer token-for-/);
      return transport;
    },
    logger: createSwiggyLogger()
  });

  await discovery.searchRestaurants('student-a', {
    query: 'biryani',
    addressId: 'another-students-address',
    latitude: 1,
    longitude: 2
  });
  await discovery.getRestaurantMenu('student-a', 'mock-rest-spice');
  await discovery.searchDishes('student-a', { query: 'biryani' });
  await discovery.getFoodOrders('student-a');
  const restaurantCall = calls.find(call => call.name === 'search_restaurants');
  const menuCall = calls.find(call => call.name === 'get_restaurant_menu');
  const dishCall = calls.find(call => call.name === 'search_menu');
  const ordersCall = calls.find(call => call.name === 'get_food_orders');
  assert.equal(restaurantCall.arguments.addressId, address.id);
  assert.equal('latitude' in restaurantCall.arguments, false);
  assert.equal('longitude' in restaurantCall.arguments, false);
  assert.equal(menuCall.arguments.addressId, address.id);
  assert.equal(dishCall.arguments.addressId, address.id);
  assert.equal(ordersCall.arguments.addressId, address.id);
  await discovery.getClient('student-a').disconnect();
});

test('live address retrieval fails closed for missing or revoked OAuth credentials', async () => {
  const config = getSwiggyConfig({
    SWIGGY_MCP_MODE: 'live',
    SWIGGY_OAUTH_ENABLED: 'true',
    SWIGGY_OAUTH_APPROVED: 'true',
    SWIGGY_OAUTH_REDIRECT_URI: 'https://campusbite.example/api/swiggy/oauth/callback',
    SWIGGY_TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64')
  });
  for (const authError of [
    Object.assign(new Error('No Swiggy account is connected.'), {
      status: 404,
      code: 'SWIGGY_NOT_CONNECTED'
    }),
    Object.assign(new Error('Reconnect the Swiggy account.'), {
      status: 401,
      code: 'SWIGGY_OAUTH_REAUTH_REQUIRED'
    })
  ]) {
    const discovery = new SwiggyFoodDiscovery({
      config,
      oauthService: {
        getAccessToken: async () => { throw authError; }
      },
      logger: createSwiggyLogger()
    });
    await assert.rejects(
      discovery.getAddresses('student-without-valid-connection'),
      error => error.code === authError.code && error.status === authError.status
    );
    await discovery.getClient('student-without-valid-connection').disconnect();
  }
});

test('live read-only discovery fails closed without a selected address or a supported address schema', async () => {
  const config = getSwiggyConfig({
    SWIGGY_MCP_MODE: 'live',
    SWIGGY_OAUTH_ENABLED: 'true',
    SWIGGY_OAUTH_APPROVED: 'true',
    SWIGGY_OAUTH_REDIRECT_URI: 'https://campusbite.example/api/swiggy/oauth/callback',
    SWIGGY_TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64')
  });
  const missingSelection = new SwiggyFoodDiscovery({
    config,
    inspectDb: callback => callback({ swiggyAddressSelections: [] }),
    oauthService: { getAccessToken: async () => 'test-only-access-token' },
    liveTransportFactory: () => new MockMcpTransport(),
    logger: createSwiggyLogger()
  });
  await assert.rejects(
    missingSelection.searchRestaurants('student-without-selected-address', { query: 'biryani' }),
    error => error.status === 409 && error.code === 'SWIGGY_ADDRESS_SELECTION_REQUIRED'
  );
  await missingSelection.getClient('student-without-selected-address').disconnect();

  const unsupportedTools = mockFoodTools.map(tool => tool.name === 'search_restaurants'
    ? {
        ...tool,
        inputSchema: {
          type: 'object',
          required: ['query', 'latitude', 'longitude'],
          properties: {
            query: { type: 'string' },
            latitude: { type: 'number' },
            longitude: { type: 'number' }
          }
        }
      }
    : tool
  );
  const unsupportedSchema = new SwiggyFoodDiscovery({
    config,
    oauthService: { getAccessToken: async () => 'test-only-access-token' },
    liveTransportFactory: () => new MockMcpTransport({ tools: unsupportedTools }),
    logger: createSwiggyLogger()
  });
  await assert.rejects(
    unsupportedSchema.searchRestaurants('student-with-unsupported-schema', { query: 'biryani' }),
    error => error.status === 503 && error.code === 'SWIGGY_ADDRESS_LOCATION_UNSUPPORTED'
  );
  await unsupportedSchema.getClient('student-with-unsupported-schema').disconnect();
});

test('live MCP transport sends the authenticated student token and retries MCP auth once', async () => {
  const authorizationHeaders = [];
  const logEntries = [];
  let token = 'student-a-access-token';
  let refreshCount = 0;
  const logger = {
    info: (event, fields) => logEntries.push({ event, fields }),
    warn: (event, fields) => logEntries.push({ event, fields })
  };
  const liveTransportFactory = (_url, options) => {
    const authorization = options.requestInit.headers.Authorization;
    authorizationHeaders.push(authorization);
    const transport = new MockMcpTransport();
    const send = transport.send.bind(transport);
    transport.send = async message => {
      if (authorizationHeaders.length === 1 && message.method === 'tools/list') {
        queueMicrotask(() => transport.onmessage?.({
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32001, message: 'Unauthorized' }
        }));
        return;
      }
      await send(message);
    };
    return transport;
  };
  const client = new SwiggyMcpClient({
    mode: 'live',
    liveUrl: 'https://mcp.swiggy.com/food',
    accessTokenProvider: async ({ forceRefresh }) => {
      if (forceRefresh) {
        refreshCount++;
        token = 'student-a-rotated-access-token';
      }
      return token;
    },
    liveTransportFactory,
    logger
  });
  const result = await client.callTool({
    name: 'search_restaurants',
    arguments: { query: 'popular restaurants' }
  });
  assert.ok(Array.isArray(result.restaurants));
  assert.deepEqual(authorizationHeaders, [
    'Bearer student-a-access-token',
    'Bearer student-a-rotated-access-token'
  ]);
  assert.equal(refreshCount, 1);
  assert.equal(JSON.stringify(result).includes('student-a-'), false);
  assert.equal(JSON.stringify(logEntries).includes('student-a-'), false);
  await client.disconnect();
});

test('live MCP HTTP 401 refreshes the student token before retrying', async () => {
  const authorizationHeaders = [];
  let token = 'expired-student-token';
  const client = new SwiggyMcpClient({
    mode: 'live',
    liveUrl: 'https://mcp.swiggy.com/food',
    accessTokenProvider: async ({ forceRefresh }) => {
      if (forceRefresh) token = 'refreshed-student-token';
      return token;
    },
    liveTransportFactory: (_url, options) => {
      authorizationHeaders.push(options.requestInit.headers.Authorization);
      const transport = new MockMcpTransport();
      const send = transport.send.bind(transport);
      transport.send = async message => {
        if (authorizationHeaders.length === 1 && message.method === 'tools/list') {
          throw Object.assign(new Error('Unauthorized'), { status: 401 });
        }
        await send(message);
      };
      return transport;
    },
    logger: createSwiggyLogger()
  });

  const result = await client.callTool({
    name: 'search_restaurants',
    arguments: { query: 'popular restaurants' }
  });
  assert.ok(Array.isArray(result.restaurants));
  assert.deepEqual(authorizationHeaders, [
    'Bearer expired-student-token',
    'Bearer refreshed-student-token'
  ]);
  await client.disconnect();
});

test('live MCP HTTP 429 honors delay-seconds and HTTP-date Retry-After values', async () => {
  const now = Date.parse('2025-01-01T00:00:00.000Z');
  const readOnlyRequest = {
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'search_restaurants', arguments: { query: 'biryani' } }
    })
  };

  for (const { retryAfter, expectedDelay } of [
    { retryAfter: '2', expectedDelay: 2000 },
    { retryAfter: new Date(now + 4000).toUTCString(), expectedDelay: 4000 }
  ]) {
    const waits = [];
    let attempts = 0;
    const rateLimitedFetch = createRateLimitAwareFetch({
      fetchImpl: async () => {
        attempts++;
        return attempts === 1
          ? new Response('rate limited', { status: 429, headers: { 'Retry-After': retryAfter } })
          : new Response('ok', { status: 200 });
      },
      sleep: async milliseconds => { waits.push(milliseconds); },
      now: () => now
    });

    const response = await rateLimitedFetch('https://mcp.swiggy.com/food', readOnlyRequest);
    assert.equal(response.status, 200);
    assert.equal(attempts, 2);
    assert.deepEqual(waits, [expectedDelay]);
  }
});

test('live MCP HTTP 429 does not retry missing or invalid Retry-After values', async () => {
  const invalidHeaders = [undefined, '', 'not-a-date', '1.5', '-1'];
  for (const retryAfter of invalidHeaders) {
    let attempts = 0;
    const rateLimitedFetch = createRateLimitAwareFetch({
      fetchImpl: async () => {
        attempts++;
        return new Response('rate limited', {
          status: 429,
          headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter }
        });
      },
      sleep: async () => assert.fail('invalid Retry-After must not sleep')
    });

    const response = await rateLimitedFetch('https://mcp.swiggy.com/food', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    assert.equal(response.status, 429);
    assert.equal(attempts, 1);
  }
});

test('live MCP HTTP 429 refuses waits beyond the safe maximum and exhausts after one retry', async () => {
  const request = {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  };
  let longWaitAttempts = 0;
  const longWaitFetch = createRateLimitAwareFetch({
    fetchImpl: async () => {
      longWaitAttempts++;
      return new Response('rate limited', {
        status: 429,
        headers: { 'Retry-After': '6' }
      });
    },
    sleep: async () => assert.fail('wait longer than the safe maximum must not sleep')
  });
  assert.equal((await longWaitFetch('https://mcp.swiggy.com/food', request)).status, 429);
  assert.equal(longWaitAttempts, 1);

  let exhaustedAttempts = 0;
  const exhaustedWaits = [];
  const exhaustedFetch = createRateLimitAwareFetch({
    fetchImpl: async () => {
      exhaustedAttempts++;
      return new Response('rate limited', {
        status: 429,
        headers: { 'Retry-After': '1' }
      });
    },
    sleep: async milliseconds => { exhaustedWaits.push(milliseconds); }
  });
  assert.equal((await exhaustedFetch('https://mcp.swiggy.com/food', request)).status, 429);
  assert.equal(exhaustedAttempts, 2);
  assert.deepEqual(exhaustedWaits, [1000]);
});

test('live MCP rate-limit retry skips non-retryable HTTP errors and transaction tools', async () => {
  const requestFor = name => ({
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: {} }
    })
  });
  for (const { status, toolName } of [
    { status: 503, toolName: 'search_restaurants' },
    { status: 429, toolName: 'update_food_cart' },
    { status: 429, toolName: 'place_food_order' }
  ]) {
    let attempts = 0;
    const rateLimitedFetch = createRateLimitAwareFetch({
      fetchImpl: async () => {
        attempts++;
        return new Response('upstream response', {
          status,
          headers: status === 429 ? { 'Retry-After': '0' } : {}
        });
      },
      sleep: async () => assert.fail('request must not be retried')
    });
    const response = await rateLimitedFetch(
      'https://mcp.swiggy.com/food',
      requestFor(toolName)
    );
    assert.equal(response.status, status);
    assert.equal(attempts, 1);
  }
});

test('Streamable HTTP transport retries a read-only tool after a bounded 429 delay', async () => {
  const requests = [];
  const waits = [];
  let toolCallAttempts = 0;
  const client = new SwiggyMcpClient({
    mode: 'live',
    liveUrl: 'https://mcp.swiggy.com/food',
    accessTokenProvider: async () => 'student-scoped-test-token',
    fetchImpl: async (_url, init) => {
      if (init.method === 'GET') return new Response(null, { status: 405 });
      if (init.method === 'DELETE') return new Response(null, { status: 405 });
      const request = JSON.parse(init.body);
      requests.push(request.method);
      if (request.method === 'initialize') {
        return new Response(JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          result: {
            protocolVersion: '2025-11-25',
            capabilities: { tools: {} },
            serverInfo: { name: 'test-mcp', version: '1.0.0' }
          }
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (request.method === 'notifications/initialized') {
        return new Response(null, { status: 202 });
      }
      if (request.method === 'tools/list') {
        return new Response(JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          result: {
            tools: [{
              name: 'search_restaurants',
              inputSchema: {
                type: 'object',
                required: ['query'],
                properties: { query: { type: 'string' } }
              }
            }]
          }
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (request.method === 'tools/call') {
        toolCallAttempts++;
        if (toolCallAttempts === 1) {
          return new Response('rate limited', {
            status: 429,
            headers: { 'Retry-After': '1' }
          });
        }
        return new Response(JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          result: {
            content: [{ type: 'text', text: 'ok' }],
            structuredContent: { success: true, data: { restaurants: [] } }
          }
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      assert.fail(`Unexpected MCP method ${request.method}`);
    },
    sleep: async milliseconds => { waits.push(milliseconds); }
  });

  const result = await client.callTool({
    name: 'search_restaurants',
    arguments: { query: 'biryani' }
  });
  assert.deepEqual(result.restaurants, []);
  assert.equal(toolCallAttempts, 2);
  assert.deepEqual(waits, [1000]);
  assert.equal(requests.filter(method => method === 'tools/list').length, 1);
  await client.disconnect();
});

test('rate-limit errors are sanitized when surfaced through the MCP client', async () => {
  const logEntries = [];
  const client = new SwiggyMcpClient({
    mode: 'live',
    liveUrl: 'https://mcp.swiggy.com/food',
    accessTokenProvider: async () => 'private-token',
    liveTransportFactory: () => {
      const transport = new MockMcpTransport();
      const send = transport.send.bind(transport);
      transport.send = async message => {
        if (message.method === 'tools/list') {
          throw Object.assign(new Error('429 private-token response body'), { status: 429 });
        }
        await send(message);
      };
      return transport;
    },
    logger: {
      info: (event, fields) => logEntries.push({ event, fields }),
      warn: (event, fields) => logEntries.push({ event, fields })
    }
  });
  await assert.rejects(
    client.callTool({ name: 'search_restaurants', arguments: { query: 'biryani' } }),
    error => error.status === 429 &&
      error.code === 'SWIGGY_MCP_RATE_LIMITED' &&
      error.message === 'Swiggy MCP rate limit reached. Retry later.'
  );
  assert.equal(JSON.stringify(logEntries).includes('private-token'), false);
  await client.disconnect();
});

test('repeated live MCP authentication failures are sanitized and never logged', async () => {
  const logEntries = [];
  let token = 'private-student-token';
  const client = new SwiggyMcpClient({
    mode: 'live',
    liveUrl: 'https://mcp.swiggy.com/food',
    accessTokenProvider: async ({ forceRefresh }) => {
      if (forceRefresh) token = 'rotated-private-student-token';
      return token;
    },
    liveTransportFactory: () => {
      const transport = new MockMcpTransport();
      const send = transport.send.bind(transport);
      transport.send = async message => {
        if (message.method === 'tools/list') {
          throw Object.assign(
            new Error(`Unauthorized ${token}`),
            { status: 401 }
          );
        }
        await send(message);
      };
      return transport;
    },
    logger: {
      info: (event, fields) => logEntries.push({ event, fields }),
      warn: (event, fields) => logEntries.push({ event, fields })
    }
  });

  await assert.rejects(
    client.callTool({ name: 'search_restaurants', arguments: { query: 'biryani' } }),
    error => error.status === 401 &&
      error.code === 'SWIGGY_MCP_AUTHENTICATION_FAILED' &&
      error.message === 'Swiggy MCP authentication failed.'
  );
  assert.equal(JSON.stringify(logEntries).includes('private-student-token'), false);
  assert.equal(JSON.stringify(logEntries).includes('rotated-private-student-token'), false);
  await client.disconnect();
});

test('live MCP upstream errors are sanitized before returning or logging', async () => {
  const logEntries = [];
  const privateToken = 'private-token-in-upstream-error';
  const client = new SwiggyMcpClient({
    mode: 'live',
    liveUrl: 'https://mcp.swiggy.com/food',
    accessTokenProvider: async () => privateToken,
    liveTransportFactory: () => {
      const transport = new MockMcpTransport();
      const send = transport.send.bind(transport);
      transport.send = async message => {
        if (message.method === 'tools/list') {
          throw new Error(`Upstream request failed with ${privateToken}`);
        }
        await send(message);
      };
      return transport;
    },
    logger: {
      info: (event, fields) => logEntries.push({ event, fields }),
      warn: (event, fields) => logEntries.push({ event, fields })
    }
  });

  await assert.rejects(
    client.callTool({ name: 'search_restaurants', arguments: { query: 'biryani' } }),
    error => error.status === 502 &&
      error.code === 'SWIGGY_MCP_REQUEST_FAILED' &&
      error.message === 'Swiggy MCP request failed.'
  );
  assert.equal(JSON.stringify(logEntries).includes(privateToken), false);
  await client.disconnect();
});

test('restaurant discovery fails closed when configured for live mode', async () => {
  const discovery = new SwiggyFoodDiscovery({
    config: getSwiggyConfig({ SWIGGY_MCP_MODE: 'live' }),
    logger: createSwiggyLogger()
  });
  await assert.rejects(
    discovery.searchRestaurants('student-id', { query: 'biryani' }),
    error => error.status === 503 && error.code === 'SWIGGY_OAUTH_UNAVAILABLE'
  );
});

test('food discovery binds MCP authentication to the requesting student', async () => {
  const config = getSwiggyConfig({
    SWIGGY_MCP_MODE: 'live',
    SWIGGY_OAUTH_ENABLED: 'true',
    SWIGGY_OAUTH_APPROVED: 'true',
    SWIGGY_OAUTH_REDIRECT_URI: 'https://campusbite.example/api/swiggy/oauth/callback',
    SWIGGY_TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64')
  });
  const students = [];
  const authContexts = [];
  const db = {
    swiggyAddressSelections: [
      { studentId: 'student-a', addressId: 'address-student-a' },
      { studentId: 'student-b', addressId: 'address-student-b' }
    ]
  };
  const discovery = new SwiggyFoodDiscovery({
    config,
    inspectDb: callback => callback(db),
    transact: callback => callback(db),
    oauthService: {
      getAccessToken: async studentId => {
        students.push(studentId);
        return `access-for-${studentId}`;
      }
    },
    liveTransportFactory: (studentId, _url, options) => {
      authContexts.push({
        studentId,
        authorization: options.requestInit.headers.Authorization
      });
      return new MockMcpTransport({
        addresses: [{
          id: `address-${studentId}`,
          addressLine: 'Student-owned test address'
        }]
      });
    },
    logger: createSwiggyLogger()
  });

  await discovery.searchRestaurants('student-a', { query: 'biryani' });
  await discovery.searchRestaurants('student-b', { query: 'biryani' });
  assert.deepEqual([...new Set(students)], ['student-a', 'student-b']);
  assert.ok(authContexts.length >= 2);
  assert.ok(authContexts.every(context =>
    context.authorization === `Bearer access-for-${context.studentId}`
  ));
  await assert.rejects(
    discovery.updateFoodCart('student-a', { restaurantId: 'restaurant-a', cartItems: [] }),
    error => error.status === 503 && error.code === 'SWIGGY_LIVE_OPERATION_NOT_ENABLED'
  );
  await Promise.all([
    discovery.getClient('student-a').disconnect(),
    discovery.getClient('student-b').disconnect()
  ]);
});

test('Swiggy order adapter skips order tools absent from runtime tools/list', async () => {
  const discovery = new SwiggyFoodDiscovery({
    config: getSwiggyConfig({ SWIGGY_MCP_MODE: 'mock' }),
    logger: createSwiggyLogger(),
    transportFactory: () => new MockMcpTransport({
      tools: mockFoodTools.filter(tool => tool.name !== 'get_food_orders')
    })
  });
  const result = await discovery.getFoodOrders('student-without-order-tool');
  assert.deepEqual(result, { available: false });
  await discovery.getClient('student-without-order-tool').disconnect();
});

test('tool arguments are validated and size-bounded', async () => {
  const client = new SwiggyMcpClient({
    mode: 'mock',
    transportFactory: () => new MockMcpTransport(),
    logger: createSwiggyLogger(),
    maxArgumentsBytes: 32
  });
  assert.throws(
    () => client.validateArguments(['not', 'an', 'object']),
    error => error.status === 400
  );
  assert.throws(
    () => client.validateArguments({ text: 'this payload is much larger than thirty-two bytes' }),
    error => error.status === 413
  );
});

test('logging redacts credentials and access patterns', () => {
  const redacted = redactValue({
    authorization: 'Bearer secret',
    access_token: 'secret',
    refresh_token: 'secret',
    swiggySessionId: 'opaque-session',
    nested: { password: 'secret', name: 'visible-name' }
  });
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.access_token, '[REDACTED]');
  assert.equal(redacted.refresh_token, '[REDACTED]');
  assert.equal(redacted.nested.password, '[REDACTED]');
  assert.equal(redacted.nested.name, 'visible-name');
});

test('Swiggy status and runtime tool routes require CampusBite auth', async () => {
  const unauthenticatedStatus = await fetch(`${base}/swiggy/status`);
  assert.equal(unauthenticatedStatus.status, 401);

  const status = await fetch(`${base}/swiggy/status`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.mode, 'mock');
  assert.equal(statusBody.liveOrderingEnabled, false);

  const unauthenticatedOAuthStatus = await fetch(`${base}/swiggy/oauth/status`);
  assert.equal(unauthenticatedOAuthStatus.status, 401);

  const oauthStatus = await fetch(`${base}/swiggy/oauth/status`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(oauthStatus.status, 200);
  assert.deepEqual(await oauthStatus.json(), { available: false, connected: false });

  const unavailableConnect = await fetch(`${base}/swiggy/oauth/connect`, {
    method: 'POST',
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(unavailableConnect.status, 503);
  assert.equal(JSON.stringify(await unavailableConnect.json()).includes('token'), false);

  const tools = await fetch(`${base}/swiggy/tools`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(tools.status, 200);
  const toolsBody = await tools.json();
  assert.equal(toolsBody.mode, 'mock');
  assert.ok(toolsBody.tools.length > 0);

  const restaurants = await fetch(`${base}/restaurants`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(restaurants.status, 200);
  assert.equal(restaurants.headers.get('x-campusbite-food-mode'), 'mock');
  const restaurantList = await restaurants.json();
  assert.ok(restaurantList.length > 0);
  assert.equal(restaurantList[0].availabilityStatus, 'OPEN');
  assert.equal(restaurantList[0].id.startsWith('mock-'), true);

  const restaurantSearch = await fetch(`${base}/restaurants?q=biryani`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(restaurantSearch.status, 200);
  const restaurantSearchBody = await restaurantSearch.json();
  assert.equal(restaurantSearchBody.length, 1);
  assert.equal(restaurantSearchBody[0].id, 'mock-rest-spice');

  const restaurantDetails = await fetch(`${base}/restaurants/mock-rest-spice`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(restaurantDetails.status, 200);
  const details = await restaurantDetails.json();
  assert.equal(details.restaurant.id, 'mock-rest-spice');
  assert.ok(Array.isArray(details.categories));
  assert.equal(typeof details.restaurant.avgRating, 'number');

  const firstMenuPage = await fetch(`${base}/menu?restaurantId=mock-rest-spice&pageSize=1`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(firstMenuPage.status, 200);
  assert.equal(firstMenuPage.headers.get('x-campusbite-food-mode'), 'mock');
  const firstMenuBody = await firstMenuPage.json();
  assert.equal(firstMenuBody.restaurant.id, 'mock-rest-spice');
  assert.equal(firstMenuBody.hasMore, true);
  assert.ok(firstMenuBody.categories[0].items[0].id.startsWith('mock-'));

  const secondMenuPage = await fetch(`${base}/restaurants/mock-rest-spice/menu?page=2&pageSize=1`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(secondMenuPage.status, 200);
  const secondMenuBody = await secondMenuPage.json();
  assert.equal(secondMenuBody.page, 2);
  assert.equal(secondMenuBody.categories.length, 1);

  const invalidLocation = await fetch(`${base}/restaurants/mock-rest-spice?latitude=12.5`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(invalidLocation.status, 400);

  const dishSearch = await fetch(`${base}/menu?query=biryani`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(dishSearch.status, 200);
  const dishSearchBody = await dishSearch.json();
  assert.ok(dishSearchBody.items.some(item => item.name === 'Chicken Dum Biryani'));
  assert.equal(dishSearchBody.items[0].restaurant_id, 'mock-rest-spice');

  const call = await fetch(`${base}/swiggy/tools/call`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${userToken}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ name: 'search_restaurants', arguments: { query: 'popular restaurants' } })
  });
  assert.equal(call.status, 200);
  const callBody = await call.json();
  assert.equal(callBody.success, true);
  assert.ok(Array.isArray(callBody.data.restaurants));
});

test('Swiggy address routes are authenticated, paginated, private, and store only selection references', async () => {
  const unauthenticated = await fetch(`${base}/swiggy/addresses`);
  assert.equal(unauthenticated.status, 401);

  const listResponse = await fetch(`${base}/swiggy/addresses`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(listResponse.status, 200);
  const list = await listResponse.json();
  assert.equal(list.provider, 'swiggy');
  assert.equal(list.mode, 'mock');
  assert.equal(list.illustrative, true);
  assert.equal(list.addresses.length, 2);
  assert.ok(list.addresses.every(address => typeof address.id === 'string'));
  assert.ok(list.addresses.every(address => typeof address.addressLine === 'string'));
  assert.equal('phoneNumber' in list.addresses[0], false);
  assert.equal(list.selectedAddress, null);

  const firstAddressPage = await fetch(`${base}/swiggy/addresses?page=1&pageSize=1`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  const firstAddressPageBody = await firstAddressPage.json();
  assert.equal(firstAddressPageBody.addresses.length, 1);
  assert.equal(firstAddressPageBody.pagination.hasMore, true);
  const secondAddressPage = await fetch(`${base}/swiggy/addresses?page=2&pageSize=1`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  const secondAddressPageBody = await secondAddressPage.json();
  assert.equal(secondAddressPageBody.addresses.length, 1);
  assert.notEqual(firstAddressPageBody.addresses[0].id, secondAddressPageBody.addresses[0].id);

  const invalidPageSize = await fetch(`${base}/swiggy/addresses?pageSize=11`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(invalidPageSize.status, 400);

  const invalidSelection = await fetch(`${base}/swiggy/addresses/selected`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${userToken}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ addressId: 'not-owned', studentId: 'someone-else' })
  });
  assert.equal(invalidSelection.status, 400);

  const selectedResponse = await fetch(`${base}/swiggy/addresses/selected`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${userToken}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ addressId: list.addresses[0].id })
  });
  assert.equal(selectedResponse.status, 200);
  const selected = await selectedResponse.json();
  assert.equal(selected.selectedAddress.id, list.addresses[0].id);
  assert.equal('phoneNumber' in selected.selectedAddress, false);
  const storedDatabase = JSON.parse(await readFile(dbFile, 'utf8'));
  const storedSelection = storedDatabase.swiggyAddressSelections.find(
    selection => selection.addressId === list.addresses[0].id
  );
  assert.deepEqual(Object.keys(storedSelection).sort(), ['addressId', 'studentId']);

  const registered = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Another Swiggy Student',
      email: 'address-student-test@example.edu',
      password: 'correct horse battery staple'
    })
  });
  assert.equal(registered.status, 201);
  const secondStudentToken = (await registered.json()).token;

  const secondStudentAddresses = await fetch(`${base}/swiggy/addresses`, {
    headers: { authorization: `Bearer ${secondStudentToken}` }
  });
  const secondStudentList = await secondStudentAddresses.json();
  assert.ok(secondStudentList.addresses.every(address =>
    !list.addresses.some(firstStudentAddress => firstStudentAddress.id === address.id)
  ));
  assert.equal(secondStudentList.selectedAddress, null);

  const crossStudentSelection = await fetch(`${base}/swiggy/addresses/selected`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${secondStudentToken}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ addressId: list.addresses[0].id })
  });
  assert.equal(crossStudentSelection.status, 404);
  assert.equal((await crossStudentSelection.json()).code, 'SWIGGY_ADDRESS_NOT_FOUND');

  const cleared = await fetch(`${base}/swiggy/addresses/selected`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).selectedAddress, null);
});

test('Swiggy mock orders keep history, details and tracking scoped to the signed-in student', async () => {
  const unauthenticated = await fetch(`${base}/swiggy/orders`);
  assert.equal(unauthenticated.status, 401);

  const historyResponse = await fetch(`${base}/swiggy/orders`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(historyResponse.status, 200);
  const history = await historyResponse.json();
  assert.equal(history.provider, 'swiggy');
  assert.equal(history.mode, 'mock');
  assert.equal(history.illustrative, true);
  assert.ok(history.statusMessage.includes('Illustrative mock'));
  assert.equal(history.orders.length, 2);

  const activeHistoryResponse = await fetch(
    `${base}/swiggy/orders?activeOnly=true&orderCount=15`,
    { headers: { authorization: `Bearer ${userToken}` } }
  );
  assert.equal(activeHistoryResponse.status, 200);
  const activeHistory = await activeHistoryResponse.json();
  assert.equal(activeHistory.orders.length, 1);
  assert.equal(activeHistory.orders[0].isActiveOrder, true);
  const invalidHistoryQuery = await fetch(`${base}/swiggy/orders?activeOnly=1`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(invalidHistoryQuery.status, 400);

  const active = history.orders.find(order => order.isActiveOrder);
  const delivered = history.orders.find(order => !order.isActiveOrder);
  assert.ok(active);
  assert.ok(delivered);
  assert.equal(active.orderStatus, 'On the way');
  assert.equal(delivered.orderStatus, 'Delivered');
  assert.equal(typeof active.orderId, 'string');

  const detailResponse = await fetch(`${base}/swiggy/orders/${encodeURIComponent(active.orderId)}`, {
    headers: { authorization: `Bearer ${userToken}` }
  });
  assert.equal(detailResponse.status, 200);
  const detailBody = await detailResponse.json();
  assert.equal(detailBody.order.orderId, active.orderId);
  assert.equal(detailBody.order.restaurant.name, active.restaurantName);
  assert.equal(detailBody.order.orderStatus, active.orderStatus);
  assert.equal(detailBody.order.orderTotal, 408);
  assert.equal(detailBody.order.items[0].name, 'Paneer Pulao Bowl');
  assert.equal('delivery_address' in detailBody.order, false);
  assert.equal('customer_id' in detailBody.order, false);
  assert.equal('payment_method' in detailBody.order, false);

  const trackingResponse = await fetch(
    `${base}/swiggy/orders/${encodeURIComponent(active.orderId)}/tracking`,
    { headers: { authorization: `Bearer ${userToken}` } }
  );
  assert.equal(trackingResponse.status, 200);
  const tracking = await trackingResponse.json();
  assert.equal(tracking.provider, 'swiggy');
  assert.equal(tracking.illustrative, true);
  assert.equal(tracking.tracking.orderId, active.orderId);
  assert.equal(tracking.tracking.orderStatus, active.orderStatus);
  assert.equal(tracking.deliveryStatus.orderId, active.orderId);
  assert.equal(tracking.deliveryStatus.statusText, active.orderDeliveryStatus);

  const inactiveTracking = await fetch(
    `${base}/swiggy/orders/${encodeURIComponent(delivered.orderId)}/tracking`,
    { headers: { authorization: `Bearer ${userToken}` } }
  );
  assert.equal(inactiveTracking.status, 409);

  const secondStudent = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Another Swiggy Test Student',
      email: 'another-swiggy-test@example.edu',
      password: 'correct horse battery staple'
    })
  });
  assert.equal(secondStudent.status, 201);
  const secondToken = (await secondStudent.json()).token;
  const secondHistoryResponse = await fetch(`${base}/swiggy/orders`, {
    headers: { authorization: `Bearer ${secondToken}` }
  });
  assert.equal(secondHistoryResponse.status, 200);
  const secondHistory = await secondHistoryResponse.json();
  assert.notEqual(secondHistory.orders[0].orderId, history.orders[0].orderId);

  const privateDetails = await fetch(`${base}/swiggy/orders/${encodeURIComponent(active.orderId)}`, {
    headers: { authorization: `Bearer ${secondToken}` }
  });
  assert.equal(privateDetails.status, 404);
  const privateTracking = await fetch(
    `${base}/swiggy/orders/${encodeURIComponent(active.orderId)}/tracking`,
    { headers: { authorization: `Bearer ${secondToken}` } }
  );
  assert.equal(privateTracking.status, 404);
});

async function withFoodOrdersRouter({ config, foodDiscovery, oauthService }, callback) {
  const app = express();
  app.use((req, res, next) => {
    req.user = { id: 'router-test-student' };
    next();
  });
  app.use('/orders', createSwiggyFoodOrdersRouter({
    config,
    foodDiscovery,
    oauthService,
    logger: createSwiggyLogger()
  }));
  const localServer = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const localBase = `http://127.0.0.1:${localServer.address().port}/orders`;
  try {
    await callback(localBase);
  } finally {
    await new Promise((resolve, reject) => {
      localServer.close(error => error ? reject(error) : resolve());
    });
  }
}

test('Swiggy order history reports empty and unadvertised-tool states without fallback data', async () => {
  await withFoodOrdersRouter({
    config: { mode: 'mock' },
    foodDiscovery: {
      getFoodOrders: async () => ({
        available: true,
        data: { orders: [], statusMessage: 'No orders returned by the mock tool.' }
      })
    }
  }, async localBase => {
    const empty = await fetch(localBase);
    assert.equal(empty.status, 200);
    const body = await empty.json();
    assert.deepEqual(body.orders, []);
    assert.equal(body.statusMessage, 'No orders returned by the mock tool.');
  });

  await withFoodOrdersRouter({
    config: { mode: 'mock' },
    foodDiscovery: {
      getFoodOrders: async () => ({ available: false })
    }
  }, async localBase => {
    const missingTool = await fetch(localBase);
    assert.equal(missingTool.status, 501);
    assert.equal((await missingTool.json()).code, 'SWIGGY_ORDER_TOOL_UNAVAILABLE');
  });

  let deliveryStatusCalls = 0;
  await withFoodOrdersRouter({
    config: { mode: 'mock' },
    foodDiscovery: {
      getFoodOrders: async () => ({
        available: true,
        data: { orders: [{ orderId: 'mock-active-order', isActiveOrder: true }] }
      }),
      trackFoodOrder: async () => ({
        available: true,
        data: {
          orders: [{ orderId: 'mock-active-order', orderStatus: 'On the way' }]
        }
      }),
      getFoodDeliveryStatus: async () => {
        deliveryStatusCalls++;
        return { available: true, data: { orderId: 'mock-active-order' } };
      }
    }
  }, async localBase => {
    const trackingOnly = await fetch(`${localBase}/mock-active-order/tracking?trackingOnly=true`);
    assert.equal(trackingOnly.status, 200);
    const body = await trackingOnly.json();
    assert.equal(body.tracking.orderStatus, 'On the way');
    assert.equal(body.deliveryStatus, undefined);
  });
  assert.equal(deliveryStatusCalls, 0);
});

test('Swiggy order access checks the student link and delegates token refresh to the OAuth service', async () => {
  let mcpCalled = false;
  const foodDiscovery = {
    getFoodOrders: async () => {
      mcpCalled = true;
      return { available: true, data: { orders: [] } };
    }
  };
  await withFoodOrdersRouter({
    config: { mode: 'live' },
    foodDiscovery,
    oauthService: { getStatus: async () => ({ connected: false }) }
  }, async localBase => {
    const response = await fetch(localBase);
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'SWIGGY_ACCOUNT_NOT_CONNECTED');
  });
  assert.equal(mcpCalled, false);

  await withFoodOrdersRouter({
    config: { mode: 'live' },
    foodDiscovery: {
      getFoodOrders: async () => {
        mcpCalled = true;
        return { available: true, data: { orders: [] } };
      }
    },
    oauthService: { getStatus: async () => ({ connected: true, expiresAt: 0 }) }
  }, async localBase => {
    const response = await fetch(localBase);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).orders, []);
  });
  assert.equal(mcpCalled, true);

  await withFoodOrdersRouter({
    config: { mode: 'live' },
    foodDiscovery: {
      getFoodOrders: async () => ({
        available: true,
        data: { orders: [] }
      })
    },
    oauthService: { getStatus: async () => ({ connected: true, expiresAt: Date.now() + 60000 }) }
  }, async localBase => {
    const response = await fetch(localBase);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).orders, []);
  });
});
