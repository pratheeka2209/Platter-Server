import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { recommendMeals } from '../mealScoring.js';
import { getSwiggyMealRecommendations } from '../mealRecommendationService.js';

let server, tempDir, dbFile, base;
const users = {};
let idempotencySequence = 0;
async function freePort() { const socket = net.createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve)); const port = socket.address().port; await new Promise(resolve => socket.close(resolve)); return port; }
async function api(route, options = {}, user = 'a') {
  const headers = { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(users[user] ? { authorization: `Bearer ${users[user]}` } : {}), ...(options.method === 'POST' && ['/batchbite/orders/individual', '/batchbite/groups'].includes(route) ? { 'idempotency-key': `test-key-${++idempotencySequence}-unique` } : {}), ...(options.headers || {}) };
  const response = await fetch(base + route, { ...options, headers });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
const body = data => JSON.stringify(data);
const post = (route, data = {}, user = 'a') => api(route, { method: 'POST', body: body(data) }, user);
const patch = (route, data, user = 'a') => api(route, { method: 'PATCH', body: body(data) }, user);

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'campusbite-test-'));
  dbFile = path.join(tempDir, 'db.json');
  await writeFile(dbFile, JSON.stringify({ students: [], groups: [], orders: [], individualOrders: [], groupOrders: [], sessions: [], authSessions: [], favorites: [], connections: [] }));
  const port = await freePort(); base = `http://127.0.0.1:${port}/api`;
  server = spawn(process.execPath, ['index.js'], { cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', PORT: String(port), CAMPUSBITE_DATA_FILE: dbFile }, stdio: 'ignore' });
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(base + '/health')).ok) break; } catch {} await delay(100); }
  assert.equal((await fetch(base + '/health')).status, 200, 'API server starts');
  for (const [key, name, email] of [['a', 'Student Alpha', 'alpha@example.edu'], ['b', 'Student Beta', 'beta@example.edu'], ['c', 'Student Gamma', 'gamma@example.edu']]) {
    const result = await fetch(base + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body({ name, email, password: 'correct horse battery staple' }) });
    assert.equal(result.status, 201); users[key] = (await result.json()).token;
  }
});
after(async () => { server?.kill(); if (tempDir) await rm(tempDir, { recursive: true, force: true }); });

test('auth, profile, favorites and recommendations persist and reject invalid input', async () => {
  assert.equal((await api('/students/profile', {}, 'a')).data.name, 'Student Alpha');
  assert.equal((await api('/students/profile', {}, 'b')).data.email, 'beta@example.edu');
  assert.equal((await post('/auth/register', { name: 'Other', email: 'alpha@example.edu', password: 'correct horse battery staple' })).status, 409);
  assert.equal((await post('/students/profile', {})).status, 404);
  assert.equal((await api('/students/profile', {}, 'anonymous')).status, 401);
  assert.equal((await api('/auth/login', { method: 'POST', body: body({ email: 'alpha@example.edu', password: 'wrong password' }) })).status, 401);
  assert.equal((await api('/students/profile', { method: 'PUT', body: body({ name: 'A', budget: -2 }) }, 'a')).status, 400);
  const updated = await api('/students/profile', { method: 'PUT', body: body({ name: 'Student Alpha', college: 'Northfield', preference: 'Veg', budget: 95, department: 'Design', interests: ['books', 'food'] }) }, 'a');
  assert.equal(updated.status, 200); assert.equal(updated.data.budget, 95);
  assert.equal((await api('/students/profile', {}, 'a')).data.interests[0], 'books');
  assert.equal((await post('/favorites/biryani', {}, 'a')).status, 201);
  assert.deepEqual((await api('/favorites', {}, 'a')).data, ['biryani']);
  assert.deepEqual((await api('/favorites', {}, 'b')).data, []);
  assert.equal((await api('/favorites/biryani', { method: 'DELETE' }, 'a')).status, 200);
  assert.ok(Array.isArray((await api('/recommendations', {}, 'a')).data));
});

