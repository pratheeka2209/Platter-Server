import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createIndiaRestrosBatchbiteRouter } from '../indiaRestrosBatchbiteRoutes.js';

function memoryStore() {
  const groups = new Map();
  return {
    async listForStudent(studentId) { return [...groups.values()].filter(group => group.memberIds.includes(studentId)); },
    async getById(id) { return groups.get(id) || null; },
    async getByInvite(code) { return [...groups.values()].find(group => group.inviteCode === code) || null; },
    async getByCreationKey(organizerId, key) { return [...groups.values()].find(group => group.organizerId === organizerId && group.creationKey === key) || null; },
    async insert(group) { if ([...groups.values()].some(item => item.id === group.id || item.inviteCode === group.inviteCode || (item.organizerId === group.organizerId && item.creationKey === group.creationKey))) return null; groups.set(group.id, structuredClone(group)); return group; },
    async compareAndSwap(id, revision, group) { const current = groups.get(id); if (!current || current.revision !== revision) return false; groups.set(id, structuredClone(group)); return true; }
  };
}

let server, base, currentPrice = 100, optionsEnabled = false, users;
const store = memoryStore();
const sourceRestaurant = { id: 'IRR-TEST-123456', name: 'Listed Kitchen', address: '1 Campus Road', locality: 'Campus Area', city: 'Chennai', photo_url: 'https://example.test/restaurant.jpg', rating_external: { value: 4.4 }, dist_m: 850 };
const menu = () => ({ updated: '2026-12-11', sections: [{ name: 'Rice', items: [
  { id: 'dish-biryani', name: 'Chicken Biryani', description: 'Listed menu dish', price: currentPrice, veg: false },
  { id: 'dish-bowl', name: 'Paneer Bowl', price: 80, is_veg: true },
  ...(optionsEnabled ? [{ id: 'dish-wrap', name: 'Paneer Wrap', price: 70, variants: [{ id: 'size', name: 'Size', required: true, options: [{ id: 'regular', name: 'Regular', price: 70 }, { id: 'large', name: 'Large', price: 95 }] }], addons: [{ id: 'cheese', name: 'Cheese', price: 20 }] }] : [])
] }] });
async function indiaRestrosRequest(path) {
  if (path === `/restaurants/${sourceRestaurant.id}`) return sourceRestaurant;
  if (path === `/restaurants/${sourceRestaurant.id}/menu`) return menu();
  throw Object.assign(new Error('IndiaRestros path not found'), { status: 404 });
}
async function call(path, { method = 'GET', body, user = 'a', key } = {}) {
  const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': user, ...(key ? { 'idempotency-key': key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, data: await response.json() };
}

