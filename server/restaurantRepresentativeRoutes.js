import express from 'express';
import { surplusCollections, withSurplusTransaction } from './batchbiteSurplusStore.js';
import { createRestaurantRepresentativeAuth } from './restaurantRepresentativeAuth.js';
import { indiaRestrosRequest as defaultIndiaRestrosRequest } from './indiaRestrosService.js';
import { expireDueSurplusListings, releaseSurplusGroup } from './batchbiteSurplusRoutes.js';
import { validateListingInput, makeId } from './surplusData.js';

const fail = (res, status, message) => res.status(status).json({ error: message });
const clean = value => typeof value === 'string' ? value.trim() : '';
const positive = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const money = value => { const amount = Number(value); return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) / 100 : null; };

function unwrapRestaurant(value) { return value?.restaurant || value?.data?.restaurant || value?.data || value; }
function snapshotRestaurant(value, expectedId) {
  const item = unwrapRestaurant(value) || {};
  const id = String(item.id ?? item.restaurant_id ?? item.restaurantId ?? '');
  if (id !== expectedId || !item.name) throw Object.assign(new Error('The authorized restaurant ID no longer matches its IndiaRestros listing.'), { status: 409 });
  const address = item.address;
  return {
    id, name: item.name,
    address: typeof address === 'string' ? address : address?.formatted || address?.label || '',
    locality: item.locality || item.area || '', city: item.city || '',
    image: item.photo || item.photo_url || item.image_url || item.photos?.[0]?.url || item.photos?.[0]?.thumb || '',
    lat: Number.isFinite(Number(item.lat)) ? Number(item.lat) : null,
    lon: Number.isFinite(Number(item.lon)) ? Number(item.lon) : null,
    rating: item.rating_external?.value ?? item.rating ?? null,
    source: 'IndiaRestros', capturedAt: new Date()
  };
}
function extractMenuItems(value) {
  const items = [];
  const visit = (node, section = 'Menu') => {
    if (Array.isArray(node)) { for (const entry of node) visit(entry, section); return; }
    if (!node || typeof node !== 'object') return;
    const item = node.item || (node.dish && typeof node.dish === 'object' ? node.dish : node);
    const id = item.id ?? item.menu_item_id ?? item.dish_id ?? item.item_id;
    const name = clean(item.name || item.dish_name || item.title);
    const rawPrice = item.price ?? item.price_inr ?? item.amount;
    const price = money(rawPrice);
    if (id != null && name) {
      items.push({ id: String(id), name, description: clean(item.description || item.desc), price, vegetarian: typeof item.veg === 'boolean' ? item.veg : typeof item.is_veg === 'boolean' ? item.is_veg : null, imageUrl: item.photo || item.photo_url || item.image_url || item.image || '', category: clean(node.name || item.category || item.category_name) || section });
      return;
    }
    for (const key of ['sections', 'categories']) if (Array.isArray(node[key])) for (const group of node[key]) visit(group, clean(group?.name || group?.title) || section);
    for (const key of ['items', 'menu_items', 'menuItems', 'dishes', 'menu', 'data']) if (Array.isArray(node[key]) || node[key] && typeof node[key] === 'object') visit(node[key], clean(node.name || node.title) || section);
  };
  visit(value?.data || value);
  return items.filter((item, index) => items.findIndex(other => other.id === item.id) === index);
}
function listingView(listing) {
  return { ...listing, reservedQuantity: Number(listing.reservedQuantity || 0), soldQuantity: Number(listing.soldQuantity || 0), remainingQuantity: Number(listing.remainingQuantity || 0) };
}
function audit(listingId, action, quantityChange, actorId, reason, now, extras = {}) {
  return { id: makeId('SLAUD'), listingId, action, quantityChange, actorId, reason, createdAt: now, ...extras };
}

