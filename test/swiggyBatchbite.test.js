import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareSwiggyGroupCart } from '../swiggy/batchbiteGroups.js';

let server;
let tempDir;
let base;
const tokens = {};

async function freePort() {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function request(route, options = {}, user = 'a') {
  const response = await fetch(base + route, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(tokens[user] ? { authorization: `Bearer ${tokens[user]}` } : {}),
      ...(options.headers || {})
    }
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

const post = (route, data = {}, user = 'a') =>
  request(route, { method: 'POST', body: JSON.stringify(data) }, user);
const put = (route, data = {}, user = 'a') =>
  request(route, { method: 'PUT', body: JSON.stringify(data) }, user);

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'campusbite-swiggy-batchbite-'));
  const dbFile = path.join(tempDir, 'db.json');
  await writeFile(dbFile, JSON.stringify({
    students: [],
    groups: [],
    orders: [],
    individualOrders: [],
    groupOrders: [],
    sessions: [],
    authSessions: [],
    favorites: [],
    connections: []
  }));
  const port = await freePort();
  base = `http://127.0.0.1:${port}/api`;
  server = spawn(process.execPath, ['index.js'], {
    cwd: process.cwd(),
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
  assert.equal((await fetch(`${base}/health`)).status, 200);
  for (const [key, name, email] of [
    ['a', 'Organizer Student', 'organizer@example.edu'],
    ['b', 'Member Student', 'member@example.edu'],
    ['c', 'Outside Student', 'outside@example.edu']
  ]) {
    const response = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, email, password: 'correct horse battery staple' })
    });
    assert.equal(response.status, 201);
    tokens[key] = (await response.json()).token;
  }
});

after(async () => {
  server?.kill();
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test('Swiggy BatchBite groups aggregate member selections and prepare an authoritative mock cart', async () => {
  assert.equal((await request('/batchbite/swiggy/groups', {}, 'anonymous')).status, 401);
  const restaurantResults = await request('/restaurants?q=Campus%20Spice%20Kitchen');
  const restaurant = restaurantResults.data.find(item => item.id === 'mock-rest-spice');
  assert.ok(restaurant);
  const created = await post('/batchbite/swiggy/groups', {
    name: 'Biryani crew',
    restaurantId: restaurant.id,
    restaurantName: restaurant.name
  });
  assert.equal(created.status, 201);
  const group = created.data;
  assert.equal(group.mock, true);
  assert.equal(group.mode, 'mock');
  assert.equal(group.viewerOrganizer, true);
  assert.equal('organizerId' in group, false);
  assert.equal('studentId' in group.members[0], false);

  const invitePreview = await request(`/batchbite/swiggy/groups/invite/${group.inviteCode}`, {}, 'b');
  assert.equal(invitePreview.status, 200);
  assert.equal(invitePreview.data.viewerMember, false);
  assert.equal((await post(`/batchbite/swiggy/groups/${group.id}/join`, {}, 'b')).status, 200);
  assert.equal((await request(`/batchbite/swiggy/groups/${group.id}`, {}, 'c')).status, 404);

  const selection = {
    menu_item_id: 'mock-item-chicken-biryani',
    query: 'Chicken Dum Biryani',
    quantity: 2,
    variantSelections: [{
      groupId: 'mock-group-biryani-size',
      variationId: 'mock-variation-chicken-half'
    }],
    addons: [{
      groupId: 'mock-group-biryani-sides',
      id: 'mock-addon-raita',
      quantity: 1
    }]
  };
  assert.equal((await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [{ ...selection, price: 1 }]
  })).status, 400);
  assert.equal((await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [{ ...selection, quantity: 0 }]
  })).status, 400);
  assert.equal((await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [{ ...selection, quantity: 13 }]
  })).status, 409);
  assert.equal((await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [{
      ...selection,
      variantSelections: [{ groupId: 'mock-group-biryani-size', variationId: 'unknown-variant' }]
    }]
  })).status, 409);
  assert.equal((await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [{
      ...selection,
      variantSelections: [{ groupId: 'mock-group-biryani-size', variationId: 'mock-variation-chicken-full' }]
    }]
  })).status, 409);
  assert.equal((await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [{
      ...selection,
      addons: [{ groupId: 'mock-group-biryani-sides', id: 'unknown-addon', quantity: 1 }]
    }]
  })).status, 400);

  const foreignRestaurantDish = await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [{
      menu_item_id: 'mock-item-mini-idli',
      query: 'Mini Idli Sambar',
      quantity: 1,
      variantSelections: [],
      addons: []
    }]
  }, 'b');
  assert.equal(foreignRestaurantDish.status, 400);

  assert.equal((await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [selection]
  }, 'a')).status, 200);
  assert.equal((await put(`/batchbite/swiggy/groups/${group.id}/selections`, {
    items: [selection]
  }, 'b')).status, 200);
  assert.equal((await post(`/batchbite/swiggy/groups/${group.id}/prepare-checkout`, {}, 'b')).status, 403);

  const prepared = await post(`/batchbite/swiggy/groups/${group.id}/prepare-checkout`, {}, 'a');
  assert.equal(prepared.status, 200);
  assert.equal(prepared.data.checkout.mode, 'mock');
  assert.equal(prepared.data.checkout.cart.items.length, 1);
  assert.equal(prepared.data.checkout.cart.items[0].menu_item_id, selection.menu_item_id);
  assert.equal(prepared.data.checkout.cart.items[0].quantity, 4);
  assert.equal(prepared.data.checkout.cart.items[0].variants[0].variation_id, 'mock-variation-chicken-half');
  assert.equal(prepared.data.checkout.cart.items[0].addons[0].id, 'mock-addon-raita');
  assert.equal(prepared.data.checkout.cart.pricing.to_pay, 846);
  assert.equal('addressId' in prepared.data.checkout.cart, false);
  assert.equal('cart_id' in prepared.data.checkout.cart, false);
  assert.equal((await request('/batchbite/groups')).data.some(item => item.id === group.id), false);
  assert.equal((await request('/batchbite/orders')).data.some(item => item.groupId === group.id), false);
});

