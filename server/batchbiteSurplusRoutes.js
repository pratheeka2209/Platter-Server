import express from 'express';
import crypto from 'node:crypto';
import { surplusCollections, withSurplusTransaction } from './batchbiteSurplusStore.js';
import { haversineMeters, makeId, publicListing } from './surplusData.js';
import { seedSurplusDemoListings, surplusDemoSeedingEnabled } from './surplusDemoSeed.js';

const fail = (res, status, message) => res.status(status).json({ error: message });
const clean = value => typeof value === 'string' ? value.trim() : '';
const ACTIVE_GROUP_STATUSES = ['OPEN', 'MINIMUM_REACHED'];
const RESERVED_STATUSES = ['RESERVED', 'PAYMENT_PENDING', 'READY_FOR_PICKUP'];
const asPublic = (value, allowNull = false) => value != null && Number.isFinite(Number(value)) && Number(value) >= (allowNull ? -180 : 0);

function validateCoordinates(query) {
  const hasLat = query.lat !== undefined, hasLon = query.lon !== undefined;
  if (hasLat !== hasLon) return 'Provide both latitude and longitude.';
  if (hasLat && (!asPublic(query.lat, true) || !asPublic(query.lon, true) || Number(query.lat) < -90 || Number(query.lat) > 90 || Number(query.lon) < -180 || Number(query.lon) > 180)) return 'Provide valid latitude and longitude.';
  if (query.radius_m !== undefined && !hasLat) return 'A radius search requires latitude and longitude.';
  if (query.radius_m !== undefined && (!Number.isSafeInteger(Number(query.radius_m)) || Number(query.radius_m) < 100 || Number(query.radius_m) > 50000)) return 'Radius must be from 100 to 50,000 metres.';
  return '';
}

function auditDoc({ listingId, action, quantityChange = 0, reservedChange = 0, soldChange = 0, actorId, reason, createdAt }) {
  return { id: makeId('SLAUD'), listingId, action, quantityChange, reservedChange, soldChange, actorId, reason: clean(reason).slice(0, 240), createdAt };
}

export async function releaseSurplusGroup(c, listing, group, { status, actorId, reason, now, session }) {
  if (!group) return listing;
  const reservations = await c.reservations.find({ groupPurchaseId: group.id, status: { $in: RESERVED_STATUSES } }, { session }).toArray();
  const released = reservations.reduce((sum, reservation) => sum + reservation.quantity, 0);
  for (const reservation of reservations) await c.reservations.updateOne({ id: reservation.id }, { $set: { status: status === 'REJECTED' ? 'REJECTED' : status === 'CANCELLED' ? 'CANCELLED' : 'EXPIRED', paymentStatus: reservation.paymentStatus === 'NOT_CONFIGURED' ? 'NOT_STARTED' : reservation.paymentStatus, updatedAt: now } }, { session });
  await c.groups.updateOne({ id: group.id }, { $set: { status, totalReservedQuantity: 0, participantIds: [], updatedAt: now, closedAt: now, closeReason: clean(reason).slice(0, 240) } }, { session });
  const nextRemaining = listing.remainingQuantity + released;
  const nextReserved = Math.max(0, listing.reservedQuantity - released);
  const listingStatus = ['CANCELLED', 'EXPIRED'].includes(listing.status) ? listing.status : nextRemaining > 0 ? 'ACTIVE' : 'SOLD_OUT';
  await c.listings.updateOne({ id: listing.id }, { $set: { reservedQuantity: nextReserved, remainingQuantity: nextRemaining, activeGroupId: null, status: listingStatus, updatedAt: now } }, { session });
  if (released || !group.closedAt) await c.audits.insertOne(auditDoc({ listingId: listing.id, action: status, quantityChange: released, reservedChange: -released, actorId, reason, createdAt: now }), { session });
  return { ...listing, reservedQuantity: nextReserved, remainingQuantity: nextRemaining, activeGroupId: null, status: listingStatus };
}