test('smart meal matching validates preferences, ranks available meals and explains unknown metadata', async () => {
  const vegetarianBudget = {
    budgetBand: 'under-100',
    customBudget: null,
    foodPreference: 'vegetarian',
    cuisine: 'any',
    dietaryPreference: 'none',
    goal: 'cheapest'
  };
  const matches = await post('/smart-meals/recommend', vegetarianBudget, 'a');
  assert.equal(matches.status, 200);
  assert.ok(matches.data.recommendations.length > 0);
  assert.ok(matches.data.recommendations.every(item => item.meal.category === 'Veg' && item.price < 100 && item.meal.available > 0));
  assert.deepEqual(
    matches.data.recommendations.map(item => item.matchScore),
    [...matches.data.recommendations.map(item => item.matchScore)].sort((a, b) => b - a)
  );
  assert.equal(matches.data.recommendations[0].meal.id, 'crispy-samosas');
  assert.ok(matches.data.recommendations.every(item => item.reasons.some(reason => reason.includes('budget'))));

  const nonVegetarian = await post('/smart-meals/recommend', {
    ...vegetarianBudget,
    budgetBand: 'custom',
    customBudget: 200,
    foodPreference: 'non-vegetarian'
  }, 'a');
  assert.deepEqual(nonVegetarian.data.recommendations.map(item => item.meal.id), ['biryani']);

  assert.equal((await api('/smart-meals/recommend', {
    method: 'POST',
    body: body(vegetarianBudget)
  }, 'anonymous')).status, 401);

  assert.equal((await post('/favorites/dosa', {}, 'a')).status, 201);
  const savedMatches = await post('/smart-meals/recommend', { ...vegetarianBudget, foodPreference: 'both' }, 'a');
  const savedDosa = savedMatches.data.recommendations.find(item => item.meal.id === 'dosa');
  assert.equal(savedDosa.meal.isFavorite, true);
  assert.ok(savedDosa.reasons.some(reason => reason.includes('saved')));
  assert.equal((await api('/favorites/dosa', { method: 'DELETE' }, 'a')).status, 200);

  const unknownAttributes = await post('/smart-meals/recommend', {
    ...vegetarianBudget,
    budgetBand: 'custom',
    customBudget: 300,
    foodPreference: 'both',
    cuisine: 'south-indian',
    dietaryPreference: 'healthy'
  }, 'a');
  assert.equal(unknownAttributes.status, 200);
  assert.ok(unknownAttributes.data.notices.some(notice => notice.includes('Cuisine labels')));
  assert.ok(unknownAttributes.data.notices.some(notice => notice.includes('Nutrition and dietary labels')));

  assert.equal((await post('/smart-meals/recommend', { ...vegetarianBudget, foodPreference: 'omnivore' }, 'a')).status, 400);
  assert.equal((await post('/smart-meals/recommend', { ...vegetarianBudget, budgetBand: 'custom', customBudget: 0 }, 'a')).status, 400);
  const noneAvailable = await post('/smart-meals/recommend', { ...vegetarianBudget, budgetBand: 'custom', customBudget: 1 }, 'a');
  assert.equal(noneAvailable.status, 200);
  assert.deepEqual(noneAvailable.data.recommendations, []);
});

test('smart meal scoring rewards known cuisine and dietary matches without guessing missing labels', () => {
  const meals = [
    { id: 'south-match', name: 'South meal', restaurant: 'Test cafe', cuisine: 'South Indian', dietaryTags: ['healthy'], category: 'Veg', individualPrice: 80, original: 100, available: 2 },
    { id: 'other-cuisine', name: 'Other meal', restaurant: 'Test cafe', cuisine: 'Chinese', dietaryTags: ['high-protein'], category: 'Veg', individualPrice: 75, original: 100, available: 2 },
    { id: 'unlabelled', name: 'Unlabelled meal', restaurant: 'Test cafe', category: 'Veg', individualPrice: 70, original: 100, available: 2 }
  ];
  const preferences = {
    budgetBand: 'custom',
    customBudget: 100,
    foodPreference: 'vegetarian',
    cuisine: 'south-indian',
    dietaryPreference: 'healthy',
    goal: 'most-suitable'
  };
  const results = recommendMeals(meals, preferences);
  assert.equal(results[0].meal.id, 'south-match');
  assert.ok(results[0].reasons.some(reason => reason.includes('preferred cuisine')));
  assert.ok(results[0].reasons.some(reason => reason.includes('healthy')));
  assert.equal(results.find(item => item.meal.id === 'unlabelled').cuisineUnknown, true);
  assert.equal(results.find(item => item.meal.id === 'unlabelled').dietaryUnknown, true);
});