export function createRestaurantRepresentativeRouter({ collectionsProvider = surplusCollections, transaction = withSurplusTransaction, indiaRestrosRequest = defaultIndiaRestrosRequest, authenticate = createRestaurantRepresentativeAuth({ collectionsProvider }), now = () => new Date() } = {}) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/me', (req, res) => res.json({ representative: req.restaurantRepresentative }));

  router.get('/surplus/menu', async (req, res, next) => {
    try {
      const raw = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(req.restaurantRepresentative.restaurantId)}/menu`);
      const root = raw?.data || raw;
      res.json({ items: extractMenuItems(raw), updatedAt: root?.updated || root?.updated_at || root?.date || null, source: root?.source || root?.provenance || null });
    } catch (error) { next(error); }
  });

  router.get('/surplus/listings', async (req, res, next) => {
    try {
      await expireDueSurplusListings({ collectionsProvider, transaction, now: now() });
      const c = await collectionsProvider();
      const listings = await c.listings.find({ restaurantId: req.restaurantRepresentative.restaurantId }).sort({ createdAt: -1 }).toArray();
      res.json(listings.map(listingView));
    } catch (error) { next(error); }
  });

  router.post('/surplus/listings', async (req, res, next) => {
    try {
      const key = clean(req.get('idempotency-key'));
      if (!/^[A-Za-z0-9_-]{12,100}$/.test(key)) return fail(res, 400, 'Provide a valid Idempotency-Key.');
      if (req.body?.surplusAttestation !== true) return fail(res, 400, 'Confirm that this is genuine unsold or excess food from your restaurant.');
      const c = await collectionsProvider();
      const previous = await c.listings.findOne({ createdBy: req.restaurantRepresentative.id, creationKey: key });
      if (previous) return res.json(listingView(previous));
      const restaurantRaw = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(req.restaurantRepresentative.restaurantId)}`);
      const restaurant = snapshotRestaurant(restaurantRaw, req.restaurantRepresentative.restaurantId);
      let menuItem = null, menuDate = null;
      const menuItemId = clean(req.body?.menuItemId);
      if (menuItemId) {
        const menuRaw = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(restaurant.id)}/menu`);
        const root = menuRaw?.data || menuRaw;
        menuDate = root?.updated || root?.updated_at || root?.date || null;
        menuItem = extractMenuItems(menuRaw).find(item => item.id === menuItemId) || null;
        if (!menuItem || menuItem.price == null) return fail(res, 400, 'Choose a menu item with a listed price, or leave the IndiaRestros menu item unselected and enter a restaurant reference price.');
      }
      const input = { ...req.body, foodName: menuItem?.name || req.body?.foodName, vegetarian: req.body?.vegetarian ?? menuItem?.vegetarian, imageUrl: req.body?.imageUrl || menuItem?.imageUrl, category: req.body?.category || menuItem?.category, originalPrice: menuItem ? menuItem.price : req.body?.originalPrice };
      const valid = validateListingInput(input, { now: now() });
      const time = now();
      const listing = {
        id: makeId('SL'), restaurantId: restaurant.id, restaurant, menuItemId: menuItem?.id || null,
        menuSource: menuItem ? { provider: 'IndiaRestros', updatedAt: menuDate, capturedAt: time } : null,
        originalPriceSource: menuItem ? 'IndiaRestros menu listing' : valid.originalPrice == null ? null : 'Restaurant-entered reference',
        originalPriceCheckedAt: menuItem ? time : null,
        ...valid, surplusAttestedBy: req.restaurantRepresentative.id,
        totalQuantity: valid.totalQuantity, reservedQuantity: 0, soldQuantity: 0, remainingQuantity: valid.totalQuantity,
        maximumPerStudent: valid.maximumPerStudent,
        status: 'ACTIVE', activeGroupId: null, createdBy: req.restaurantRepresentative.id,
        creationKey: key, createdAt: time, updatedAt: time
      };
      const result = await transaction(async (collections, session) => {
        const duplicate = await collections.listings.findOne({ createdBy: listing.createdBy, creationKey: key }, { session });
        if (duplicate) return duplicate;
        await collections.listings.insertOne(listing, { session });
        await collections.audits.insertOne(audit(listing.id, 'LISTING_CREATED', listing.totalQuantity, req.restaurantRepresentative.id, 'Restaurant representative attested to genuine surplus food.', time, { reservedChange: 0 }), { session });
        return listing;
      });
      res.status(201).json(listingView(result));
    } catch (error) { if (error.status) fail(res, error.status, error.message); else next(error); }
  });

  router.patch('/surplus/listings/:id', async (req, res, next) => {
    try {
      const time = now();
      const updated = await transaction(async (c, session) => {
        const listing = await c.listings.findOne({ id: req.params.id, restaurantId: req.restaurantRepresentative.restaurantId }, { session });
        if (!listing) return { error: [404, 'Surplus listing not found.'] };
        if (listing.reservedQuantity || listing.soldQuantity) return { error: [409, 'Listing details can be edited only before reservations begin. Use stock controls for quantity changes.'] };
        if (!['ACTIVE', 'PAUSED'].includes(listing.status)) return { error: [409, 'This listing can no longer be edited.'] };
        const valid = validateListingInput({ ...listing, ...req.body }, { now: time, creating: false });
        const next = { ...listing, ...valid, totalQuantity: valid.totalQuantity, remainingQuantity: valid.totalQuantity, maximumPerStudent: valid.maximumPerStudent, updatedAt: time };
        await c.listings.replaceOne({ id: listing.id, restaurantId: listing.restaurantId, reservedQuantity: 0, soldQuantity: 0 }, next, { session });
        await c.audits.insertOne(audit(listing.id, 'LISTING_EDITED', valid.totalQuantity - listing.totalQuantity, req.restaurantRepresentative.id, 'Restaurant representative edited a listing before reservations.', time), { session });
        return next;
      });
      if (updated.error) return fail(res, ...updated.error);
      res.json(listingView(updated));
    } catch (error) { if (error.status) fail(res, error.status, error.message); else next(error); }
  });

  router.patch('/surplus/listings/:id/quantity', async (req, res, next) => {
    try {
      const totalQuantity = Number(req.body?.totalQuantity);
      if (!positive(totalQuantity) || totalQuantity > 10000) return fail(res, 400, 'Total quantity must be a whole number from 1 to 10,000.');
      const time = now();
      const result = await transaction(async (c, session) => {
        const listing = await c.listings.findOne({ id: req.params.id, restaurantId: req.restaurantRepresentative.restaurantId }, { session });
        if (!listing) return { error: [404, 'Surplus listing not found.'] };
        if (totalQuantity < listing.reservedQuantity + listing.soldQuantity || totalQuantity < listing.minimumQuantity) return { error: [409, 'New stock cannot be below sold and reserved quantities or the minimum group quantity.'] };
        if (!['ACTIVE', 'PAUSED', 'SOLD_OUT'].includes(listing.status)) return { error: [409, 'This listing no longer accepts stock changes.'] };
        const remainingQuantity = totalQuantity - listing.reservedQuantity - listing.soldQuantity;
        const status = listing.status === 'PAUSED' ? 'PAUSED' : remainingQuantity ? 'ACTIVE' : 'SOLD_OUT';
        const updatedListing = { ...listing, totalQuantity, remainingQuantity, status, updatedAt: time };
        await c.listings.replaceOne({ id: listing.id, restaurantId: listing.restaurantId }, updatedListing, { session });
        await c.audits.insertOne(audit(listing.id, 'STOCK_CHANGED', remainingQuantity - listing.remainingQuantity, req.restaurantRepresentative.id, 'Restaurant representative adjusted total stock.', time, { previousTotal: listing.totalQuantity, totalQuantity }), { session });
        return updatedListing;
      });
      if (result.error) return fail(res, ...result.error);
      res.json(listingView(result));
    } catch (error) { next(error); }
  });

  router.post('/surplus/listings/:id/status', async (req, res, next) => {
    try {
      const requested = clean(req.body?.status);
      if (!['ACTIVE', 'PAUSED', 'CANCELLED'].includes(requested)) return fail(res, 400, 'Status must be ACTIVE, PAUSED, or CANCELLED.');
      const time = now();
      const result = await transaction(async (c, session) => {
        let listing = await c.listings.findOne({ id: req.params.id, restaurantId: req.restaurantRepresentative.restaurantId }, { session });
        if (!listing) return { error: [404, 'Surplus listing not found.'] };
        if (['SOLD_OUT', 'EXPIRED', 'CANCELLED'].includes(listing.status)) return { error: [409, 'This listing cannot change status.'] };
        if (requested === 'ACTIVE' && (listing.remainingQuantity <= 0 || new Date(listing.pickupDeadline) <= time || new Date(listing.safeConsumptionDeadline) <= time)) return { error: [409, 'This listing has no available stock or has passed its pickup deadline.'] };
        if (requested === 'CANCELLED' && listing.activeGroupId) {
          const group = await c.groups.findOne({ id: listing.activeGroupId }, { session });
          if (group && !['OPEN', 'MINIMUM_REACHED'].includes(group.status)) return { error: [409, 'Resolve the submitted group purchase before cancelling its listing.'] };
          if (group) listing = await releaseSurplusGroup(c, listing, group, { status: 'CANCELLED', actorId: req.restaurantRepresentative.id, reason: 'Restaurant cancelled the surplus listing.', now: time, session });
        }
        const updated = { ...listing, status: requested, activeGroupId: requested === 'CANCELLED' ? null : listing.activeGroupId, updatedAt: time, ...(requested === 'CANCELLED' ? { cancelledAt: time } : {}) };
        await c.listings.replaceOne({ id: listing.id, restaurantId: listing.restaurantId }, updated, { session });
        await c.audits.insertOne(audit(listing.id, `LISTING_${requested}`, 0, req.restaurantRepresentative.id, `Restaurant representative changed listing status to ${requested}.`, time), { session });
        return updated;
      });
      if (result.error) return fail(res, ...result.error);
      res.json(listingView(result));
    } catch (error) { next(error); }
  });

  router.get('/surplus/groups', async (req, res, next) => {
    try {
      await expireDueSurplusListings({ collectionsProvider, transaction, now: now() });
      const c = await collectionsProvider();
      const groups = await c.groups.find({ restaurantId: req.restaurantRepresentative.restaurantId }).sort({ createdAt: -1 }).toArray();
      const result = [];
      for (const group of groups) {
        const [listing, reservations] = await Promise.all([c.listings.findOne({ id: group.listingId }), c.reservations.find({ groupPurchaseId: group.id }).sort({ createdAt: 1 }).toArray()]);
        result.push({ ...group, listing: listing ? listingView(listing) : null, participants: reservations.map(reservation => ({ reservationId: reservation.id, studentId: reservation.studentId, student: reservation.studentName, quantity: reservation.quantity, total: reservation.total, status: reservation.status, paymentStatus: reservation.paymentStatus })) });
      }
      res.json(result);
    } catch (error) { next(error); }
  });

  router.post('/surplus/groups/:id/decision', async (req, res, next) => {
    try {
      const decision = clean(req.body?.decision);
      if (!['CONFIRMED', 'REJECTED'].includes(decision)) return fail(res, 400, 'Decision must be CONFIRMED or REJECTED.');
      const time = now();
      const result = await transaction(async (c, session) => {
        let group = await c.groups.findOne({ id: req.params.id, restaurantId: req.restaurantRepresentative.restaurantId }, { session });
        if (!group) return { error: [404, 'Group purchase not found.'] };
        if (group.status === decision) return group;
        if (group.status !== 'PENDING_RESTAURANT_CONFIRMATION') return { error: [409, 'Only a submitted group can be confirmed or rejected.'] };
        let listing = await c.listings.findOne({ id: group.listingId, restaurantId: req.restaurantRepresentative.restaurantId }, { session });
        if (!listing) return { error: [404, 'Surplus listing not found.'] };
        const confirmation = { decision, representativeId: req.restaurantRepresentative.id, representativeName: req.restaurantRepresentative.name, at: time, note: clean(req.body?.note).slice(0, 240) };
        if (decision === 'REJECTED') {
          listing = await releaseSurplusGroup(c, listing, group, { status: 'REJECTED', actorId: req.restaurantRepresentative.id, reason: confirmation.note || 'Restaurant rejected the group purchase.', now: time, session });
          group = { ...group, status: 'REJECTED', confirmation, paymentStatus: 'NOT_STARTED', updatedAt: time };
          await c.groups.updateOne({ id: group.id }, { $set: { status: group.status, confirmation, paymentStatus: group.paymentStatus, updatedAt: time } }, { session });
        } else {
          group = { ...group, status: 'PAYMENT_PENDING', confirmation, paymentStatus: 'NOT_CONFIGURED', updatedAt: time };
          await c.groups.updateOne({ id: group.id, status: 'PENDING_RESTAURANT_CONFIRMATION' }, { $set: { status: group.status, confirmation, paymentStatus: group.paymentStatus, updatedAt: time } }, { session });
          await c.reservations.updateMany({ groupPurchaseId: group.id, status: 'RESERVED' }, { $set: { status: 'PAYMENT_PENDING', paymentStatus: 'NOT_CONFIGURED', updatedAt: time } }, { session });
        }
        await c.audits.insertOne(audit(listing.id, `GROUP_${decision}`, 0, req.restaurantRepresentative.id, confirmation.note || `Restaurant ${decision.toLowerCase()} the group purchase.`, time), { session });
        return group;
      });
      if (result.error) return fail(res, ...result.error);
      res.json(result);
    } catch (error) { next(error); }
  });

  router.post('/surplus/groups/:id/ready', async (req, res, next) => {
    try {
      const time = now();
      const result = await transaction(async (c, session) => {
        const group = await c.groups.findOne({ id: req.params.id, restaurantId: req.restaurantRepresentative.restaurantId }, { session });
        if (!group) return { error: [404, 'Group purchase not found.'] };
        if (group.status !== 'PAYMENT_PENDING') return { error: [409, 'Only a restaurant-confirmed group can be marked ready.'] };
        await c.groups.updateOne({ id: group.id, status: 'PAYMENT_PENDING' }, { $set: { status: 'READY_FOR_PICKUP', pickupReadyAt: time, updatedAt: time } }, { session });
        await c.reservations.updateMany({ groupPurchaseId: group.id, status: 'PAYMENT_PENDING' }, { $set: { status: 'READY_FOR_PICKUP', updatedAt: time } }, { session });
        const listing = await c.listings.findOne({ id: group.listingId }, { session });
        await c.audits.insertOne(audit(listing.id, 'FOOD_READY', 0, req.restaurantRepresentative.id, 'Restaurant marked the group ready for pickup. Payment provider is not configured.', time), { session });
        return { ...group, status: 'READY_FOR_PICKUP', pickupReadyAt: time, updatedAt: time, paymentStatus: 'NOT_CONFIGURED' };
      });
      if (result.error) return fail(res, ...result.error);
      res.json({ ...result, message: 'Ready for pickup. CampusBite has no payment provider configured; no payment is marked successful.' });
    } catch (error) { next(error); }
  });

  router.post('/surplus/groups/:id/reservations/:reservationId/complete', async (req, res, next) => {
    try {
      const time = now();
      const result = await transaction(async (c, session) => {
        const group = await c.groups.findOne({ id: req.params.id, restaurantId: req.restaurantRepresentative.restaurantId }, { session });
        if (!group) return { error: [404, 'Group purchase not found.'] };
        if (group.status !== 'READY_FOR_PICKUP') return { error: [409, 'The group is not ready for pickup.'] };
        const reservation = await c.reservations.findOne({ id: req.params.reservationId, groupPurchaseId: group.id, status: 'READY_FOR_PICKUP' }, { session });
        if (!reservation) return { error: [404, 'Pickup reservation not found.'] };
        await c.reservations.updateOne({ id: reservation.id, status: 'READY_FOR_PICKUP' }, { $set: { status: 'COMPLETED', pickedUpAt: time, updatedAt: time } }, { session });
        const remaining = await c.reservations.countDocuments({ groupPurchaseId: group.id, status: 'READY_FOR_PICKUP' }, { session });
        if (remaining === 0) {
          const listing = await c.listings.findOne({ id: group.listingId }, { session });
          const soldQuantity = group.totalReservedQuantity;
          const nextRemaining = listing.remainingQuantity;
          await c.listings.updateOne({ id: listing.id }, { $inc: { reservedQuantity: -soldQuantity, soldQuantity }, $set: { status: nextRemaining ? 'ACTIVE' : 'SOLD_OUT', activeGroupId: listing.activeGroupId === group.id ? null : listing.activeGroupId, updatedAt: time } }, { session });
          await c.groups.updateOne({ id: group.id, status: 'READY_FOR_PICKUP' }, { $set: { status: 'COMPLETED', completedAt: time, updatedAt: time } }, { session });
          await c.audits.insertOne(audit(listing.id, 'PICKUP_COMPLETED', -soldQuantity, req.restaurantRepresentative.id, 'All group reservations were collected.', time, { reservedChange: -soldQuantity, soldChange: soldQuantity }), { session });
          return { ...group, status: 'COMPLETED', completedAt: time, updatedAt: time, completedReservationId: reservation.id };
        }
        const listing = await c.listings.findOne({ id: group.listingId }, { session });
        await c.audits.insertOne(audit(listing.id, 'RESERVATION_PICKED_UP', -reservation.quantity, req.restaurantRepresentative.id, 'A student reservation was collected.', time, { reservedChange: -reservation.quantity, soldChange: reservation.quantity }), { session });
        return { ...group, completedReservationId: reservation.id, remainingPickups: remaining };
      });
      if (result.error) return fail(res, ...result.error);
      res.json(result);
    } catch (error) { next(error); }
  });

  return router;
}