before(async () => {
  users = { a: { id: 'student-a', name: 'Student A' }, b: { id: 'student-b', name: 'Student B' }, c: { id: 'student-c', name: 'Student C' } };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = users[req.get('x-test-user')] || users.c; next(); });
  app.use('/api/batchbite/indiarestros', createIndiaRestrosBatchbiteRouter({ store, indiaRestrosRequest }));
  server = createServer(app); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/batchbite/indiarestros`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

test('IndiaRestros BatchBite flow uses one restaurant and menu with member-owned selections, organizer cart, current prices and idempotent request submission', async () => {
  const creationKey = 'create-group-test-key-1';
  const created = await call('/groups', { method: 'POST', user: 'a', key: creationKey, body: { name: 'Friday lunch', description: 'Meet after class', restaurantId: sourceRestaurant.id } });
  assert.equal(created.status, 201);
  assert.equal(created.data.restaurant.id, sourceRestaurant.id);
  assert.equal(created.data.viewerOrganizer, true);
  assert.equal(created.data.inviteCode.startsWith('BB-'), true);
  const replay = await call('/groups', { method: 'POST', user: 'a', key: creationKey, body: { name: 'Friday lunch', description: 'Meet after class', restaurantId: sourceRestaurant.id } });
  assert.equal(replay.status, 200); assert.equal(replay.data.id, created.data.id);

  const invite = await call(`/groups/invite/${created.data.inviteCode}`, { user: 'c' });
  assert.equal(invite.status, 200); assert.equal(invite.data.restaurant.id, sourceRestaurant.id);
  assert.equal('members' in invite.data, false);
  const joined = await call(`/groups/join/${created.data.inviteCode}`, { method: 'POST', user: 'b', body: {} });
  assert.equal(joined.status, 200); assert.equal(joined.data.members.length, 2);
  const duplicateJoin = await call(`/groups/join/${created.data.inviteCode}`, { method: 'POST', user: 'b', body: {} });
  assert.equal(duplicateJoin.status, 200); assert.equal(duplicateJoin.data.members.length, 2);

  const menuResponse = await call(`/groups/${created.data.id}/menu`, { user: 'b' });
  assert.deepEqual(menuResponse.data.items.map(item => item.id), ['dish-biryani', 'dish-bowl']);
  assert.equal(menuResponse.data.items[0].price, 100);
  assert.equal((await call(`/groups/${created.data.id}/menu`, { user: 'c' })).status, 404);

  assert.equal((await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'a', body: { items: [{ menuItemId: 'dish-biryani', quantity: 2 }, { menuItemId: 'dish-bowl', quantity: 1 }] } })).status, 200);
  assert.equal((await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'b', body: { items: [{ menuItemId: 'dish-biryani', quantity: 1 }, { menuItemId: 'dish-bowl', quantity: 2 }] } })).status, 200);
  const memberView = await call(`/groups/${created.data.id}`, { user: 'b' });
  assert.equal(memberView.data.ownSelections.length, 2); assert.equal('consolidatedCart' in memberView.data, false);
  assert.equal(memberView.data.members.find(item => !item.isViewer).selections, undefined);
  assert.equal((await call(`/groups/${created.data.id}/refresh`, { method: 'POST', user: 'b', body: {} })).status, 403);
  assert.equal((await call(`/groups/${created.data.id}/lock`, { method: 'POST', user: 'b', body: {} })).status, 403);
  assert.equal((await call(`/groups/${created.data.id}/orders`, { method: 'POST', user: 'b', key: 'submit-group-test-1', body: {} })).status, 403);
  assert.equal((await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'c', body: { items: [] } })).status, 404);

  const organizerView = await call(`/groups/${created.data.id}`, { user: 'a' });
  assert.equal(organizerView.data.consolidatedCart.items.find(item => item.menuItemId === 'dish-biryani').quantity, 3);
  assert.equal(organizerView.data.consolidatedCart.items.find(item => item.menuItemId === 'dish-bowl').quantity, 3);
  assert.equal(organizerView.data.consolidatedCart.total, 540);

  currentPrice = 110;
  const refreshed = await call(`/groups/${created.data.id}/refresh`, { method: 'POST', user: 'a', body: {} });
  assert.equal(refreshed.data.consolidatedCart.total, 570);
  assert.equal(refreshed.data.members.find(item => item.isViewer).contribution, 300);
  const locked = await call(`/groups/${created.data.id}/lock`, { method: 'POST', user: 'a', body: {} });
  assert.equal(locked.data.status, 'LOCKED'); assert.equal(locked.data.consolidatedCart.total, 570);
  assert.equal((await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'b', body: { items: [] } })).status, 409);
  const reopened = await call(`/groups/${created.data.id}/reopen`, { method: 'POST', user: 'a', body: {} });
  assert.equal(reopened.data.status, 'OPEN');
  await call(`/groups/${created.data.id}/lock`, { method: 'POST', user: 'a', body: {} });

  const order = await call(`/groups/${created.data.id}/orders`, { method: 'POST', user: 'a', key: 'submit-group-test-key-1', body: {} });
  assert.equal(order.status, 201); assert.equal(order.data.orderType, 'BATCHBITE');
  assert.equal(order.data.status, 'REQUESTED'); assert.equal(order.data.paymentStatus, 'NOT_STARTED');
  assert.equal(order.data.cart.total, 570); assert.equal(order.data.memberSelections.length, 2);
  assert.match(order.data.note, /not been sent/);
  const orderReplay = await call(`/groups/${created.data.id}/orders`, { method: 'POST', user: 'a', key: 'submit-group-test-key-1', body: {} });
  assert.equal(orderReplay.status, 200); assert.equal(orderReplay.data.id, order.data.id);
  assert.equal((await call(`/groups/${created.data.id}/orders`, { method: 'POST', user: 'a', key: 'submit-group-test-key-2', body: {} })).status, 409);
  const requested = await call(`/groups/${created.data.id}`, { user: 'a' });
  assert.equal(requested.data.status, 'REQUESTED'); assert.equal(requested.data.order.id, order.data.id);
});

test('IndiaRestros BatchBite rejects unknown dishes, invalid quantities and incorrect group-creation retries', async () => {
  const badReplay = await call('/groups', { method: 'POST', user: 'a', key: 'create-group-test-key-1', body: { name: 'Other name', restaurantId: sourceRestaurant.id } });
  assert.equal(badReplay.status, 409);
  const created = await call('/groups', { method: 'POST', user: 'c', key: 'create-group-test-key-2', body: { name: 'Validation group', restaurantId: sourceRestaurant.id } });
  assert.equal(created.status, 201);
  const idPreview = await call(`/groups/invite/${created.data.id}`, { user: 'b' });
  assert.equal(idPreview.status, 200); assert.equal(idPreview.data.id, created.data.id);
  const joinedById = await call(`/groups/join/${created.data.id}`, { method: 'POST', user: 'b', body: {} });
  assert.equal(joinedById.status, 200); assert.equal(joinedById.data.members.length, 2);
  assert.equal((await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'c', body: { items: [{ menuItemId: 'missing-dish', quantity: 1 }] } })).status, 409);
  assert.equal((await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'c', body: { items: [{ menuItemId: 'dish-biryani', quantity: 0 }] } })).status, 400);
  assert.equal((await call('/groups', { method: 'POST', user: 'b', body: { name: 'Missing key', restaurantId: sourceRestaurant.id } })).status, 400);
});

test('IndiaRestros BatchBite validates listed variants and add-ons and keeps different choices separate in the consolidated cart', async () => {
  optionsEnabled = true;
  const created = await call('/groups', { method: 'POST', user: 'a', key: 'create-group-options-key', body: { name: 'Options group', restaurantId: sourceRestaurant.id } });
  assert.equal(created.status, 201);
  await call(`/groups/join/${created.data.inviteCode}`, { method: 'POST', user: 'b', body: {} });
  const invalid = await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'a', body: { items: [{ menuItemId: 'dish-wrap', quantity: 1, variants: [{ groupId: 'size', optionId: 'not-listed' }] }] } });
  assert.equal(invalid.status, 400);
  await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'a', body: { items: [{ menuItemId: 'dish-wrap', quantity: 1, variants: [{ groupId: 'size', optionId: 'large' }], addonIds: ['cheese'] }] } });
  await call(`/groups/${created.data.id}/selections`, { method: 'PUT', user: 'b', body: { items: [{ menuItemId: 'dish-wrap', quantity: 1, variants: [{ groupId: 'size', optionId: 'regular' }] }] } });
  const organizer = await call(`/groups/${created.data.id}`, { user: 'a' });
  const wraps = organizer.data.consolidatedCart.items.filter(item => item.menuItemId === 'dish-wrap');
  assert.equal(wraps.length, 2);
  assert.deepEqual(wraps.map(item => item.unitPrice).sort((a, b) => a - b), [70, 115]);
  assert.equal(organizer.data.consolidatedCart.total, 185);
  optionsEnabled = false;
});
