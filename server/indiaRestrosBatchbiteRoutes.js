import express from 'express';
import crypto from 'node:crypto';
import { indiaRestrosBatchbiteStore as defaultStore } from './indiaRestrosBatchbiteStore.js';
import { indiaRestrosRequest as defaultIndiaRestrosRequest } from './indiaRestrosService.js';

const fail = (res, status, message) => res.status(status).json({ error: message });
const clean = value => typeof value === 'string' ? value.trim() : '';
const uniqueKey = () => crypto.randomBytes(6).toString('base64url').toUpperCase();
const id = prefix => `${prefix}-${crypto.randomUUID()}`;
const money = value => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) / 100 : null;
};
const listFrom = value => {
  if (Array.isArray(value)) return value;
  for (const key of ['results', 'restaurants', 'items', 'menu', 'sections', 'categories', 'dishes', 'menu_items', 'data']) {
    const child = value?.[key];
    if (Array.isArray(child)) return child;
    if (child && typeof child === 'object') {
      const nested = listFrom(child);
      if (nested.length) return nested;
    }
  }
  return [];
};
const restaurantFrom = value => value?.restaurant || value?.data?.restaurant || value?.data || value;
function restaurantSnapshot(value, restaurantId) {
  const item = restaurantFrom(value) || {};
  const address = item.address;
  return {
    id: String(item.id ?? item.restaurant_id ?? item.restaurantId ?? restaurantId),
    name: clean(item.name || item.restaurant_name) || 'Restaurant',
    address: typeof address === 'string' ? address : address?.formatted || address?.label || Object.values(address || {}).filter(v => typeof v === 'string').join(', '),
    locality: clean(item.locality || item.area),
    city: clean(item.city),
    image: item.photo || item.photo_url || item.image_url || item.image || item.photos?.[0]?.url || item.photos?.[0]?.thumb || '',
    rating: item.rating_external?.value ?? item.rating ?? item.avg_rating ?? null,
    distance: Number.isFinite(Number(item.dist_m)) ? Number(item.dist_m) : null,
    cuisines: Array.isArray(item.cuisines) ? item.cuisines : item.cuisine ? [item.cuisine] : [],
    openNow: typeof item.open_now === 'boolean' ? item.open_now : null,
    source: 'IndiaRestros',
    capturedAt: new Date().toISOString()
  };
}