export async function expireDueSurplusListings({ collectionsProvider = surplusCollections, transaction = withSurplusTransaction, now = new Date() } = {}) {
  const all = await collectionsProvider();
  const due = await all.listings.find({ status: { $in: ['ACTIVE', 'PAUSED', 'SOLD_OUT'] } }).toArray();
  for (const snapshot of due) {
    if (new Date(snapshot.pickupDeadline) > now && new Date(snapshot.safeConsumptionDeadline) > now) continue;
    await transaction(async (c, session) => {
      const listing = await c.listings.findOne({ id: snapshot.id }, { session });
      if (!listing || !['ACTIVE', 'PAUSED', 'SOLD_OUT'].includes(listing.status) || (new Date(listing.pickupDeadline) > now && new Date(listing.safeConsumptionDeadline) > now)) return;
      const group = listing.activeGroupId ? await c.groups.findOne({ id: listing.activeGroupId }, { session }) : null;
      if (group && [...ACTIVE_GROUP_STATUSES, 'PENDING_RESTAURANT_CONFIRMATION', 'PAYMENT_PENDING', 'READY_FOR_PICKUP'].includes(group.status)) {
        await releaseSurplusGroup(c, { ...listing, status: 'EXPIRED' }, group, { status: 'EXPIRED', actorId: 'system', reason: 'Pickup or safe-consumption deadline passed.', now, session });
      }
      await c.listings.updateOne({ id: listing.id }, { $set: { status: 'EXPIRED', activeGroupId: null, updatedAt: now } }, { session });
      await c.audits.insertOne(auditDoc({ listingId: listing.id, action: 'LISTING_EXPIRED', actorId: 'system', reason: 'Pickup or safe-consumption deadline passed.', createdAt: now }), { session });
    });
  }
}

