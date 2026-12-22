import express from 'express';
import crypto from 'node:crypto';
import { inspectDb, transact } from './store.js';

const router = express.Router();
const meals = [
  { id: 'biryani', name: 'Dum Biryani Feast', restaurant: 'The Spice Route', description: 'Slow-cooked basmati rice, warm spices and a generous side of raita.', image: 'https://images.unsplash.com/photo-1563379091339-03246963d96c?auto=format&fit=crop&w=900&q=80', category: 'Non-veg', original: 150, individualPrice: 120, available: 30, area: 'Anna University, Chennai', ends: 'Collect by 9:30 PM', tiers: [{ min: 1, price: 120 }, { min: 5, price: 100 }, { min: 10, price: 85 }, { min: 20, price: 70 }] },
  { id: 'thali', name: 'Homestyle Veg Thali', restaurant: "Amma's Kitchen", description: 'A hearty home-style plate with seasonal vegetables, dal, rice and roti.', image: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=900&q=80', category: 'Veg', original: 160, individualPrice: 110, available: 24, area: 'Anna University, Chennai', ends: 'Collect by 8:45 PM', tiers: [{ min: 1, price: 110 }, { min: 5, price: 95 }, { min: 10, price: 80 }, { min: 20, price: 65 }] },
  { id: 'pizza', name: 'Classic Margherita', restaurant: 'Campus Oven', description: 'Stone-baked crust, tomato, mozzarella and fresh basil.', image: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=900&q=80', category: 'Veg', original: 220, individualPrice: 150, available: 16, area: 'Anna University, Chennai', ends: 'Collect by 10 PM', tiers: [{ min: 1, price: 150 }, { min: 5, price: 130 }, { min: 10, price: 110 }, { min: 20, price: 90 }] },
  { id: 'dosa', name: 'Masala Dosa Box', restaurant: 'Dosa Corner', description: 'Crisp dosa with potato masala, coconut chutney and sambar.', image: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=900&q=80', category: 'Veg', original: 130, individualPrice: 90, available: 20, area: 'Anna University, Chennai', ends: 'Collect by 9 PM', tiers: [{ min: 1, price: 90 }, { min: 5, price: 75 }, { min: 10, price: 60 }, { min: 20, price: 50 }] },
  { id: 'paneer-butter-masala', name: 'Paneer Butter Masala', restaurant: 'Punjab Junction', description: 'Soft paneer in a buttery tomato gravy, served with rice and roti.', image: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=900&q=85', category: 'Veg', original: 190, individualPrice: 145, available: 18, area: 'Anna University, Chennai', ends: 'Collect by 9:15 PM', tiers: [{ min: 1, price: 145 }, { min: 5, price: 125 }, { min: 10, price: 110 }, { min: 20, price: 95 }] },
  { id: 'veg-jalfrezi', name: 'Vegetable Jalfrezi', restaurant: 'Green Chilli', description: 'Seasonal vegetables tossed with peppers in a bright, spiced masala.', image: 'https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?auto=format&fit=crop&w=900&q=85', category: 'Veg', original: 170, individualPrice: 125, available: 16, area: 'Anna University, Chennai', ends: 'Collect by 9:20 PM', tiers: [{ min: 1, price: 125 }, { min: 5, price: 110 }, { min: 10, price: 95 }, { min: 20, price: 80 }] },
  { id: 'crispy-samosas', name: 'Crispy Samosas', restaurant: 'Chaat Street', description: 'Golden pastry filled with spiced potato, served with chutney.', image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=900&q=85', category: 'Veg', original: 90, individualPrice: 65, available: 24, area: 'Anna University, Chennai', ends: 'Collect by 8:30 PM', tiers: [{ min: 1, price: 65 }, { min: 5, price: 55 }, { min: 10, price: 45 }, { min: 20, price: 35 }] }
];
const error = (res, status, message) => res.status(status).json({ error: message });
const offer = id => meals.find(m => m.id === id);
const totalQty = group => group.members.reduce((sum, m) => sum + m.quantity, 0);
const tier = (meal, quantity) => [...meal.tiers].reverse().find(t => quantity >= t.min) || meal.tiers[0];
const id = prefix => `${prefix}-${crypto.randomUUID()}`;
const normalize = value => typeof value === 'string' ? value.trim() : '';
function inventoryUsed(db, offerId, exceptGroup = null) {
  const individuals = db.individualOrders.filter(o => o.offerId === offerId && o.status !== 'Cancelled').reduce((n, o) => n + o.quantity, 0);
  const groups = db.groups.filter(g => g.offerId === offerId && g.id !== exceptGroup && !['Cancelled', 'cancelled'].includes(g.status)).reduce((n, g) => n + totalQty(g), 0);
  return individuals + groups;
}
function available(db, offerId, exceptGroup = null) { return Math.max(0, offer(offerId).available - inventoryUsed(db, offerId, exceptGroup)); }
function hydrate(group, db, viewerId) {
  const meal = offer(group.offerId), count = group.finalQuantity ?? totalQty(group), price = group.finalPrice ?? tier(meal, count).price;
  const { organizerId, ...safeGroup } = group;
  return { ...meal, ...safeGroup, members: group.members.map(({ studentId, ...member }) => ({ ...member, isViewer: studentId === viewerId })), meal: meal.name, offer: meal.id, offerName: meal.name, groupId: group.id, code: group.inviteCode, currentPrice: price, organizer: group.organizer, viewerOrganizer: organizerId === viewerId, initialAvailable: meal.available, available: available(db, group.offerId, group.id), totalQuantity: count, pricePerMeal: price, totalAmount: count * price, savings: count * (meal.individualPrice - price), nextTier: group.finalPrice === null ? meal.tiers.find(t => t.min > count) || null : null, inviteLink: `/?group=${encodeURIComponent(group.inviteCode)}`, viewerMember: group.members.some(m => m.studentId === viewerId) };
}
const validQty = q => Number.isSafeInteger(Number(q)) && Number(q) > 0 && Number(q) <= 100;
function idempotencyKey(req) { const key = normalize(req.get('idempotency-key')); if (/^[A-Za-z0-9_-]{12,100}$/.test(key)) return key; return req.baseUrl === '/api' ? crypto.randomUUID() : null; }
const fingerprint = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

router.get('/offers', async (req, res, next) => {
  try {
    const liveMeals = meals.filter(meal => !meal.isOsm);
    const result = await inspectDb(db => liveMeals.map(meal => ({
      ...meal,
      initialAvailable: meal.available,
      available: available(db, meal.id),
    })));
    res.json(result);
  } catch (e) { next(e); }
});
router.post('/orders/individual', async (req, res, next) => {
  try {
    const meal = offer(req.body?.offerId), quantity = Number(req.body?.quantity);
    if (!meal) return error(res, 404, 'Meal offer not found.');
    if (!validQty(quantity)) return error(res, 400, 'Quantity must be a positive whole number no greater than 100.');
    const key = idempotencyKey(req);
    if (!key) return error(res, 400, 'A valid Idempotency-Key header is required.');
    const requestHash = fingerprint({ offerId: meal.id, quantity });
    const order = await transact(db => {
      const prior = db.idempotency.find(x => x.ownerId === req.user.id && x.scope === 'individual-order' && x.key === key);
      if (prior) return prior.fingerprint === requestHash ? db.individualOrders.find(o => o.id === prior.resourceId) : { error: [409, 'This idempotency key was already used for a different request.'] };
      if (available(db, meal.id) < quantity) return { error: [409, 'That quantity exceeds the remaining surplus stock.'] };
      const created = { id: id('CB'), type: 'Individual', offerId: meal.id, offer: meal.name, meal: meal.name, restaurant: meal.restaurant, student: req.user.name, studentId: req.user.id, quantity, price: meal.individualPrice, total: quantity * meal.individualPrice, paymentStatus: 'Paid · simulated', status: 'Confirmed · simulated', createdAt: new Date().toISOString() };
      db.individualOrders.push(created); db.idempotency.push({ ownerId: req.user.id, scope: 'individual-order', key, fingerprint: requestHash, resourceId: created.id, createdAt: Date.now() }); return created;
    });
    if (order.error) return error(res, ...order.error);
    res.status(201).json(order);
  } catch (e) { next(e); }
});
router.get('/orders', async (req, res, next) => {
  try {
    const orders = await inspectDb(db => [...db.individualOrders, ...db.groupOrders].filter(o => o.studentId === req.user.id));
    res.json(orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  } catch (e) { next(e); }
});
router.get('/orders/:id', async (req, res, next) => {
  try { const order = await inspectDb(db => [...db.individualOrders, ...db.groupOrders].find(o => o.id === req.params.id && o.studentId === req.user.id)); order ? res.json(order) : error(res, 404, 'Order not found.'); } catch (e) { next(e); }
});
router.get('/groups', async (req, res, next) => { try { res.json(await inspectDb(db => db.groups.filter(g => g.members.some(m => m.studentId === req.user.id)).map(g => hydrate(g, db, req.user.id)))); } catch (e) { next(e); } });
router.post('/groups', async (req, res, next) => {
  try {
    const meal = offer(req.body?.offerId), name = normalize(req.body?.name), quantity = Number(req.body?.quantity ?? 1);
    if (!meal) return error(res, 404, 'Meal offer not found.');
    if (name.length < 2 || name.length > 48) return error(res, 400, 'Group name must be between 2 and 48 characters.');
    if (!validQty(quantity)) return error(res, 400, 'Quantity must be a positive whole number no greater than 100.');
    const key = idempotencyKey(req);
    if (!key) return error(res, 400, 'A valid Idempotency-Key header is required.');
    const requestHash = fingerprint({ offerId: meal.id, name, quantity });
    const created = await transact(db => {
      const prior = db.idempotency.find(x => x.ownerId === req.user.id && x.scope === 'group-create' && x.key === key);
      if (prior) {
        if (prior.fingerprint !== requestHash) return { error: [409, 'This idempotency key was already used for a different request.'] };
        const existing = db.groups.find(g => g.id === prior.resourceId);
        return existing ? hydrate(existing, db, req.user.id) : { error: [409, 'The original group is no longer available.'] };
      }
      if (available(db, meal.id) < quantity) return { error: [409, 'That quantity exceeds the remaining surplus stock.'] };
      let inviteCode;
      do { inviteCode = crypto.randomBytes(4).toString('base64url').slice(0, 6).toUpperCase(); } while (db.groups.some(g => g.inviteCode === inviteCode));
      const member = { studentId: req.user.id, name: req.user.name, quantity, paymentStatus: 'Not due', amount: null, joinedAt: new Date().toISOString() };
      const group = { id: id('BB'), offerId: meal.id, name, organizer: req.user.name, organizerId: req.user.id, inviteCode, status: 'Open', finalPrice: null, finalQuantity: null, createdAt: new Date().toISOString(), members: [member] };
      db.groups.push(group); db.idempotency.push({ ownerId: req.user.id, scope: 'group-create', key, fingerprint: requestHash, resourceId: group.id, createdAt: Date.now() }); return hydrate(group, db, req.user.id);
    });
    if (created.error) return error(res, ...created.error);
    res.status(201).json(created);
  } catch (e) { next(e); }
});
router.get('/groups/invite/:code', async (req, res, next) => {
  try { const group = await inspectDb(db => { const g = db.groups.find(x => x.inviteCode.toLowerCase() === req.params.code.toLowerCase()); return g ? hydrate(g, db, req.user.id) : null; }); group ? res.json(group) : error(res, 404, 'No group matches that invite code.'); } catch (e) { next(e); }
});
router.get('/groups/:id', async (req, res, next) => {
  try { const result = await inspectDb(db => { const g = db.groups.find(x => x.id === req.params.id); return g && g.members.some(m => m.studentId === req.user.id) ? hydrate(g, db, req.user.id) : null; }); result ? res.json(result) : error(res, 404, 'Group not found.'); } catch (e) { next(e); }
});
router.get('/groups/:id/price', async (req, res, next) => {
  try {
    const result = await inspectDb(db => {
      const g = db.groups.find(x => x.id === req.params.id && x.members.some(m => m.studentId === req.user.id));
      if (!g) return null;
      const view = hydrate(g, db, req.user.id);
      return { quantity: view.totalQuantity, pricePerMeal: view.pricePerMeal, total: view.totalAmount, nextTier: view.nextTier, available: view.available };
    });
    result ? res.json(result) : error(res, 404, 'Group not found.');
  } catch (e) { next(e); }
});
router.post('/groups/:id/join', async (req, res, next) => {
  try {
    const quantity = Number(req.body?.quantity ?? 1);
    if (!validQty(quantity)) return error(res, 400, 'Quantity must be a positive whole number no greater than 100.');
    const result = await transact(db => {
      const g = db.groups.find(x => x.id === req.params.id);
      if (!g) return { error: [404, 'Group not found.'] };
      if (g.status !== 'Open') return { error: [409, 'This group is closed to new members.'] };
      if (g.members.some(m => m.studentId === req.user.id)) return { error: [409, 'You are already a member of this group.'] };
      if (available(db, g.offerId, g.id) < totalQty(g) + quantity) return { error: [409, 'That would exceed the available surplus stock.'] };
      g.members.push({ studentId: req.user.id, name: req.user.name, quantity, paymentStatus: 'Not due', amount: null, joinedAt: new Date().toISOString() });
      return hydrate(g, db, req.user.id);
    });
    if (result.error) return error(res, ...result.error);
    res.json(result);
  } catch (e) { next(e); }
});
router.patch('/groups/:id/quantity', async (req, res, next) => {
  try {
    const quantity = Number(req.body?.quantity);
    if (!validQty(quantity)) return error(res, 400, 'Quantity must be a positive whole number no greater than 100.');
    const result = await transact(db => {
      const g = db.groups.find(x => x.id === req.params.id);
      if (!g) return { error: [404, 'Group not found.'] };
      if (g.status !== 'Open') return { error: [409, 'Member quantities are locked after group finalization.'] };
      const m = g.members.find(x => x.studentId === req.user.id);
      if (!m) return { error: [403, 'Only a group member can change their quantity.'] };
      if (available(db, g.offerId, g.id) < totalQty(g) - m.quantity + quantity) return { error: [409, 'That would exceed the available surplus stock.'] };
      m.quantity = quantity; return hydrate(g, db, req.user.id);
    });
    if (result.error) return error(res, ...result.error);
    res.json(result);
  } catch (e) { next(e); }
});
router.post('/groups/:id/leave', async (req, res, next) => {
  try {
    const result = await transact(db => {
      const g = db.groups.find(x => x.id === req.params.id);
      if (!g) return { error: [404, 'Group not found.'] };
      if (g.status !== 'Open') return { error: [409, 'Members can only leave before group finalization.'] };
      const at = g.members.findIndex(m => m.studentId === req.user.id);
      if (at < 0) return { error: [403, 'You are not a member of this group.'] };
      if (g.organizerId === req.user.id) { g.status = 'Cancelled'; g.cancelledAt = new Date().toISOString(); }
      else g.members.splice(at, 1);
      return hydrate(g, db, req.user.id);
    });
    if (result.error) return error(res, ...result.error);
    res.json(result);
  } catch (e) { next(e); }
});
router.post('/groups/:id/finalise', async (req, res, next) => {
  try {
    const result = await transact(db => {
      const g = db.groups.find(x => x.id === req.params.id);
      if (!g) return { error: [404, 'Group not found.'] };
      if (g.organizerId !== req.user.id) return { error: [403, 'Only the organizer can finalize this group.'] };
      if (g.status !== 'Open') return { error: [409, 'This group is no longer open.'] };
      const count = totalQty(g), meal = offer(g.offerId);
      if (!count || count > available(db, g.offerId, g.id)) return { error: [409, 'Group quantity is outside available inventory.'] };
      g.status = 'Payment Pending'; g.finalQuantity = count; g.finalPrice = tier(meal, count).price; g.finalisedAt = new Date().toISOString();
      g.members.forEach(m => { m.amount = m.quantity * g.finalPrice; m.paymentStatus = 'Pending'; });
      return hydrate(g, db, req.user.id);
    });
    if (result.error) return error(res, ...result.error);
    res.json(result);
  } catch (e) { next(e); }
});
router.post('/groups/:id/pay', async (req, res, next) => {
  try {
    const result = await transact(db => {
      const g = db.groups.find(x => x.id === req.params.id);
      if (!g) return { error: [404, 'Group not found.'] };
      if (!['Payment Pending', 'Finalised'].includes(g.status)) return { error: [409, 'This group is not accepting payments.'] };
      const m = g.members.find(x => x.studentId === req.user.id);
      if (!m) return { error: [403, 'Only a group member can pay their share.'] };
      if (m.paymentStatus === 'Paid · simulated') return { error: [409, 'Your share is already paid.'] };
      m.paymentStatus = 'Paid · simulated'; m.paidAt = new Date().toISOString();
      if (g.members.every(x => x.paymentStatus === 'Paid · simulated')) {
        g.status = 'Confirmed'; g.confirmedAt = new Date().toISOString();
        for (const member of g.members) db.groupOrders.push({ id: `${g.id}-${member.studentId}`, type: 'Group', groupId: g.id, group: g.name, offerId: g.offerId, offer: offer(g.offerId).name, meal: offer(g.offerId).name, restaurant: offer(g.offerId).restaurant, student: member.name, studentId: member.studentId, quantity: member.quantity, price: g.finalPrice, total: member.amount, paymentStatus: member.paymentStatus, status: 'Confirmed · simulated', createdAt: g.confirmedAt });
      } else g.status = 'Payment Pending';
      return hydrate(g, db, req.user.id);
    });
    if (result.error) return error(res, ...result.error);
    res.json(result);
  } catch (e) { next(e); }
});
router.post('/groups/:id/cancel', async (req, res, next) => {
  try {
    const result = await transact(db => {
      const g = db.groups.find(x => x.id === req.params.id);
      if (!g) return { error: [404, 'Group not found.'] };
      if (g.organizerId !== req.user.id) return { error: [403, 'Only the organizer can cancel this group.'] };
      if (g.status !== 'Open') return { error: [409, 'Only an open group can be cancelled.'] };
      g.status = 'Cancelled'; g.cancelledAt = new Date().toISOString(); return hydrate(g, db, req.user.id);
    });
    if (result.error) return error(res, ...result.error);
    res.json(result);
  } catch (e) { next(e); }
});

// ── Surplus listings – live curated data from campus restaurants ─────────────
router.get('/surplus', (req, res) => res.json([]));

export default router;