test('Swiggy meal matching uses returned IDs, prices and stock without guessing nutrition', async () => {
  const preferences = {
    budgetBand: 'custom',
    customBudget: 200,
    foodPreference: 'vegetarian',
    cuisine: 'north-indian',
    dietaryPreference: 'high-protein',
    goal: 'most-suitable'
  };
  const restaurant = {
    id: 'mock-rest-spice',
    name: 'Campus Spice Kitchen',
    cuisines: ['North Indian', 'Mughlai'],
    availabilityStatus: 'OPEN'
  };
  const result = getSwiggyMealRecommendations({
    restaurant,
    menu: {
      restaurant: { id: restaurant.id, isOpen: true },
      hasMore: false,
      categories: [{
        title: 'Mains',
        items: [
          { id: 'available-paneer', name: 'Paneer Bowl', price: 120, inStock: 4, isVeg: true },
          { id: 'unavailable-paneer', name: 'Out of Stock Paneer', price: 80, inStock: 0, isVeg: true },
          { id: 'unknown-stock', name: 'Unknown Stock Bowl', price: 95, isVeg: true },
          { id: 'unknown-veg', name: 'Unclassified Bowl', price: 100, inStock: 2 },
          { id: 'missing-price', name: 'Unpriced Dish', inStock: 3, isVeg: true }
        ],
        subcategories: [{ title: 'Nested', items: [{ id: 'nested-dish', name: 'Nested Dish', price: 90, inStock: 2, isVeg: true }] }]
      }]
    },
    preferences,
    favoriteIds: ['swiggy-dish:mock-rest-spice:available-paneer']
  });
  assert.deepEqual(result.recommendations.map(item => item.meal.swiggyItemId), ['available-paneer', 'nested-dish']);
  const paneer = result.recommendations[0];
  assert.equal(paneer.price, 120);
  assert.equal(paneer.meal.swiggyRestaurantId, restaurant.id);
  assert.equal(paneer.meal.isFavorite, true);
  assert.equal(paneer.dietaryUnknown, true);
  assert.equal('calories' in paneer.meal, false);
  assert.equal('ingredients' in paneer.meal, false);
  assert.equal('allergens' in paneer.meal, false);
  assert.ok(result.notices.some(notice => notice.includes('Unavailable Swiggy dishes were excluded')));
  assert.ok(result.notices.some(notice => notice.includes('without a numeric stock count were excluded')));
  assert.ok(result.notices.some(notice => notice.includes('not each dish')));

  const closedRestaurant = getSwiggyMealRecommendations({
    restaurant: { ...restaurant, availabilityStatus: 'CLOSED' },
    menu: { restaurant: { id: restaurant.id }, categories: [] },
    preferences,
    favoriteIds: []
  });
  assert.deepEqual(closedRestaurant.recommendations, []);
});

test('Smart Meal Matching returns open Swiggy restaurants and selected-menu recommendations separately', async () => {
  const preferences = {
    budgetBand: 'custom',
    customBudget: 300,
    foodPreference: 'vegetarian',
    cuisine: 'north-indian',
    dietaryPreference: 'healthy',
    goal: 'most-suitable',
    swiggyQuery: 'Campus Spice Kitchen'
  };
  const discoveries = await post('/smart-meals/recommend', preferences, 'a');
  assert.equal(discoveries.status, 200);
  assert.equal(discoveries.data.swiggyMode, 'mock');
  assert.ok(discoveries.data.recommendations.length > 0);
  assert.deepEqual(discoveries.data.swiggyRestaurants.map(item => item.id), ['mock-rest-spice']);
  assert.deepEqual(discoveries.data.swiggyRecommendations, []);

  const selected = await post('/smart-meals/recommend', {
    ...preferences,
    swiggyRestaurantId: 'mock-rest-spice'
  }, 'a');
  assert.equal(selected.status, 200);
  assert.ok(selected.data.swiggyRecommendations.length > 0);
  assert.ok(selected.data.swiggyRecommendations.every(item =>
    item.meal.swiggyRestaurantId === 'mock-rest-spice' &&
    item.meal.available > 0 &&
    item.price <= preferences.customBudget
  ));
  assert.ok(selected.data.swiggyRecommendations.some(item =>
    item.meal.swiggyItemId === 'mock-item-paneer-rice' && item.price === 189
  ));
  assert.ok(selected.data.swiggyRecommendations.every(item => item.dietaryUnknown));
  assert.ok(selected.data.notices.some(notice => notice.includes('Nutrition and dietary labels')));

  const closedOnly = await post('/smart-meals/recommend', {
    ...preferences,
    swiggyQuery: 'Riverstone Dosa Demo'
  }, 'a');
  assert.deepEqual(closedOnly.data.swiggyRestaurants, []);
  assert.ok(closedOnly.data.swiggyError.includes('open for delivery'));
});