test('Swiggy groups reject closed restaurants and preserve member/organizer permissions', async () => {
  const closed = await post('/batchbite/swiggy/groups', {
    name: 'Closed restaurant group',
    restaurantId: 'mock-rest-riverstone',
    restaurantName: 'Riverstone Dosa Demo'
  });
  assert.equal(closed.status, 409);

  const restaurant = await request('/restaurants?q=Banyan%20Bowl%20Kitchen');
  const created = await post('/batchbite/swiggy/groups', {
    name: 'Dosa group',
    restaurantId: restaurant.data[0].id,
    restaurantName: restaurant.data[0].name
  });
  assert.equal(created.status, 201);
  const group = created.data;
  assert.equal((await post(`/batchbite/swiggy/groups/${group.id}/join`, {}, 'b')).status, 200);
  assert.equal((await post(`/batchbite/swiggy/groups/${group.id}/leave`, {}, 'c')).status, 403);
  const memberGroups = await request('/batchbite/swiggy/groups', {}, 'b');
  assert.ok(memberGroups.data.some(item => item.id === group.id));
});

test('Swiggy cart preparation invokes MCP operations with the group organizer account', async () => {
  const calls = [];
  let finalCart = null;
  const discovery = {
    async getFoodCart(studentId) {
      calls.push(['get', studentId]);
      return finalCart || { items: [] };
    },
    async searchDishes(studentId) {
      calls.push(['search', studentId]);
      return {
        items: [{
          menu_item_id: 'mock-item',
          restaurant_id: 'mock-restaurant',
          name: 'Mock Dish',
          price: 100,
          inStock: 5,
          hasVariants: false,
          hasAddons: false
        }]
      };
    },
    async updateFoodCart(studentId, options) {
      calls.push(['update', studentId, options.cartItems]);
      finalCart = {
        cart_id: 'mock-session-cart',
        restaurant: { id: 'mock-restaurant', name: 'Mock Restaurant' },
        items: [{ menu_item_id: 'mock-item', name: 'Mock Dish', quantity: 1, total: 100 }],
        item_count: 1,
        pricing: { item_total: 100, delivery_charge: 0, taxes_and_charges: 0, to_pay: 100 }
      };
    }
  };
  const group = {
    organizerId: 'organizer-account-id',
    restaurant: { id: 'mock-restaurant', name: 'Mock Restaurant' },
    members: [{
      studentId: 'member-account-id',
      selections: [{
        menu_item_id: 'mock-item',
        name: 'Mock Dish',
        query: 'Mock Dish',
        quantity: 1,
        unitPrice: 90,
        variantSelections: [],
        addons: []
      }]
    }]
  };
  const prepared = await prepareSwiggyGroupCart(group, discovery);
  assert.equal(prepared.checkout.cart.pricing.to_pay, 100);
  assert.deepEqual(prepared.checkout.priceChanges, [{
    menu_item_id: 'mock-item',
    name: 'Mock Dish',
    previousUnitPrice: 90,
    currentUnitPrice: 100
  }]);
  assert.ok(calls.every(call => call[1] === 'organizer-account-id'));
  assert.equal(calls.some(call => call[1] === 'member-account-id'), false);
});