function optionId(option) {
  const value = option?.id ?? option?.variation_id ?? option?.option_id ?? option?.addon_id ?? option?.code;
  return value == null || value === '' ? '' : String(value);
}
function optionGroups(item) {
  const raw = item.variants || item.variant_groups || item.variantGroups || item.variations || item.variantsV2 || [];
  if (!Array.isArray(raw)) return [];
  return raw.map((group, index) => {
    const options = group?.options || group?.variations || group?.items || group?.values || [];
    return {
      id: String(group?.id ?? group?.group_id ?? group?.groupId ?? group?.name ?? `group-${index}`),
      name: clean(group?.name || group?.title) || 'Choose an option',
      required: group?.required === true || group?.is_required === true || group?.mandatory === true,
      options: Array.isArray(options) ? options.map(option => {
        const delta = option?.price_delta ?? option?.additional_price ?? option?.add_price;
        const rawPrice = delta ?? option?.price ?? option?.price_inr ?? option?.amount;
        const mode = clean(option?.price_mode || group?.price_mode || group?.priceMode).toLowerCase();
        return { id: optionId(option), name: clean(option?.name || option?.title || option?.label), price: money(rawPrice), priceMode: delta != null || ['additional', 'delta'].includes(mode) ? 'additional' : 'absolute' };
      }).filter(option => option.id && option.name) : []
    };
  }).filter(group => group.options.length);
}
function addonsFor(item) {
  const raw = item.addons || item.add_ons || item.addOns || item.extras || [];
  return Array.isArray(raw) ? raw.map(addon => ({ id: optionId(addon), name: clean(addon?.name || addon?.title || addon?.label), price: money(addon?.price ?? addon?.price_inr ?? addon?.amount) })).filter(addon => addon.id && addon.name) : [];
}
function flattenMenu(value) {
  const result = [];
  const visit = (node, section = 'Menu') => {
    if (Array.isArray(node)) { for (const child of node) visit(child, section); return; }
    if (!node || typeof node !== 'object') return;
    const raw = node.item || (node.dish && typeof node.dish === 'object' ? node.dish : node);
    const name = clean(raw.name || raw.dish_name || raw.title);
    const dishId = raw.id ?? raw.menu_item_id ?? raw.dish_id ?? raw.item_id;
    const price = money(raw.price ?? raw.price_inr ?? raw.amount);
    const childKeys = ['sections', 'categories', 'items', 'menu_items', 'menuItems', 'dishes'];
    const children = childKeys.flatMap(key => Array.isArray(raw[key]) ? raw[key] : []);
    if (name && dishId != null && price !== null) {
      result.push({
        id: String(dishId), name, description: clean(raw.description || raw.desc), section: clean(raw.section || raw.category || raw.category_name || (dishId == null ? raw.name : '')) || section,
        price, image: raw.photo || raw.image_url || raw.image || raw.imageUrl || '',
        veg: typeof raw.veg === 'boolean' ? raw.veg : typeof raw.is_veg === 'boolean' ? raw.is_veg : null,
        variants: optionGroups(raw), addons: addonsFor(raw), source: raw
      });
      return;
    }
    for (const key of ['sections', 'categories']) if (Array.isArray(node[key])) for (const child of node[key]) visit(child, clean(child?.name || child?.title) || section);
    for (const key of ['items', 'menu_items', 'menuItems', 'dishes', 'data', 'menu']) if (Array.isArray(node[key]) || node[key] && typeof node[key] === 'object') visit(node[key], clean(node.name || node.title) || section);
    if (!children.length && !name) return;
    if (name && !children.length && dishId == null) result.push({ id: '', name, description: clean(raw.description || raw.desc), section, price, image: '', veg: null, variants: [], addons: [], source: raw });
  };
  visit(value);
  const seen = new Set();
  return result.filter(item => {
    const key = item.id ? `${item.id}:${item.section}` : `${item.name}:${item.section}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function menuPayload(value) {
  const root = value?.data || value;
  return { items: flattenMenu(root), updatedAt: root?.updated || root?.updated_at || root?.date || null, source: root?.source || root?.provenance || null };
}
function normalizeRequestedItems(requested, menu) {
  if (!Array.isArray(requested) || requested.length > 60) throw Object.assign(new Error('Selections must be a list of at most 60 menu items.'), { status: 400 });
  const menuById = new Map(menu.filter(item => item.id).map(item => [item.id, item]));
  const seen = new Set();
  return requested.map(entry => {
    const menuItemId = clean(entry?.menuItemId || entry?.menu_item_id || entry?.dishId);
    const quantity = Number(entry?.quantity);
    if (!menuItemId || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) throw Object.assign(new Error('Every selection needs a listed menu item ID and a quantity from 1 to 99.'), { status: 400 });
    const item = menuById.get(menuItemId);
    if (!item) throw Object.assign(new Error('A selected dish is no longer listed on this restaurant menu.'), { status: 409 });
    const rawVariants = Array.isArray(entry.variants) ? entry.variants : Array.isArray(entry.variantSelections) ? entry.variantSelections : [];
    if (rawVariants.length && !item.variants.length) throw Object.assign(new Error(`${item.name} has no listed variants.`), { status: 400 });
    const variants = rawVariants.map(selection => {
      const groupId = clean(selection?.groupId || selection?.group_id);
      const selectedId = clean(selection?.optionId || selection?.id || selection?.variation_id);
      const group = item.variants.find(optionGroup => optionGroup.id === groupId);
      const option = group?.options.find(candidate => candidate.id === selectedId);
      if (!group || !option) throw Object.assign(new Error('Choose only variants currently listed for this menu item.'), { status: 400 });
      return { groupId: group.id, groupName: group.name, optionId: option.id, name: option.name, price: option.price, priceMode: option.priceMode };
    });
    if (new Set(variants.map(value => value.groupId)).size !== variants.length) throw Object.assign(new Error('Choose at most one variant per option group.'), { status: 400 });
    for (const group of item.variants) if (group.required && !variants.some(value => value.groupId === group.id)) throw Object.assign(new Error(`Choose an option for ${group.name}.`), { status: 400 });
    const rawAddons = Array.isArray(entry.addonIds) ? entry.addonIds : Array.isArray(entry.addons) ? entry.addons.map(addon => typeof addon === 'string' ? addon : addon?.id || addon?.addon_id) : [];
    if (rawAddons.length && !item.addons.length) throw Object.assign(new Error(`${item.name} has no listed add-ons.`), { status: 400 });
    const addons = rawAddons.map(addonId => {
      const addon = item.addons.find(candidate => candidate.id === String(addonId));
      if (!addon) throw Object.assign(new Error('Choose only add-ons currently listed for this menu item.'), { status: 400 });
      return { id: addon.id, name: addon.name, price: addon.price };
    });
    if (new Set(addons.map(addon => addon.id)).size !== addons.length) throw Object.assign(new Error('The same add-on cannot be selected twice.'), { status: 400 });
    if (variants.some(option => option.price == null)) throw Object.assign(new Error(`The selected ${item.name} variant has no listed price.`), { status: 409 });
    if (addons.some(addon => addon.price == null)) throw Object.assign(new Error(`A selected ${item.name} add-on has no listed price.`), { status: 409 });
    const absoluteVariants = variants.filter(option => option.priceMode === 'absolute');
    if (absoluteVariants.length > 1) throw Object.assign(new Error(`The listed prices for ${item.name} variants cannot be combined safely.`), { status: 409 });
    const unitPrice = money((absoluteVariants[0]?.price ?? item.price) + variants.filter(option => option.priceMode === 'additional').reduce((sum, option) => sum + option.price, 0) + addons.reduce((sum, addon) => sum + addon.price, 0));
    const identity = JSON.stringify([menuItemId, variants.map(value => [value.groupId, value.optionId]).sort(), addons.map(value => value.id).sort()]);
    if (seen.has(identity)) throw Object.assign(new Error('Combine identical dish and option selections into one quantity.'), { status: 400 });
    seen.add(identity);
    return { identity, menuItemId, name: item.name, description: item.description, section: item.section, image: item.image, veg: item.veg, quantity, unitPrice, subtotal: money(unitPrice * quantity), variants, addons };
  });
}
function cartFor(group) {
  const items = new Map();
  for (const member of group.members) for (const selection of member.selections || []) {
    const current = items.get(selection.identity) || { ...selection, quantity: 0, subtotal: 0, contributions: [] };
    current.quantity += selection.quantity;
    current.subtotal = money(current.subtotal + selection.subtotal);
    current.contributions.push({ studentId: member.studentId, student: member.name, quantity: selection.quantity, subtotal: selection.subtotal });
    items.set(selection.identity, current);
  }
  const rows = [...items.values()];
  return { items: rows, quantity: rows.reduce((sum, item) => sum + item.quantity, 0), total: money(rows.reduce((sum, item) => sum + item.subtotal, 0)) };
}
function groupView(group, viewerId, preview = false) {
  const organizer = group.organizerId === viewerId;
  const member = group.members.find(item => item.studentId === viewerId);
  if (preview) return { id: group.id, name: group.name, description: group.description, inviteCode: group.inviteCode, inviteLink: `/?batchbiteGroup=${encodeURIComponent(group.inviteCode)}`, restaurant: group.restaurant, organizer: group.organizerName, status: group.status, memberCount: group.members.length, joined: Boolean(member) };
  return {
    id: group.id, name: group.name, description: group.description, inviteCode: group.inviteCode,
    inviteLink: `/?batchbiteGroup=${encodeURIComponent(group.inviteCode)}`,
    restaurant: group.restaurant, organizer: group.organizerName, status: group.status,
    createdAt: group.createdAt, updatedAt: group.updatedAt,
    order: organizer ? group.order || null : group.order ? { id: group.order.id, status: group.order.status, createdAt: group.order.createdAt, note: group.order.note } : null,
    viewerOrganizer: organizer, viewerMember: Boolean(member), revision: group.revision,
    members: group.members.map(item => ({
      name: item.name, isViewer: item.studentId === viewerId, isOrganizer: item.studentId === group.organizerId,
      selections: organizer || item.studentId === viewerId ? item.selections : undefined,
      quantity: organizer || item.studentId === viewerId ? (item.selections || []).reduce((n, selection) => n + selection.quantity, 0) : undefined,
      contribution: organizer || item.studentId === viewerId ? money((item.selections || []).reduce((n, selection) => n + selection.subtotal, 0)) : undefined,
      updatedAt: item.updatedAt
    })),
    ...(organizer ? { consolidatedCart: group.lockedCart || cartFor(group), fullSelections: group.members.map(item => ({ studentId: item.studentId, student: item.name, items: item.selections })) } : {}),
    ...(member ? { ownSelections: member.selections || [], ownContribution: money((member.selections || []).reduce((n, selection) => n + selection.subtotal, 0)) } : {})
  };
}
function requestHash(value) { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function nextRevision(group, change) { return { ...group, ...change, revision: group.revision + 1, updatedAt: new Date().toISOString() }; }

export function createIndiaRestrosBatchbiteRouter({ store = defaultStore, indiaRestrosRequest = defaultIndiaRestrosRequest } = {}) {
  const router = express.Router();

  router.get('/groups', async (req, res, next) => {
    try { res.json((await store.listForStudent(req.user.id)).map(group => groupView(group, req.user.id))); }
    catch (error) { next(error); }
  });

  router.post('/groups', async (req, res, next) => {
    try {
      const name = clean(req.body?.name), description = clean(req.body?.description), restaurantId = clean(req.body?.restaurantId);
      const creationKey = clean(req.get('idempotency-key'));
      if (name.length < 2 || name.length > 60) return fail(res, 400, 'Group name must be 2 to 60 characters.');
      if (description.length > 300) return fail(res, 400, 'Group description must be at most 300 characters.');
      if (!restaurantId || restaurantId.length > 160) return fail(res, 400, 'Choose a valid IndiaRestros restaurant.');
      if (!/^[A-Za-z0-9_-]{12,100}$/.test(creationKey)) return fail(res, 400, 'A valid Idempotency-Key header is required.');
      const fingerprint = requestHash({ name, description, restaurantId });
      const prior = await store.getByCreationKey(req.user.id, creationKey);
      if (prior) return prior.createFingerprint === fingerprint ? res.json(groupView(prior, req.user.id)) : fail(res, 409, 'This idempotency key was already used for a different group.');
      const details = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(restaurantId)}`);
      const restaurant = restaurantSnapshot(details, restaurantId);
      if (restaurant.id !== restaurantId) return fail(res, 400, 'That restaurant ID does not match the IndiaRestros listing.');
      let inviteCode;
      do { inviteCode = `BB-${uniqueKey()}`; } while (await store.getByInvite(inviteCode));
      const now = new Date().toISOString();
      const group = {
        id: id('BBIR'), name, description, inviteCode, organizerId: req.user.id, organizerName: req.user.name,
        restaurant, memberIds: [req.user.id], members: [{ studentId: req.user.id, name: req.user.name, selections: [], updatedAt: now }],
        status: 'OPEN', revision: 0, order: null, lockedCart: null, creationKey,
        createFingerprint: fingerprint, createdAt: now, updatedAt: now
      };
      const inserted = await store.insert(group);
      if (!inserted) {
        const duplicate = await store.getByCreationKey(req.user.id, creationKey);
        return duplicate?.createFingerprint === fingerprint ? res.json(groupView(duplicate, req.user.id)) : fail(res, 409, 'That group already exists or its invite code collided. Please try again.');
      }
      res.status(201).json(groupView(group, req.user.id));
    } catch (error) { next(error); }
  });

  router.get('/groups/invite/:code', async (req, res, next) => {
    try {
      const value = clean(req.params.code);
      const group = await store.getByInvite(value.toUpperCase()) || await store.getById(value);
      group ? res.json(groupView(group, req.user.id, true)) : fail(res, 404, 'No IndiaRestros BatchBite group matches that invite code.');
    } catch (error) { next(error); }
  });

  router.post('/groups/join/:code', async (req, res, next) => {
    try {
      const value = clean(req.params.code);
      const group = await store.getByInvite(value.toUpperCase()) || await store.getById(value);
      if (!group) return fail(res, 404, 'Group not found.');
      if (group.members.some(member => member.studentId === req.user.id)) return res.json(groupView(group, req.user.id));
      if (group.status !== 'OPEN') return fail(res, 409, 'This group is locked and cannot accept new members.');
      const next = nextRevision(group, { memberIds: [...group.memberIds, req.user.id], members: [...group.members, { studentId: req.user.id, name: req.user.name, selections: [], updatedAt: new Date().toISOString() }] });
      const saved = await store.compareAndSwap(group.id, group.revision, next);
      if (!saved) return fail(res, 409, 'The group changed while you were joining. Reload and try again.');
      res.json(groupView(next, req.user.id));
    } catch (error) { next(error); }
  });

  router.get('/groups/:id/menu', async (req, res, next) => {
    try {
      const group = await store.getById(req.params.id);
      if (!group || !group.memberIds.includes(req.user.id)) return fail(res, 404, 'Group not found or you are not a member.');
      const raw = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(group.restaurant.id)}/menu`);
      const result = menuPayload(raw);
      const query = clean(req.query.q).toLowerCase();
      res.json({ ...result, items: query ? result.items.filter(item => `${item.name} ${item.description} ${item.section}`.toLowerCase().includes(query)) : result.items });
    } catch (error) { next(error); }
  });

  router.get('/groups/:id', async (req, res, next) => {
    try {
      const group = await store.getById(req.params.id);
      group?.memberIds.includes(req.user.id) ? res.json(groupView(group, req.user.id)) : fail(res, 404, 'Group not found or you are not a member.');
    } catch (error) { next(error); }
  });

  router.put('/groups/:id/selections', async (req, res, next) => {
    try {
      const group = await store.getById(req.params.id);
      if (!group || !group.memberIds.includes(req.user.id)) return fail(res, 404, 'Group not found or you are not a member.');
      if (group.status !== 'OPEN') return fail(res, 409, 'Selections are locked. Ask the organizer to reopen the group.');
      const raw = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(group.restaurant.id)}/menu`);
      const selections = normalizeRequestedItems(req.body?.items, menuPayload(raw).items);
      const members = group.members.map(member => member.studentId === req.user.id ? { ...member, selections, updatedAt: new Date().toISOString() } : member);
      const next = nextRevision(group, { members });
      if (!await store.compareAndSwap(group.id, group.revision, next)) return fail(res, 409, 'The group changed while you were saving. Reload and try again.');
      res.json(groupView(next, req.user.id));
    } catch (error) { if (error.status) fail(res, error.status, error.message); else next(error); }
  });

  async function refreshGroup(req, res, next, lock = false) {
    try {
      const group = await store.getById(req.params.id);
      if (!group) return fail(res, 404, 'Group not found.');
      if (group.organizerId !== req.user.id) return fail(res, 403, 'Only the organizer can manage the consolidated cart.');
      if (group.status !== 'OPEN') return fail(res, 409, 'Only an open group can refresh or lock its cart.');
      const raw = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(group.restaurant.id)}/menu`);
      const menu = menuPayload(raw).items;
      const members = group.members.map(member => ({ ...member, selections: normalizeRequestedItems((member.selections || []).map(item => ({ menuItemId: item.menuItemId, quantity: item.quantity, variants: item.variants.map(v => ({ groupId: v.groupId, optionId: v.optionId })), addonIds: item.addons.map(v => v.id) })), menu), updatedAt: new Date().toISOString() }));
      const cart = cartFor({ ...group, members });
      if (lock && !cart.quantity) return fail(res, 400, 'Members must select at least one menu item before the group is locked.');
      const updated = { members, ...(lock ? { status: 'LOCKED', lockedAt: new Date().toISOString(), lockedCart: cart } : {}) };
      const next = nextRevision(group, updated);
      if (!await store.compareAndSwap(group.id, group.revision, next)) return fail(res, 409, 'A member changed their selection during refresh. Reload and try again.');
      res.json(groupView(next, req.user.id));
    } catch (error) { if (error.status) fail(res, error.status, error.message); else next(error); }
  }

  router.post('/groups/:id/refresh', (req, res, next) => refreshGroup(req, res, next, false));
  router.post('/groups/:id/lock', (req, res, next) => refreshGroup(req, res, next, true));

  router.post('/groups/:id/reopen', async (req, res, next) => {
    try {
      const group = await store.getById(req.params.id);
      if (!group) return fail(res, 404, 'Group not found.');
      if (group.organizerId !== req.user.id) return fail(res, 403, 'Only the organizer can reopen this group.');
      if (group.status !== 'LOCKED' || group.order) return fail(res, 409, 'Only a locked group without a submitted order can be reopened.');
      const next = nextRevision(group, { status: 'OPEN', lockedAt: null, lockedCart: null });
      if (!await store.compareAndSwap(group.id, group.revision, next)) return fail(res, 409, 'The group changed. Reload and try again.');
      res.json(groupView(next, req.user.id));
    } catch (error) { next(error); }
  });

  router.post('/groups/:id/orders', async (req, res, next) => {
    try {
      const group = await store.getById(req.params.id);
      if (!group) return fail(res, 404, 'Group not found.');
      if (group.organizerId !== req.user.id) return fail(res, 403, 'Only the organizer can submit the group order request.');
      const key = clean(req.get('idempotency-key'));
      if (!/^[A-Za-z0-9_-]{12,100}$/.test(key)) return fail(res, 400, 'A valid Idempotency-Key header is required.');
      if (group.order) return group.order.idempotencyKey === key ? res.json(group.order) : fail(res, 409, 'This group already has a submitted order request.');
      if (group.status !== 'LOCKED') return fail(res, 409, 'Lock the group cart before submitting its order request.');
      const raw = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(group.restaurant.id)}/menu`);
      const menu = menuPayload(raw).items;
      const members = group.members.map(member => ({ ...member, selections: normalizeRequestedItems((member.selections || []).map(item => ({ menuItemId: item.menuItemId, quantity: item.quantity, variants: item.variants.map(v => ({ groupId: v.groupId, optionId: v.optionId })), addonIds: item.addons.map(v => v.id) })), menu) }));
      const refreshedCart = cartFor({ ...group, members });
      if (JSON.stringify(refreshedCart.items.map(item => [item.identity, item.unitPrice, item.quantity])) !== JSON.stringify((group.lockedCart?.items || []).map(item => [item.identity, item.unitPrice, item.quantity]))) return fail(res, 409, 'Menu prices or selections changed. Reopen and refresh the cart before submitting.');
      if (!refreshedCart.quantity) return fail(res, 400, 'Members must select at least one menu item before submission.');
      const now = new Date().toISOString();
      const order = {
        id: id('BBORDER'), orderType: 'BATCHBITE', groupId: group.id, organizerId: group.organizerId,
        restaurant: group.restaurant, memberSelections: members.map(member => ({ studentId: member.studentId, student: member.name, items: member.selections, contribution: money(member.selections.reduce((sum, item) => sum + item.subtotal, 0)) })),
        cart: refreshedCart, status: 'REQUESTED', paymentStatus: 'NOT_STARTED', idempotencyKey: key,
        createdAt: now, note: 'CampusBite group order request. It has not been sent to or confirmed by the restaurant.'
      };
      const next = nextRevision(group, { members, order, status: 'REQUESTED', lockedCart: refreshedCart });
      if (!await store.compareAndSwap(group.id, group.revision, next)) {
        const current = await store.getById(group.id);
        return current?.order?.idempotencyKey === key ? res.json(current.order) : fail(res, 409, 'The group changed while submitting. Reload and try again.');
      }
      res.status(201).json(order);
    } catch (error) { if (error.status) fail(res, error.status, error.message); else next(error); }
  });

  router.post('/groups/:id/leave', async (req, res, next) => {
    try {
      const group = await store.getById(req.params.id);
      if (!group || !group.memberIds.includes(req.user.id)) return fail(res, 404, 'Group not found or you are not a member.');
      if (group.status !== 'OPEN') return fail(res, 409, 'Members can leave only while the group is open.');
      const organizerLeaves = group.organizerId === req.user.id;
      const members = organizerLeaves ? group.members : group.members.filter(member => member.studentId !== req.user.id);
      const next = nextRevision(group, { members, memberIds: members.map(member => member.studentId), ...(organizerLeaves ? { status: 'CANCELLED' } : {}) });
      if (!await store.compareAndSwap(group.id, group.revision, next)) return fail(res, 409, 'The group changed. Reload and try again.');
      res.json(groupView(next, req.user.id, true));
    } catch (error) { next(error); }
  });

  return router;
}

export default createIndiaRestrosBatchbiteRouter();