test('Swiggy restaurant and dish favorites deduplicate, refresh availability and stay per-student', async () => {
  const surplusBefore = await api('/favorites', {}, 'a');
  assert.equal((await api('/favorites/swiggy', {}, 'anonymous')).status, 401);

  const restaurantRequest = {
    type: 'restaurant',
    restaurantId: 'mock-rest-spice',
    name: 'Campus Spice Kitchen'
  };
  const restaurantSaved = await post('/favorites/swiggy', restaurantRequest, 'a');
  assert.equal(restaurantSaved.status, 201);
  assert.equal(restaurantSaved.data.providerType, 'swiggy');
  assert.equal(restaurantSaved.data.itemType, 'restaurant');
  assert.equal(restaurantSaved.data.restaurantId, restaurantRequest.restaurantId);
  assert.equal(restaurantSaved.data.availability, 'available');
  assert.equal('studentId' in restaurantSaved.data, false);

  const restaurantDuplicate = await post('/favorites/swiggy', restaurantRequest, 'a');
  assert.equal(restaurantDuplicate.status, 200);
  assert.equal(restaurantDuplicate.data.id, restaurantSaved.data.id);

  const dishRequest = {
    type: 'dish',
    restaurantId: 'mock-rest-spice',
    swiggyItemId: 'mock-item-paneer-rice',
    name: 'Paneer Pulao Bowl'
  };
  const dishSaved = await post('/favorites/swiggy', dishRequest, 'a');
  assert.equal(dishSaved.status, 201);
  assert.equal(dishSaved.data.swiggyItemId, dishRequest.swiggyItemId);
  assert.equal(dishSaved.data.price, 189);
  assert.equal((await post('/favorites/swiggy', dishRequest, 'a')).status, 200);

  const closedDish = await post('/favorites/swiggy', {
    type: 'dish',
    restaurantId: 'mock-rest-riverstone',
    swiggyItemId: 'mock-item-onion-uttapam',
    name: 'Onion Uttapam'
  }, 'a');
  assert.equal(closedDish.status, 201);

  const stored = JSON.parse(await readFile(dbFile, 'utf8'));
  const alpha = stored.students.find(student => student.email === 'alpha@example.edu');
  stored.favorites.push({
    id: 'removed-swiggy-favorite-test',
    studentId: alpha.id,
    providerType: 'swiggy',
    itemType: 'dish',
    restaurantId: 'mock-rest-spice',
    swiggyItemId: 'removed-menu-id',
    name: 'Removed test dish',
    restaurantName: 'Campus Spice Kitchen',
    sourceMode: 'mock',
    createdAt: new Date().toISOString()
  });
  await writeFile(dbFile, JSON.stringify(stored));

  const favorites = await api('/favorites/swiggy', {}, 'a');
  assert.equal(favorites.status, 200);
  assert.equal(favorites.data.filter(item =>
    item.itemType === 'restaurant' && item.restaurantId === restaurantRequest.restaurantId
  ).length, 1);
  assert.equal(favorites.data.find(item => item.id === restaurantSaved.data.id).availability, 'available');
  assert.equal(favorites.data.find(item => item.id === dishSaved.data.id).availability, 'available');
  assert.equal(favorites.data.find(item => item.id === closedDish.data.id).availability, 'unavailable');
  const removed = favorites.data.find(item => item.id === 'removed-swiggy-favorite-test');
  assert.equal(removed.availability, 'unavailable');
  assert.match(removed.availabilityNote, /no longer/);
  assert.ok(favorites.data.every(item => !('studentId' in item)));
  assert.deepEqual((await api('/favorites/swiggy', {}, 'b')).data, []);
  assert.equal((await api(`/favorites/swiggy/${restaurantSaved.data.id}`, { method: 'DELETE' }, 'b')).status, 404);
  assert.deepEqual((await api('/favorites', {}, 'a')).data, surplusBefore.data);

  assert.equal((await api(`/favorites/swiggy/${restaurantSaved.data.id}`, { method: 'DELETE' }, 'a')).status, 200);
  assert.equal((await api(`/favorites/swiggy/${dishSaved.data.id}`, { method: 'DELETE' }, 'a')).status, 200);
  assert.equal((await api(`/favorites/swiggy/${closedDish.data.id}`, { method: 'DELETE' }, 'a')).status, 200);
  assert.equal((await api('/favorites/swiggy/removed-swiggy-favorite-test', { method: 'DELETE' }, 'a')).status, 200);
});

