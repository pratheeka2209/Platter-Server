import crypto from 'node:crypto';
import { mockFoodTools, runMockFoodTool } from './mockFoodData.js';

export class MockMcpTransport {
  constructor({ tools, studentId, addresses } = {}) {
    this.tools = tools || mockFoodTools;
    this.sessionId = 'mock-swiggy-session';
    this.cartId = `mock-cart-${crypto.randomUUID()}`;
    this.mockOrderIdBase = 7000000000000 + crypto.randomInt(0, 1000000000000);
    this.foodCart = null;
    this.mockAddressPrefix = `mock-address-${crypto.createHash('sha256')
      .update(String(studentId || 'mock-student'))
      .digest('hex')
      .slice(0, 10)}`;
    this.mockAddresses = addresses;
  }

  async start() {}

  async send(message) {
    if (!message || !message.method && !message.id) {
      throw new Error('Invalid MCP message.');
    }

    if (message.method === 'notifications/initialized') return;

    let response;
    if (message.method === 'initialize') {
      response = {
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: '2025-11-25',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'campusbite-swiggy-mock', version: '1.0.0' }
        }
      };
    } else if (message.method === 'tools/list') {
      response = {
        jsonrpc: '2.0',
        id: message.id,
        result: { tools: this.tools, nextCursor: undefined }
      };
    } else if (message.method === 'tools/call') {
      const name = message.params?.name;
      const tool = this.tools.find(item => item.name === name);
      if (!tool) {
        response = {
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32601, message: 'Mock tool not found.' }
        };
      } else {
        const output = runMockFoodTool(name, message.params?.arguments || {}, this);
        const result = output
          ? {
              content: [{ type: 'text', text: output.message || 'Mock Swiggy Food tool result.' }],
              structuredContent: output,
              isError: output.success === false
            }
          : {
              content: [{ type: 'text', text: 'Mock MCP result.' }],
              structuredContent: {
                success: true,
                data: {
                  tool: name,
                  arguments: message.params?.arguments || {},
                  mode: 'mock'
                }
              },
              isError: false
            };
        response = {
          jsonrpc: '2.0',
          id: message.id,
          result
        };
      }
    } else if (message.id !== undefined) {
      response = {
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32601, message: 'Method not supported by mock transport.' }
      };
    }

    if (response) {
      queueMicrotask(() => this.onmessage?.(response));
    }
  }

  async close() {
    this.onclose?.();
  }

  setProtocolVersion() {}
}
