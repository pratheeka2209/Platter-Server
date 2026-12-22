import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createBatchbiteSurplusRouter } from '../batchbiteSurplusRoutes.js';
import { createRestaurantRepresentativeRouter } from '../restaurantRepresentativeRoutes.js';
import { buildSurplusDemoListings, seedSurplusDemoListings } from '../surplusDemoSeed.js';
import { haversineMeters, publicListing, validateListingInput } from '../surplusData.js';

const clone = value => structuredClone(value);
function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, wanted]) => {
    const actual = doc[key];
    if (wanted && typeof wanted === 'object' && !Array.isArray(wanted) && !(wanted instanceof Date)) {
      return Object.entries(wanted).every(([op, value]) => op === '$in' ? value.some(item => Array.isArray(actual) ? actual.includes(item) : actual === item) : op === '$gt' ? actual > value : op === '$type' ? (value === 'string' ? typeof actual === 'string' : true) : false);
    }
    return Array.isArray(actual) ? actual.includes(wanted) : actual === wanted;
  });
}
function memoryCollection(initial = []) {
  const docs = initial.map(clone);
  return {
    docs,
    find(filter = {}) { let rows = docs.filter(doc => matches(doc, filter)); return { sort(spec) { const [key, dir] = Object.entries(spec)[0] || []; rows = [...rows].sort((a,b) => (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * dir); return this; }, toArray: async () => rows.map(clone) }; },
    async findOne(filter = {}) { const doc = docs.find(item => matches(item, filter)); return doc ? clone(doc) : null; },
    async insertOne(doc) { if (docs.some(item => item.id === doc.id)) throw new Error('duplicate id'); docs.push(clone(doc)); return { insertedId: doc.id }; },
    async updateOne(filter, update) { const doc = docs.find(item => matches(item, filter)); if (!doc) return { matchedCount: 0, modifiedCount: 0 }; Object.assign(doc, clone(update.$set || {})); for (const [key,value] of Object.entries(update.$inc || {})) doc[key] = (doc[key] || 0) + value; for (const key of Object.keys(update.$unset || {})) delete doc[key]; return { matchedCount: 1, modifiedCount: 1 }; },
    async updateMany(filter, update) { let count = 0; for (const doc of docs.filter(item => matches(item, filter))) { Object.assign(doc, clone(update.$set || {})); for (const [key,value] of Object.entries(update.$inc || {})) doc[key] = (doc[key] || 0) + value; count++; } return { matchedCount: count, modifiedCount: count }; },
    async replaceOne(filter, replacement) { const i = docs.findIndex(item => matches(item, filter)); if (i < 0) return { matchedCount: 0, modifiedCount: 0 }; docs[i] = clone(replacement); return { matchedCount: 1, modifiedCount: 1 }; },
    async deleteOne(filter) { const i = docs.findIndex(item => matches(item, filter)); if (i < 0) return { deletedCount: 0 }; docs.splice(i,1); return { deletedCount: 1 }; },
    async countDocuments(filter = {}) { return docs.filter(item => matches(item, filter)).length; }
  };
}

const future = hours => new Date(Date.now() + hours * 3600000);
const restaurant = { id: 'IRR-TEST-123456', name: 'Verified Campus Kitchen', address: 'Campus Road', locality: 'Campus', city: 'Chennai', lat: 13.01, lon: 80.23, source: 'IndiaRestros' };
const listing = (overrides = {}) => ({ id: 'SL-test-one', restaurantId: restaurant.id, restaurant, foodName: 'Paneer rice bowl', description: 'Fresh surplus meal', category: 'Rice', imageUrl: '', vegetarian: true, allergens: ['milk'], foodSafetyInstructions: 'Keep chilled and reheat thoroughly.', originalPrice: 180, originalPriceSource: 'IndiaRestros menu listing', originalPriceCheckedAt: future(-1), surplusPrice: 90, totalQuantity: 6, reservedQuantity: 0, soldQuantity: 0, remainingQuantity: 6, minimumQuantity: 3, maximumPerStudent: 4, pickupStartAt: future(1), pickupDeadline: future(5), safeConsumptionDeadline: future(7), preparedAt: future(0), status: 'ACTIVE', activeGroupId: null, createdAt: future(-1), updatedAt: future(-1), ...overrides });
function setup(seed = listing(), { seedDemo = false } = {}) {
  const c = { listings: memoryCollection(seed ? [seed] : []), groups: memoryCollection(), reservations: memoryCollection(), audits: memoryCollection(), representatives: memoryCollection(), invites: memoryCollection(), sessions: memoryCollection() };
  const collectionsProvider = async () => c, transaction = fn => fn(c, {});
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { const bearer = req.get('authorization') || ''; req.user = { id: bearer === 'Bearer student-b' ? 'student-b' : 'student-a', name: bearer === 'Bearer student-b' ? 'Student B' : 'Student A' }; next(); });
  app.use('/api/batchbite/surplus', createBatchbiteSurplusRouter({ collectionsProvider, transaction, seedDemo }));
  const merchantAuth = (req, _res, next) => { req.restaurantRepresentative = { id: 'rep-a', name: 'Owner A', email: 'a@example.test', restaurantId: restaurant.id, restaurant }; next(); };
  app.use('/api/restaurant', createRestaurantRepresentativeRouter({ collectionsProvider, transaction, authenticate: merchantAuth, indiaRestrosRequest: async path => path.endsWith('/menu') ? { items: [{ id: 'menu-1', name: 'Paneer rice bowl', price: 180, veg: true }] } : { restaurant } }));
  const server = createServer(app);
  return { c, server, start: async () => { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${server.address().port}`; }, close: async () => new Promise(resolve => server.close(resolve)) };
}

test('listing validation and public views retain provenance, food safety and counts without participant identities', () => {
  const valid = validateListingInput({ foodName: 'Rice bowl', category: 'Main', totalQuantity: 4, minimumQuantity: 2, surplusPrice: 50, originalPrice: 100, pickupStartAt: future(1), pickupDeadline: future(3), safeConsumptionDeadline: future(4), foodSafetyInstructions: 'Keep chilled and reheat thoroughly.' });
  assert.equal(valid.totalQuantity, 4);
  assert.throws(() => validateListingInput({ foodName: 'Rice', category: 'Main', totalQuantity: 4, minimumQuantity: 5, surplusPrice: 50, pickupStartAt: future(1), pickupDeadline: future(3), safeConsumptionDeadline: future(4), foodSafetyInstructions: 'Safe.' }), /minimum group quantity/i);
  const view = publicListing(listing(), { id: 'g', status: 'OPEN', totalReservedQuantity: 1, minimumQuantity: 3, participantIds: ['private-a'], organizerId: 'private-a' }, { id: 'r', quantity: 1, total: 90, status: 'RESERVED' });
  assert.equal(view.originalPriceSource, 'IndiaRestros menu listing'); assert.equal(view.group.participantCount, 1); assert.equal('participantIds' in view.group, false); assert.equal('studentId' in view.ownReservation, false);
  assert.equal(haversineMeters({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) > 100000, true);
});

test('demo seed provides discounted, location-aware sample listings only when the dedicated collection is empty', async () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const rows = buildSurplusDemoListings(now);
  assert.equal(rows.length, 4);
  assert.ok(rows.every(row => row.demoSeed && row.surplusPrice < row.originalPrice && row.pickupDeadline > now));
  assert.deepEqual(rows.map(row => row.restaurant.city), ['Chennai', 'Chennai', 'Chennai', 'Chennai']);
  const app = setup(null);
  const first = await seedSurplusDemoListings({ collectionsProvider: async () => app.c, transaction: fn => fn(app.c, {}), now });
  const second = await seedSurplusDemoListings({ collectionsProvider: async () => app.c, transaction: fn => fn(app.c, {}), now });
  assert.deepEqual(first, { seeded: true, count: 4 });
  assert.deepEqual(second, { seeded: false, count: 0 });
  assert.equal(app.c.listings.docs.length, 4);
  assert.equal(app.c.audits.docs.length, 4);
  const web = setup(null, { seedDemo: true }), base = await web.start();
  try {
    const response = await fetch(`${base}/api/batchbite/surplus/listings?lat=13.01&lon=80.23&radius_m=25000`, { headers: { Authorization: 'Bearer student-a' } });
    const data = await response.json();
    assert.equal(response.status, 200); assert.equal(data.count, 4); assert.ok(data.listings.every(item => item.demoSeed && item.originalPrice > item.surplusPrice));
  } finally { await web.close(); }
});

test('development demo fallback keeps seeded inventory usable when Atlas is unreachable', async () => {
  const oldUri = process.env.MONGODB_URI, oldSeed = process.env.CAMPUSBITE_SEED_SURPLUS_DEMO;
  process.env.MONGODB_URI = '';
  process.env.CAMPUSBITE_SEED_SURPLUS_DEMO = 'true';
  try {
    const store = await import(`../batchbiteSurplusStore.js?demo-fallback-test=${Date.now()}`);
    const c = await store.surplusCollections();
    await store.withSurplusTransaction(async (collections, session) => {
      assert.equal(session, null);
      await collections.listings.insertOne(buildSurplusDemoListings()[0]);
    });
    assert.equal(await c.listings.countDocuments({}), 1);
    assert.equal((await c.listings.findOne({ id: 'DEMO-SL-PANEER-RICE' })).demoSeed, true);
  } finally {
    if (oldUri === undefined) delete process.env.MONGODB_URI; else process.env.MONGODB_URI = oldUri;
    if (oldSeed === undefined) delete process.env.CAMPUSBITE_SEED_SURPLUS_DEMO; else process.env.CAMPUSBITE_SEED_SURPLUS_DEMO = oldSeed;
  }
});

test('student surplus reservations enforce stock, submit only after minimum, and organizer-only confirmation requests', async t => {
  const app = setup(); const base = await app.start(); t.after(app.close);
  const call = async (path, { method = 'GET', body, user = 'student-a', key } = {}) => { const res = await fetch(`${base}/api/batchbite/surplus${path}`, { method, headers: { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: res.status, data: await res.json() }; };
  assert.equal((await call('/listings?city=Chennai')).data.count, 1);
  assert.equal((await call('/listings?locality=Elsewhere')).data.count, 0);
  assert.equal((await call('/listings?radius_m=3000')).status, 400);
  const created = await call('/listings/SL-test-one/reservation', { method: 'PUT', body: { quantity: 2 } });
  assert.equal(created.status, 200); assert.equal(created.data.listing.group.status, 'OPEN');
  const join = await call('/listings/SL-test-one/reservation', { method: 'PUT', user: 'student-b', body: { quantity: 2 } });
  assert.equal(join.status, 200); assert.equal(join.data.listing.group.status, 'MINIMUM_REACHED'); assert.equal(join.data.listing.remainingQuantity, 2);
  const outsiderSubmit = await call(`/groups/${created.data.listing.group.id}/submit`, { method: 'POST', user: 'student-b', key: 'submit-group-idempotency-2' });
  assert.equal(outsiderSubmit.status, 403);
  const organizerSubmit = await call(`/groups/${created.data.listing.group.id}/submit`, { method: 'POST', key: 'submit-group-idempotency-1' });
  assert.equal(organizerSubmit.status, 202); assert.equal(organizerSubmit.data.status, 'PENDING_RESTAURANT_CONFIRMATION');
  assert.equal((await call('/listings/SL-test-one/reservation', { method: 'PUT', user: 'student-b', body: { quantity: 3 } })).status, 409);
  const reservations = await app.c.reservations.find({}).toArray(); assert.equal(reservations.length, 2); assert.ok(reservations.every(r => r.paymentStatus === 'NOT_STARTED'));
});

test('student solo orders reserve stock, use the restaurant confirmation flow, and replay idempotently', async t => {
  const app = setup(); const base = await app.start(); t.after(app.close);
  const order = async () => {
    const res = await fetch(`${base}/api/batchbite/surplus/listings/SL-test-one/solo-order`, { method: 'POST', headers: { Authorization: 'Bearer student-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'solo-order-student-a-01' }, body: JSON.stringify({ quantity: 2 }) });
    return { status: res.status, data: await res.json() };
  };
  const first = await order();
  assert.equal(first.status, 202); assert.equal(first.data.orderType, 'SOLO'); assert.equal(first.data.status, 'PENDING_RESTAURANT_CONFIRMATION');
  assert.equal(first.data.reservation.total, 180); assert.equal(first.data.paymentStatus, 'NOT_STARTED');
  const replay = await order(); assert.equal(replay.status, 200); assert.equal(replay.data.id, first.data.id);
  const groupResponse = await fetch(`${base}/api/batchbite/surplus/listings/SL-test-one/reservation`, { method: 'PUT', headers: { Authorization: 'Bearer student-a', 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity: 2 }) });
  assert.equal(groupResponse.status, 200);
  const listingResponse = await fetch(`${base}/api/batchbite/surplus/listings`, { headers: { Authorization: 'Bearer student-a' } });
  const listingView = (await listingResponse.json()).listings[0];
  assert.equal(listingView.ownReservation.quantity, 2); assert.equal(listingView.group.status, 'OPEN');
  assert.equal(app.c.groups.docs.length, 2); assert.equal(app.c.reservations.docs.length, 2);
  assert.equal(app.c.listings.docs[0].remainingQuantity, 2); assert.equal(app.c.listings.docs[0].reservedQuantity, 4);
});

test('restaurant listing creation requires attestation, uses its IndiaRestros menu price, and inventory never records successful payment', async t => {
  const app = setup(null); const base = await app.start(); t.after(app.close);
  const call = async (path, { method = 'GET', body, key } = {}) => { const res = await fetch(`${base}/api/restaurant${path}`, { method, headers: { Authorization: 'Bearer representative-a', 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: res.status, data: await res.json() }; };
  const payload = { menuItemId: 'menu-1', category: 'Main course', surplusPrice: 90, totalQuantity: 6, minimumQuantity: 3, pickupStartAt: future(1), pickupDeadline: future(5), safeConsumptionDeadline: future(7), preparedAt: future(0), foodSafetyInstructions: 'Keep chilled and reheat thoroughly.' };
  assert.equal((await call('/surplus/listings', { method: 'POST', key: 'listing-create-key-001', body: { ...payload, surplusAttestation: false } })).status, 400);
  const posted = await call('/surplus/listings', { method: 'POST', key: 'listing-create-key-001', body: { ...payload, surplusAttestation: true } });
  assert.equal(posted.status, 201); assert.equal(posted.data.originalPrice, 180); assert.equal(posted.data.originalPriceSource, 'IndiaRestros menu listing');
  assert.equal(app.c.groups.docs.length, 0); // a group starts only when a student reserves.
  assert.equal(app.c.listings.docs[0].surplusAttestedBy, 'rep-a');
  const reserveResponse = await fetch(`${base}/api/batchbite/surplus/listings/${posted.data.id}/reservation`, { method: 'PUT', headers: { Authorization: 'Bearer student-a', 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity: 3 }) });
  const reserved = await reserveResponse.json(); assert.equal(reserveResponse.status, 200); assert.equal(reserved.listing.group.status, 'MINIMUM_REACHED');
  const submitResponse = await fetch(`${base}/api/batchbite/surplus/groups/${reserved.listing.group.id}/submit`, { method: 'POST', headers: { Authorization: 'Bearer student-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'student-submit-group-key-1' }, body: '{}' });
  assert.equal(submitResponse.status, 202);
  const decision = await call(`/surplus/groups/${reserved.listing.group.id}/decision`, { method: 'POST', body: { decision: 'CONFIRMED' } });
  assert.equal(decision.status, 200); assert.equal(decision.data.status, 'PAYMENT_PENDING'); assert.equal(decision.data.paymentStatus, 'NOT_CONFIGURED');
  const ready = await call(`/surplus/groups/${reserved.listing.group.id}/ready`, { method: 'POST', body: {} });
  assert.equal(ready.status, 200); assert.equal(ready.data.status, 'READY_FOR_PICKUP'); assert.match(ready.data.message, /no payment is marked successful/i);
  const reservation = app.c.reservations.docs[0];
  const collected = await call(`/surplus/groups/${reserved.listing.group.id}/reservations/${reservation.id}/complete`, { method: 'POST', body: {} });
  assert.equal(collected.status, 200); assert.equal(app.c.groups.docs[0].status, 'COMPLETED');
  assert.equal(app.c.listings.docs[0].soldQuantity, 3); assert.equal(app.c.listings.docs[0].reservedQuantity, 0);
  assert.equal(app.c.reservations.docs[0].paymentStatus, 'NOT_CONFIGURED'); assert.notEqual(app.c.reservations.docs[0].paymentStatus, 'SUCCEEDED');
});