test('Swiggy group cart preparation refuses to replace an unrelated existing cart', async () => {
  let updateCalled = false;
  const discovery = {
    async getFoodCart() {
      return {
        cart_id: 'personal-cart',
        items: [{ menu_item_id: 'personal-item', quantity: 1 }]
      };
    },
    async searchDishes() {
      return {
        items: [{
          menu_item_id: 'mock-item',
          restaurant_id: 'mock-restaurant',
          name: 'Mock Dish',
          price: 100,
          inStock: 5,
          hasVariants: false,
          hasAddons: false
        }]
      };
    },
    async updateFoodCart() {
      updateCalled = true;
    }
  };
  const group = {
    organizerId: 'organizer-account-id',
    restaurant: { id: 'mock-restaurant', name: 'Mock Restaurant' },
    members: [{
      selections: [{
        menu_item_id: 'mock-item',
        name: 'Mock Dish',
        query: 'Mock Dish',
        quantity: 1,
        unitPrice: 100,
        variantSelections: [],
        addons: []
      }]
    }]
  };
  await assert.rejects(
    prepareSwiggyGroupCart(group, discovery),
    error => error.status === 409 && error.code === 'SWIGGY_CART_NOT_EMPTY'
  );
  assert.equal(updateCalled, false);
});

test('Swiggy group cart preparation detects external edits to the same organizer cart', async () => {
  let updateCalled = false;
  const discovery = {
    async getFoodCart() {
      return {
        cart_id: 'same-cart-id',
        restaurant: { id: 'mock-restaurant', name: 'Mock Restaurant' },
        items: [{ menu_item_id: 'personal-item', quantity: 1, total: 70 }],
        item_count: 1,
        pricing: { item_total: 70, delivery_charge: 0, taxes_and_charges: 0, to_pay: 70 }
      };
    },
    async searchDishes() {
      return {
        items: [{
          menu_item_id: 'mock-item',
          restaurant_id: 'mock-restaurant',
          name: 'Mock Dish',
          price: 100,
          inStock: 5,
          hasVariants: false,
          hasAddons: false
        }]
      };
    },
    async updateFoodCart() {
      updateCalled = true;
    }
  };
  const group = {
    organizerId: 'organizer-account-id',
    cartId: 'same-cart-id',
    cartFingerprint: 'fingerprint-before-external-edit',
    restaurant: { id: 'mock-restaurant', name: 'Mock Restaurant' },
    members: [{
      selections: [{
        menu_item_id: 'mock-item',
        name: 'Mock Dish',
        query: 'Mock Dish',
        quantity: 1,
        unitPrice: 100,
        variantSelections: [],
        addons: []
      }]
    }]
  };
  await assert.rejects(
    prepareSwiggyGroupCart(group, discovery),
    error => error.status === 409 && error.code === 'SWIGGY_CART_NOT_EMPTY'
  );
  assert.equal(updateCalled, false);
});