export function createBatchbiteSurplusRouter({ collectionsProvider = surplusCollections, transaction = withSurplusTransaction, now = () => new Date(), seedDemo = surplusDemoSeedingEnabled() } = {}) {
  const router = express.Router();

  async function ensureFresh() {
    if (seedDemo) await seedSurplusDemoListings({ collectionsProvider, transaction, now: now() });
    await expireDueSurplusListings({ collectionsProvider, transaction, now: now() });
  }

  router.get('/listings', async (req, res, next) => {
    try {
      const locationError = validateCoordinates(req.query);
      if (locationError) return fail(res, 400, locationError);
      for (const key of ['q', 'category', 'restaurantId', 'near', 'city', 'locality']) if (req.query[key] !== undefined && (typeof req.query[key] !== 'string' || req.query[key].length > 120)) return fail(res, 400, `${key} must be at most 120 characters.`);
      await ensureFresh();
      const c = await collectionsProvider(), time = now();
      let listings = await c.listings.find({ status: 'ACTIVE', remainingQuantity: { $gt: 0 }, pickupDeadline: { $gt: time } }).sort({ pickupDeadline: 1 }).toArray();
      const search = clean(req.query.q).toLowerCase(), category = clean(req.query.category).toLowerCase(), restaurantId = clean(req.query.restaurantId);
      const normalizePlace = value => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const near = normalizePlace(req.query.near), city = normalizePlace(req.query.city), locality = normalizePlace(req.query.locality);
      const wantsVeg = req.query.vegetarian === 'true' ? true : req.query.vegetarian === 'false' ? false : null;
      if (req.query.vegetarian !== undefined && !['true', 'false', 'unknown'].includes(req.query.vegetarian)) return fail(res, 400, 'vegetarian must be true, false, or unknown.');
      listings = listings.filter(listing => {
        if (search && !`${listing.foodName} ${listing.description} ${listing.restaurant.name} ${listing.category}`.toLowerCase().includes(search)) return false;
        if (category && listing.category.toLowerCase() !== category) return false;
        if (restaurantId && listing.restaurantId !== restaurantId) return false;
        const restaurant = listing.restaurant || {};
        const placeText = normalizePlace([restaurant.name, restaurant.locality, restaurant.city, restaurant.address].filter(Boolean).join(' '));
        if (near && !placeText.includes(near)) return false;
        if (city && normalizePlace(restaurant.city) !== city) return false;
        if (locality && normalizePlace(restaurant.locality) !== locality) return false;
        if (wantsVeg !== null && listing.vegetarian !== wantsVeg) return false;
        if (req.query.vegetarian === 'unknown' && listing.vegetarian !== null) return false;
        return true;
      });
      const ownByListing = new Map();
      const results = [];
      for (const listing of listings) {
        const group = listing.activeGroupId ? await c.groups.findOne({ id: listing.activeGroupId }) : null;
        const own = listing.activeGroupId ? await c.reservations.findOne({ groupPurchaseId: listing.activeGroupId, studentId: req.user.id, status: { $in: RESERVED_STATUSES } }) : null;
        if (own) ownByListing.set(listing.id, own);
        const distanceMeters = haversineMeters({ lat: req.query.lat, lon: req.query.lon }, { lat: listing.restaurant.lat, lon: listing.restaurant.lon });
        if (req.query.radius_m !== undefined && (distanceMeters === null || distanceMeters > Number(req.query.radius_m))) continue;
        results.push(publicListing(listing, group, ownByListing.get(listing.id), distanceMeters));
      }
      const sort = clean(req.query.sort);
      if (sort === 'price') results.sort((a, b) => a.surplusPrice - b.surplusPrice);
      else if (sort === 'discount') results.sort((a, b) => (discount(b) ?? -1) - (discount(a) ?? -1));
      else if (sort === 'distance') results.sort((a, b) => (a.distanceMeters ?? Number.MAX_SAFE_INTEGER) - (b.distanceMeters ?? Number.MAX_SAFE_INTEGER));
      else if (sort === 'deadline') results.sort((a, b) => new Date(a.pickupDeadline) - new Date(b.pickupDeadline));
      else if (sort && sort !== 'recommended') return fail(res, 400, 'sort must be price, discount, distance, deadline, or recommended.');
      res.json({ listings: results, count: results.length });
    } catch (error) { next(error); }
  });

  router.get('/listings/:id', async (req, res, next) => {
    try {
      await ensureFresh();
      const c = await collectionsProvider();
      const listing = await c.listings.findOne({ id: req.params.id });
      if (!listing) return fail(res, 404, 'Surplus listing not found.');
      const own = listing.activeGroupId ? await c.reservations.findOne({ groupPurchaseId: listing.activeGroupId, studentId: req.user.id, status: { $in: RESERVED_STATUSES } }) : null;
      if (listing.status !== 'ACTIVE' && !own) return fail(res, 404, 'Surplus listing is no longer available.');
      const group = listing.activeGroupId ? await c.groups.findOne({ id: listing.activeGroupId }) : null;
      res.json(publicListing(listing, group, own));
    } catch (error) { next(error); }
  });

  router.get('/reservations', async (req, res, next) => {
    try {
      await ensureFresh();
      const c = await collectionsProvider();
      const reservations = await c.reservations.find({ studentId: req.user.id }).sort({ createdAt: -1 }).toArray();
      const result = [];
      for (const reservation of reservations) {
        const [listing, group] = await Promise.all([c.listings.findOne({ id: reservation.listingId }), c.groups.findOne({ id: reservation.groupPurchaseId })]);
        result.push({ ...reservation, restaurant: listing?.restaurant, foodName: listing?.foodName, pickupStartAt: listing?.pickupStartAt, pickupDeadline: listing?.pickupDeadline, group: group ? { id: group.id, orderType: group.orderType || 'GROUP', status: group.status, totalReservedQuantity: group.totalReservedQuantity, minimumQuantity: group.minimumQuantity, participantCount: group.participantIds.length, isOrganizer: group.organizerId === req.user.id } : null });
      }
      res.json(result);
    } catch (error) { next(error); }
  });

  router.put('/listings/:id/reservation', async (req, res, next) => {
    try {
      const quantity = Number(req.body?.quantity);
      if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 99) return fail(res, 400, 'Quantity must be a whole number from 0 to 99. Use 0 to cancel your reservation.');
      const time = now();
      await ensureFresh();
      const result = await transaction(async (c, session) => {
        const listing = await c.listings.findOne({ id: req.params.id }, { session });
        if (!listing) return { error: [404, 'Surplus listing not found.'] };
        if (quantity > 0 && (listing.status !== 'ACTIVE' || new Date(listing.pickupDeadline) <= time || new Date(listing.safeConsumptionDeadline) <= time)) return { error: [409, 'This surplus listing is not accepting reservations.'] };
        if (quantity === 0 && !['ACTIVE', 'PAUSED', 'SOLD_OUT'].includes(listing.status)) return { error: [409, 'This reservation can no longer be cancelled.'] };
        if (listing.maximumPerStudent && quantity > listing.maximumPerStudent) return { error: [400, `Maximum ${listing.maximumPerStudent} per student for this listing.`] };
        const existingGroupId = listing.activeGroupId;
        let group = existingGroupId ? await c.groups.findOne({ id: existingGroupId }, { session }) : null;
        if (group && !ACTIVE_GROUP_STATUSES.includes(group.status)) return { error: [409, 'This listing group is waiting for restaurant confirmation or pickup.'] };
        let previous = group ? await c.reservations.findOne({ groupPurchaseId: group.id, studentId: req.user.id }, { session }) : null;
        const oldQuantity = previous && previous.status === 'RESERVED' ? previous.quantity : 0;
        if (quantity === 0 && oldQuantity === 0) return { listing, group, reservation: null };
        if (!group && quantity > listing.remainingQuantity) return { error: [409, `Only ${listing.remainingQuantity} plates remain available.`] };
        if (quantity > 0 && !group) {
          group = { id: makeId('BBG'), orderType: 'GROUP', listingId: listing.id, restaurantId: listing.restaurantId, organizerId: req.user.id, participantIds: [], totalReservedQuantity: 0, minimumQuantity: listing.minimumQuantity, status: 'OPEN', submittedAt: null, confirmation: null, paymentStatus: 'NOT_STARTED', idempotencyKey: null, createdAt: time, updatedAt: time };
          await c.groups.insertOne(group, { session });
          const attached = await c.listings.updateOne({ id: listing.id, activeGroupId: null, status: 'ACTIVE' }, { $set: { activeGroupId: group.id, updatedAt: time } }, { session });
          if (!attached.matchedCount) {
            await c.groups.deleteOne({ id: group.id }, { session });
            return { error: [409, 'Another student just started this listing group. Refresh and try again.'] };
          }
          listing.activeGroupId = group.id;
        }
        const delta = quantity - oldQuantity;
        if (delta > 0 && delta > listing.remainingQuantity) return { error: [409, `Only ${listing.remainingQuantity} plates remain available.`] };
        if (delta !== 0) {
          const remaining = listing.remainingQuantity - delta, reserved = listing.reservedQuantity + delta;
          const status = remaining <= 0 ? 'SOLD_OUT' : listing.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
          const updated = await c.listings.updateOne({ id: listing.id, remainingQuantity: listing.remainingQuantity, status: listing.status }, { $inc: { reservedQuantity: delta, remainingQuantity: -delta }, $set: { status, updatedAt: time } }, { session });
          if (!updated.matchedCount) return { error: [409, 'Inventory changed while you were reserving. Refresh and try again.'] };
          listing.remainingQuantity = remaining; listing.reservedQuantity = reserved; listing.status = status;
          group.totalReservedQuantity += delta;
          group.participantIds = quantity > 0 ? [...new Set([...group.participantIds, req.user.id])] : group.participantIds.filter(id => id !== req.user.id);
          if (group.organizerId === req.user.id && quantity === 0 && group.participantIds.length) group.organizerId = group.participantIds[0];
          if (!group.totalReservedQuantity) { group.status = 'CANCELLED'; listing.activeGroupId = null; }
          else group.status = group.totalReservedQuantity >= group.minimumQuantity ? 'MINIMUM_REACHED' : 'OPEN';
          group.updatedAt = time;
          await c.groups.updateOne({ id: group.id }, { $set: { totalReservedQuantity: group.totalReservedQuantity, participantIds: group.participantIds, organizerId: group.organizerId, status: group.status, updatedAt: time } }, { session });
          if (!group.totalReservedQuantity) await c.listings.updateOne({ id: listing.id }, { $set: { activeGroupId: null, status: remaining > 0 ? (listing.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE') : 'SOLD_OUT', updatedAt: time } }, { session });
          await c.audits.insertOne(auditDoc({ listingId: listing.id, action: quantity === 0 ? 'RESERVATION_CANCELLED' : oldQuantity ? 'RESERVATION_UPDATED' : 'RESERVATION_CREATED', quantityChange: 0, reservedChange: delta, actorId: req.user.id, reason: quantity === 0 ? 'Student cancelled before group submission.' : 'Student reservation quantity changed.', createdAt: time }), { session });
        }
        let reservation = previous;
        if (quantity === 0 && previous) {
          await c.reservations.updateOne({ id: previous.id }, { $set: { status: 'CANCELLED', updatedAt: time } }, { session });
          reservation = { ...previous, status: 'CANCELLED', updatedAt: time };
        } else if (quantity > 0) {
          const record = { ...(previous || { id: makeId('BBR'), createdAt: time, studentId: req.user.id, groupPurchaseId: group.id, listingId: listing.id, restaurantId: listing.restaurantId }), studentName: req.user.name, quantity, unitPrice: listing.surplusPrice, total: Math.round(quantity * listing.surplusPrice * 100) / 100, status: 'RESERVED', paymentStatus: 'NOT_STARTED', updatedAt: time };
          if (previous) await c.reservations.updateOne({ id: previous.id }, { $set: record }, { session }); else await c.reservations.insertOne(record, { session });
          reservation = record;
        }
        return { listing, group, reservation };
      });
      if (result.error) return fail(res, ...result.error);
      const listingView = publicListing(result.listing, result.group, result.reservation);
      res.json({ listing: listingView, reservation: result.reservation ? { id: result.reservation.id, quantity: result.reservation.quantity, total: result.reservation.total, status: result.reservation.status, paymentStatus: result.reservation.paymentStatus } : null });
    } catch (error) { next(error); }
  });

  router.post('/listings/:id/solo-order', async (req, res, next) => {
    try {
      const key = clean(req.get('idempotency-key'));
      const quantity = Number(req.body?.quantity ?? 1);
      if (!/^[A-Za-z0-9_-]{12,100}$/.test(key)) return fail(res, 400, 'Provide a valid Idempotency-Key.');
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) return fail(res, 400, 'Quantity must be a whole number from 1 to 99.');
      const time = now();
      await ensureFresh();
      const result = await transaction(async (c, session) => {
        const existingGroup = await c.groups.findOne({ organizerId: req.user.id, soloOrderKey: key }, { session });
        if (existingGroup) {
          const reservation = await c.reservations.findOne({ groupPurchaseId: existingGroup.id, studentId: req.user.id }, { session });
          const listing = await c.listings.findOne({ id: existingGroup.listingId }, { session });
          return { replay: true, group: existingGroup, reservation, listing };
        }
        const listing = await c.listings.findOne({ id: req.params.id }, { session });
        if (!listing) return { error: [404, 'Surplus listing not found.'] };
        if (listing.status !== 'ACTIVE' || new Date(listing.pickupDeadline) <= time || new Date(listing.safeConsumptionDeadline) <= time) return { error: [409, 'This surplus listing is not accepting solo orders.'] };
        const prior = await c.reservations.find({ listingId: listing.id, studentId: req.user.id, status: { $in: RESERVED_STATUSES } }, { session }).toArray();
        const existingQuantity = prior.reduce((sum, reservation) => sum + Number(reservation.quantity || 0), 0);
        if (listing.maximumPerStudent && existingQuantity + quantity > listing.maximumPerStudent) return { error: [400, `Maximum ${listing.maximumPerStudent} per student for this listing.`] };
        if (quantity > listing.remainingQuantity) return { error: [409, `Only ${listing.remainingQuantity} plates remain available.`] };
        const remaining = listing.remainingQuantity - quantity;
        const stock = await c.listings.updateOne({ id: listing.id, status: 'ACTIVE', remainingQuantity: listing.remainingQuantity }, { $inc: { remainingQuantity: -quantity, reservedQuantity: quantity }, $set: { status: remaining ? 'ACTIVE' : 'SOLD_OUT', updatedAt: time } }, { session });
        if (!stock.matchedCount) return { error: [409, 'Inventory changed while you were ordering. Refresh and try again.'] };
        const group = { id: makeId('BBG'), orderType: 'SOLO', listingId: listing.id, restaurantId: listing.restaurantId, organizerId: req.user.id, participantIds: [req.user.id], totalReservedQuantity: quantity, minimumQuantity: 1, status: 'PENDING_RESTAURANT_CONFIRMATION', submittedAt: time, confirmation: null, paymentStatus: 'NOT_STARTED', soloOrderKey: key, createdAt: time, updatedAt: time };
        const reservation = { id: makeId('BBR'), studentId: req.user.id, studentName: req.user.name, groupPurchaseId: group.id, listingId: listing.id, restaurantId: listing.restaurantId, quantity, unitPrice: listing.surplusPrice, total: Math.round(quantity * listing.surplusPrice * 100) / 100, status: 'RESERVED', paymentStatus: 'NOT_STARTED', createdAt: time, updatedAt: time };
        await c.groups.insertOne(group, { session });
        await c.reservations.insertOne(reservation, { session });
        await c.audits.insertOne(auditDoc({ listingId: listing.id, action: 'SOLO_ORDER_SUBMITTED', quantityChange: 0, reservedChange: quantity, actorId: req.user.id, reason: 'Student solo order submitted for restaurant confirmation.', createdAt: time }), { session });
        return { replay: false, group, reservation, listing: { ...listing, remainingQuantity: remaining, reservedQuantity: listing.reservedQuantity + quantity, status: remaining ? 'ACTIVE' : 'SOLD_OUT' } };
      });
      if (result.error) return fail(res, ...result.error);
      res.status(result.replay ? 200 : 202).json({ orderType: 'SOLO', id: result.group.id, status: result.group.status, paymentStatus: result.reservation?.paymentStatus || result.group.paymentStatus, listing: publicListing(result.listing, result.group, result.reservation), reservation: result.reservation && { id: result.reservation.id, quantity: result.reservation.quantity, total: result.reservation.total, status: result.reservation.status, paymentStatus: result.reservation.paymentStatus }, message: 'Solo order sent to the restaurant for confirmation. No payment has been collected.' });
    } catch (error) { next(error); }
  });

  router.get('/groups/:id', async (req, res, next) => {
    try {
      await ensureFresh();
      const c = await collectionsProvider(), group = await c.groups.findOne({ id: req.params.id });
      if (!group) return fail(res, 404, 'Group purchase not found.');
      const reservation = await c.reservations.findOne({ groupPurchaseId: group.id, studentId: req.user.id });
      if (!reservation) return fail(res, 404, 'Group purchase not found or you are not a participant.');
      const listing = await c.listings.findOne({ id: group.listingId });
      res.json({ id: group.id, orderType: group.orderType || 'GROUP', listing: listing ? publicListing(listing, group, reservation) : null, status: group.status, totalReservedQuantity: group.totalReservedQuantity, minimumQuantity: group.minimumQuantity, participantCount: group.participantIds.length, organizer: group.organizerId === req.user.id, createdAt: group.createdAt, submittedAt: group.submittedAt, confirmation: group.confirmation, paymentStatus: group.paymentStatus, pickupReadyAt: group.pickupReadyAt });
    } catch (error) { next(error); }
  });

  router.post('/groups/:id/submit', async (req, res, next) => {
    try {
      const key = clean(req.get('idempotency-key'));
      if (!/^[A-Za-z0-9_-]{12,100}$/.test(key)) return fail(res, 400, 'Provide a valid Idempotency-Key.');
      const time = now();
      const group = await transaction(async (c, session) => {
        const current = await c.groups.findOne({ id: req.params.id }, { session });
        if (!current) return { error: [404, 'Group purchase not found.'] };
        if (current.organizerId !== req.user.id) return { error: [403, 'Only the group organizer can submit for restaurant confirmation.'] };
        if (current.status === 'PENDING_RESTAURANT_CONFIRMATION' && current.idempotencyKey === key) return current;
        if (current.status !== 'MINIMUM_REACHED') return { error: [409, 'The group minimum must be reached before restaurant review.'] };
        const listing = await c.listings.findOne({ id: current.listingId }, { session });
        if (!listing || listing.status === 'EXPIRED' || listing.status === 'CANCELLED' || new Date(listing.pickupDeadline) <= time) return { error: [409, 'This surplus listing has expired or closed.'] };
        const updated = await c.groups.updateOne({ id: current.id, status: 'MINIMUM_REACHED' }, { $set: { status: 'PENDING_RESTAURANT_CONFIRMATION', idempotencyKey: key, submittedAt: time, updatedAt: time } }, { session });
        if (!updated.matchedCount) return { error: [409, 'Group status changed. Refresh and try again.'] };
        await c.audits.insertOne(auditDoc({ listingId: listing.id, action: 'GROUP_SUBMITTED', actorId: req.user.id, reason: 'Group reached its minimum and awaits restaurant confirmation.', createdAt: time }), { session });
        return { ...current, status: 'PENDING_RESTAURANT_CONFIRMATION', idempotencyKey: key, submittedAt: time, updatedAt: time };
      });
      if (group.error) return fail(res, ...group.error);
      res.status(202).json({ id: group.id, status: group.status, totalReservedQuantity: group.totalReservedQuantity, minimumQuantity: group.minimumQuantity, participantCount: group.participantIds.length, message: 'Submitted to the restaurant for confirmation. Minimum quantity is not restaurant confirmation.' });
    } catch (error) { next(error); }
  });

  return router;
}

function discount(listing) { return listing.originalPrice && listing.originalPrice > listing.surplusPrice ? (listing.originalPrice - listing.surplusPrice) / listing.originalPrice : null; }