test('new BatchBite meals appear in both catalogs, can be saved, ordered solo and grouped', async () => {
  const expected = [
    { id: 'paneer-butter-masala', price: 145, groupPrice: 125 },
    { id: 'veg-jalfrezi', price: 125, groupPrice: 110 },
    { id: 'crispy-samosas', price: 65, groupPrice: 55 }
  ];
  const [batchbiteOffers, mainOffers] = await Promise.all([
    api('/batchbite/offers'),
    api('/offers')
  ]);
  assert.equal(batchbiteOffers.status, 200);
  assert.equal(mainOffers.status, 200);

  for (const meal of expected) {
    const batchbite = batchbiteOffers.data.find(offer => offer.id === meal.id);
    const main = mainOffers.data.find(offer => offer.id === meal.id);
    assert.ok(batchbite, `${meal.id} is in the BatchBite catalog`);
    assert.ok(main, `${meal.id} is in the main offers catalog`);
    assert.equal(batchbite.individualPrice, meal.price);
    assert.equal(main.individualPrice, meal.price);
    assert.deepEqual(batchbite.tiers, main.tiers);
    assert.match(batchbite.image, /^https:\/\/images\.unsplash\.com\//);

    assert.equal((await post(`/favorites/${meal.id}`, {}, 'a')).status, 201);
    assert.equal((await post('/batchbite/orders/individual', { offerId: meal.id, quantity: 1 }, 'c')).status, 201);

    const created = await post('/batchbite/groups', { offerId: meal.id, name: `${meal.id} crew`, quantity: 5 }, 'b');
    assert.equal(created.status, 201);
    const finalized = await post(`/batchbite/groups/${created.data.id}/finalise`, {}, 'b');
    assert.equal(finalized.status, 200);
    assert.equal(finalized.data.finalPrice, meal.groupPrice);
  }
  for (const meal of expected) {
    assert.ok((await api('/favorites', {}, 'a')).data.includes(meal.id));
  }
});

test('individual orders share inventory safely and persist in private order history', async () => {
  assert.equal((await api('/batchbite/offers', {}, 'anonymous')).status, 401);
  const [r1, r2] = await Promise.all([
    post('/batchbite/orders/individual', { offerId: 'biryani', quantity: 20 }, 'a'),
    post('/batchbite/orders/individual', { offerId: 'biryani', quantity: 20 }, 'b')
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
  assert.equal((await post('/batchbite/groups', { offerId: 'biryani', name: 'Too much left', quantity: 11 }, 'c')).status, 409);
  assert.equal((await post('/batchbite/orders/individual', { offerId: 'thali', quantity: 0 })).status, 400);
  assert.equal((await post('/batchbite/orders/individual', { offerId: 'unknown', quantity: 1 })).status, 404);
  const offers = await api('/batchbite/offers'); assert.equal(offers.data.find(x => x.id === 'biryani').available, 10);
  const mine = await api('/batchbite/orders', {}, r1.status === 201 ? 'a' : 'b');
  assert.equal(mine.status, 200); assert.equal(mine.data.length, 1); assert.equal(mine.data[0].paymentStatus, 'Paid · simulated');
  const outsider = await api(`/batchbite/orders/${mine.data[0].id}`, {}, r1.status === 201 ? 'b' : 'a'); assert.equal(outsider.status, 404);
  const sameRequest = { method: 'POST', headers: { 'idempotency-key': 'repeat-order-key-0001' }, body: body({ offerId: 'pizza', quantity: 1 }) };
  const replay = await Promise.all([api('/batchbite/orders/individual', sameRequest, 'c'), api('/batchbite/orders/individual', sameRequest, 'c')]);
  assert.equal(replay[0].status, 201); assert.equal(replay[0].data.id, replay[1].data.id);
  assert.equal((await api('/batchbite/orders/individual', { ...sameRequest, body: body({ offerId: 'pizza', quantity: 2 }) }, 'c')).status, 409);
});

test('group invite, tier pricing, authorization, finalization, payments and persistence', async () => {
  const idem = { method: 'POST', headers: { 'idempotency-key': 'repeat-group-key-0001' }, body: body({ offerId: 'thali', name: 'One group only', quantity: 1 }) };
  const groupReplay = await Promise.all([api('/batchbite/groups', idem, 'c'), api('/batchbite/groups', idem, 'c')]);
  assert.equal(groupReplay[0].data.id, groupReplay[1].data.id);
  const created = await post('/batchbite/groups', { offerId: 'dosa', name: 'Test dinner', quantity: 4 }, 'a');
  assert.equal(created.status, 201); const group = created.data;
  assert.equal((await api(`/batchbite/groups/invite/${group.inviteCode}`, {}, 'b')).status, 200);
  assert.equal((await api('/batchbite/groups/invite/INVALID')).status, 404);
  const join = await post(`/batchbite/groups/${group.id}/join`, { quantity: 1 }, 'b'); assert.equal(join.status, 200); assert.equal(join.data.pricePerMeal, 75);
  assert.equal((await patch(`/batchbite/groups/${group.id}/quantity`, { quantity: 6 }, 'b')).data.pricePerMeal, 60);
  assert.equal((await patch(`/batchbite/groups/${group.id}/quantity`, { quantity: 16 }, 'b')).data.pricePerMeal, 50);
  assert.equal((await patch(`/batchbite/groups/${group.id}/quantity`, { quantity: 2 }, 'b')).data.pricePerMeal, 75);
  assert.equal((await post(`/batchbite/groups/${group.id}/join`, { quantity: 1 }, 'b')).status, 409);
  assert.equal((await post(`/batchbite/groups/${group.id}/finalise`, {}, 'b')).status, 403);
  assert.equal((await patch(`/batchbite/groups/${group.id}/quantity`, { quantity: 2 }, 'b')).data.pricePerMeal, 75);
  assert.equal((await patch(`/batchbite/groups/${group.id}/quantity`, { quantity: 2 }, 'c')).status, 403);
  const locked = await post(`/batchbite/groups/${group.id}/finalise`, {}, 'a'); assert.equal(locked.status, 200); assert.equal(locked.data.finalPrice, 75); assert.equal(locked.data.status, 'Payment Pending');
  assert.deepEqual(locked.data.members.map(m => m.amount), [300, 150]);
  assert.equal((await patch(`/batchbite/groups/${group.id}/quantity`, { quantity: 1 }, 'a')).status, 409);
  assert.equal((await post(`/batchbite/groups/${group.id}/finalise`, {}, 'a')).status, 409);
  const paid = await post(`/batchbite/groups/${group.id}/pay`, {}, 'b'); assert.equal(paid.data.status, 'Payment Pending');
  assert.equal((await post(`/batchbite/groups/${group.id}/pay`, {}, 'b')).status, 409);
  const confirmed = await post(`/batchbite/groups/${group.id}/pay`, {}, 'a'); assert.equal(confirmed.data.status, 'Confirmed');
  assert.equal((await api('/batchbite/orders', {}, 'a')).data[0].total, 300);
  assert.equal((await api('/batchbite/orders', {}, 'b')).data[0].total, 150);
  assert.equal((await api(`/batchbite/groups/${group.id}`, {}, 'c')).status, 404);
  assert.equal((await api(`/batchbite/groups/${group.id}`, {}, 'a')).data.status, 'Confirmed');
  const solo = await post('/batchbite/groups', { offerId: 'dosa', name: 'Solo group', quantity: 1 }, 'c');
  assert.equal((await post(`/batchbite/groups/${solo.data.id}/finalise`, {}, 'c')).data.status, 'Payment Pending');
  assert.equal((await post(`/batchbite/groups/${solo.data.id}/pay`, {}, 'c')).data.status, 'Confirmed');
});

test('original group and onboarding API paths remain compatible with authenticated flows', async () => {
  const login = await api('/students/login', { method: 'POST', body: body({ email: 'alpha@example.edu', password: 'correct horse battery staple' }) }, 'anonymous');
  assert.equal(login.status, 200); assert.ok(login.data.token);
  const group = await post('/groups', { offerId: 'thali', name: 'Legacy route crew', quantity: 1 }, 'a');
  assert.equal(group.status, 201); assert.equal(group.data.code, group.data.inviteCode);
  assert.ok((await api('/groups')).data.some(item => item.id === group.data.id));
  const joined = await post(`/groups/${group.data.id}/join`, { quantity: 4 }, 'b'); assert.equal(joined.status, 200); assert.equal(joined.data.currentPrice, 95);
  const price = await api(`/groups/${group.data.id}/price`); assert.equal(price.data.quantity, 5);
  assert.equal((await post(`/groups/${group.data.id}/confirm`, {}, 'a')).status, 202);
  assert.equal((await post(`/batchbite/groups/${group.data.id}/pay`, {}, 'a')).data.status, 'Payment Pending');
  assert.equal((await post(`/batchbite/groups/${group.data.id}/pay`, {}, 'b')).data.status, 'Confirmed');
  assert.ok((await api('/orders', {}, 'b')).data.some(order => order.groupId === group.data.id));
});

test('organizer departure cancels group and cancellation releases stock', async () => {
  const group = (await post('/batchbite/groups', { offerId: 'pizza', name: 'Cancel this', quantity: 2 }, 'a')).data;
  await post(`/batchbite/groups/${group.id}/join`, { quantity: 1 }, 'b');
  assert.equal((await post(`/batchbite/groups/${group.id}/leave`, {}, 'a')).data.status, 'Cancelled');
  assert.equal((await post(`/batchbite/groups/${group.id}/join`, { quantity: 1 }, 'c')).status, 409);
  assert.equal((await post(`/batchbite/groups/${group.id}/pay`, {}, 'b')).status, 409);
  assert.equal((await api('/batchbite/offers')).data.find(x => x.id === 'pizza').available, 15);
});

test('Food Buddy creation, duplicate protection, waitlist promotion, closure and ownership', async () => {
  const made = await post('/sessions', { title: 'Dinner together', restaurant: 'Public Cafe', cuisine: 'Italian', budget: 100, capacity: 2, time: 'Today' }, 'a');
  assert.equal(made.status, 201); const session = made.data;
  assert.equal(session.providerType, 'manual');
  assert.equal((await post(`/sessions/${session.id}/join`, {}, 'b')).status, 200);
  assert.equal((await post(`/sessions/${session.id}/join`, {}, 'b')).status, 409);
  const waiting = await post(`/sessions/${session.id}/join`, {}, 'c'); assert.equal(waiting.data.waitlisted, true);
  assert.equal((await api('/sessions', {}, 'c')).data.find(x => x.id === session.id).viewerWaitlisted, true);
  assert.equal((await post(`/sessions/${session.id}/close`, {}, 'b')).status, 403);
  const left = await post(`/sessions/${session.id}/leave`, {}, 'b'); assert.deepEqual(left.data.members, ['Student Alpha', 'Student Gamma']);
  assert.equal(left.data.people, 2);
  const promotedView = (await api('/sessions', {}, 'c')).data.find(x => x.id === session.id); assert.equal(promotedView.viewerMember, true); assert.equal(promotedView.viewerWaitlisted, false);
  assert.equal((await post(`/sessions/${session.id}/close`, {}, 'a')).data.status, 'closed');
  assert.equal((await post(`/sessions/${session.id}/join`, {}, 'b')).status, 409);
  assert.equal((await post(`/sessions/${session.id}/cancel`, {}, 'a')).status, 409);
  assert.equal((await post('/sessions', { title: 'x', restaurant: '', capacity: 1, budget: -1 }, 'a')).status, 400);
});

test('Food Buddy accepts validated Swiggy listings without exposing private student data', async () => {
  const search = await api('/restaurants?q=Campus%20Spice%20Kitchen', {}, 'a');
  assert.equal(search.status, 200);
  const restaurant = search.data.find(item => item.id === 'mock-rest-spice');
  assert.equal(restaurant.availabilityStatus, 'OPEN');

  const created = await post('/sessions', {
    title: 'Dinner at a Swiggy listing',
    restaurant: restaurant.name,
    providerType: 'swiggy',
    swiggyRestaurantId: restaurant.id,
    restaurantDetails: { accessToken: 'must-not-be-stored', addressId: 'private-address' },
    budget: 250,
    capacity: 4
  }, 'a');
  assert.equal(created.status, 201);
  assert.equal(created.data.providerType, 'swiggy');
  assert.equal(created.data.swiggyRestaurantId, restaurant.id);
  assert.equal(created.data.restaurantDetails.name, restaurant.name);
  assert.deepEqual(created.data.restaurantDetails.cuisines, restaurant.cuisines);
  assert.equal(created.data.restaurantSourceMode, 'mock');
  assert.equal('accessToken' in created.data.restaurantDetails, false);
  assert.equal('addressId' in created.data.restaurantDetails, false);

  const otherStudentView = (await api('/sessions', {}, 'b')).data.find(item => item.id === created.data.id);
  assert.equal(otherStudentView.providerType, 'swiggy');
  assert.equal(otherStudentView.restaurantDetails.name, restaurant.name);
  assert.equal(otherStudentView.viewerHost, false);
  for (const privateField of ['hostId', 'memberIds', 'accessToken', 'refreshToken', 'addressId']) {
    assert.equal(privateField in otherStudentView, false);
  }
  assert.equal((await post(`/sessions/${created.data.id}/join`, {}, 'b')).status, 200);

  const closedListing = await post('/sessions', {
    title: 'Dinner at a closed listing',
    restaurant: 'Riverstone Dosa Demo',
    providerType: 'swiggy',
    swiggyRestaurantId: 'mock-rest-riverstone',
    budget: 200,
    capacity: 4
  }, 'a');
  assert.equal(closedListing.status, 409);

  const forgedListing = await post('/sessions', {
    title: 'Dinner at an unknown listing',
    restaurant: 'Campus Spice Kitchen',
    providerType: 'swiggy',
    swiggyRestaurantId: 'not-a-returned-id',
    budget: 200,
    capacity: 4
  }, 'a');
  assert.equal(forgedListing.status, 400);

  const reservation = await post(`/sessions/${created.data.id}/reserve`, {}, 'a');
  assert.equal(reservation.status, 201);
  assert.equal(reservation.data.simulated, true);
  assert.match(reservation.data.message, /no restaurant booking/);
});

test('table cancellation, participant privacy, connections and simulated reservation disclosure', async () => {
  const session = (await post('/sessions', { title: 'Another dinner', restaurant: 'Town Cafe', budget: 180, capacity: 4 }, 'a')).data;
  await post(`/sessions/${session.id}/join`, {}, 'b');
  assert.equal((await api(`/sessions/${session.id}/participants`, {}, 'c')).status, 403);
  assert.equal((await api(`/sessions/${session.id}/participants`, {}, 'a')).data.count, 2);
  assert.deepEqual((await post(`/sessions/${session.id}/eatagain`, {}, 'a')).data.connections, ['Student Beta']);
  assert.deepEqual((await api('/connections', {}, 'a')).data, ['Student Beta']);
  const reservation = await post(`/sessions/${session.id}/reserve`, {}, 'a');
  assert.equal(reservation.status, 201); assert.equal(reservation.data.simulated, true); assert.match(reservation.data.message, /no restaurant booking/);
  assert.equal((await post(`/sessions/${session.id}/cancel`, {}, 'a')).data.status, 'cancelled');
  assert.equal((await post(`/sessions/${session.id}/join`, {}, 'c')).status, 409);
  assert.equal((await post(`/sessions/${session.id}/cancel`, {}, 'b')).status, 403);

  const port = await freePort(), restartBase = `http://127.0.0.1:${port}/api`;
  const restarted = spawn(process.execPath, ['index.js'], { cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', PORT: String(port), CAMPUSBITE_DATA_FILE: dbFile }, stdio: 'ignore' });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) { try { ready = (await fetch(restartBase + '/health')).ok; if (ready) break; } catch {} await delay(100); }
    assert.equal(ready, true);
    const profile = await fetch(restartBase + '/students/profile', { headers: { authorization: `Bearer ${users.a}` } }); assert.equal((await profile.json()).name, 'Student Alpha');
    const persisted = await fetch(restartBase + '/sessions', { headers: { authorization: `Bearer ${users.a}` } });
    assert.equal((await persisted.json()).find(x => x.id === session.id).status, 'cancelled');
  } finally { restarted.kill(); }
});

test('smart meal matching excludes an offer after its available stock is ordered', async () => {
  const offers = await api('/batchbite/offers', {}, 'a');
  const samosas = offers.data.find(item => item.id === 'crispy-samosas');
  assert.ok(samosas.available > 0);
  const exhausted = await post('/batchbite/orders/individual', {
    offerId: 'crispy-samosas',
    quantity: samosas.available
  }, 'c');
  assert.equal(exhausted.status, 201);

  const matches = await post('/smart-meals/recommend', {
    budgetBand: 'custom',
    customBudget: 300,
    foodPreference: 'both',
    cuisine: 'any',
    dietaryPreference: 'none',
    goal: 'cheapest'
  }, 'a');
  assert.equal(matches.status, 200);
  assert.ok(!matches.data.recommendations.some(item => item.meal.id === 'crispy-samosas'));
});
