import crypto from 'node:crypto';
import express from 'express';
import { inspectDb, transact } from '../store.js';
import { indiaRestrosRequest } from '../indiaRestrosService.js';

const MOCK_ADDRESS_ID = 'mock-campus-address';
const routerError = (res, status, message) => res.status(status).json({ error: message });
const cleanString = value => typeof value === 'string' ? value.trim() : '';
const validQuantity = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 100;
const groupId = () => `SBG-${crypto.randomUUID()}`;

function publicGroup(group, viewerId, mode) {
  const { organizerId, cartId, cartFingerprint, selectionRevision, members, ...visible } = group;
  return {
    ...visible,
    members: members.map(({ studentId, ...member }) => ({
      ...member,
      isViewer: studentId === viewerId
    })),
    viewerOrganizer: organizerId === viewerId,
    viewerMember: members.some(member => member.studentId === viewerId),
    mode,
    mock: mode === 'mock',
    inviteLink: `/?swiggyGroup=${encodeURIComponent(group.inviteCode)}`
  };
}

function lookupVariantGroups(item) {
  if (Array.isArray(item.variantsV2)) {
    return item.variantsV2.map(group => ({
      id: group.groupId,
      options: Array.isArray(group.variations) ? group.variations : []
    }));
  }
  if (Array.isArray(item.variations)) {
    const groups = new Map();
    for (const option of item.variations) {
      if (typeof option.groupId !== 'string' || typeof option.id !== 'string') continue;
      if (!groups.has(option.groupId)) groups.set(option.groupId, []);
      groups.get(option.groupId).push(option);
    }
    return [...groups].map(([id, options]) => ({ id, options }));
  }
  return [];
}

function validateVariants(item, requested) {
  const groups = lookupVariantGroups(item);
  const selections = Array.isArray(requested) ? requested : [];
  if (!groups.length) {
    if (item.hasVariants || selections.length) {
      throw Object.assign(new Error('This dish has variants that cannot be safely validated.'), { status: 409 });
    }
    return [];
  }
  if (selections.length !== groups.length) {
    throw Object.assign(new Error('Choose one available variant from each required group.'), { status: 400 });
  }

  const selectedByGroup = new Map();
  for (const group of groups) {
    const selected = selections.find(option => option?.groupId === group.id);
    const option = group.options.find(candidate => candidate.id === selected?.variationId);
    if (!selected || !option || selectedByGroup.has(group.id) ||
        (option.inStock !== undefined && Number(option.inStock) <= 0)) {
      throw Object.assign(new Error('A selected dish variant is no longer available.'), { status: 409 });
    }
    selectedByGroup.set(group.id, option.id);
  }
  for (const group of groups) {
    const selected = group.options.find(option => option.id === selectedByGroup.get(group.id));
    if (selected?.dependsOn &&
        selectedByGroup.get(selected.dependsOn.groupId) !== selected.dependsOn.variationId) {
      throw Object.assign(new Error('The selected dish variants are not a valid combination.'), { status: 400 });
    }
  }
  return groups.map(group => ({
    groupId: group.id,
    variationId: selectedByGroup.get(group.id)
  }));
}

function validateAddons(item, requested) {
  const selections = Array.isArray(requested) ? requested : [];
  const groups = Array.isArray(item.addons) ? item.addons : [];
  if (item.hasAddons && !Array.isArray(item.addons)) {
    throw Object.assign(new Error('This dish add-on list could not be validated.'), { status: 409 });
  }
  const normalized = selections.map(selection => {
    const group = groups.find(candidate => candidate.groupId === selection?.groupId);
    const choice = group?.choices?.find(candidate => candidate.id === selection?.id);
    const quantity = Number(selection?.quantity ?? 1);
    if (!group || !choice || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) {
      throw Object.assign(new Error('A selected add-on is unavailable or has invalid quantity.'), { status: 400 });
    }
    return { groupId: group.groupId, id: choice.id, quantity };
  });
  if (new Set(normalized.map(item => `${item.groupId}:${item.id}`)).size !== normalized.length) {
    throw Object.assign(new Error('An add-on may only be selected once per dish.'), { status: 400 });
  }
  for (const group of groups) {
    const count = normalized.filter(selection => selection.groupId === group.groupId).length;
    if (count < (group.minAddons || 0) || (group.maxAddons > 0 && count > group.maxAddons)) {
      throw Object.assign(new Error('Selected add-ons do not meet the restaurant requirements.'), { status: 400 });
    }
  }
  return normalized;
}

async function findCurrentMenuItem(foodDiscovery, studentId, restaurantId, query, itemId) {
  const result = await foodDiscovery.searchDishes(studentId, { query, restaurantId });
  const item = result.items.find(candidate =>
    candidate.menu_item_id === itemId && candidate.restaurant_id === restaurantId
  );
  if (!item) {
    throw Object.assign(new Error('A selected dish does not belong to this restaurant.'), { status: 400 });
  }
  if (!Number.isSafeInteger(Number(item.inStock)) || Number(item.inStock) <= 0 ||
      !Number.isFinite(Number(item.price)) || Number(item.price) < 0) {
    throw Object.assign(new Error('A selected dish is unavailable or its current price cannot be verified.'), { status: 409 });
  }
  return item;
}

async function normalizeSelections(foodDiscovery, organizerId, restaurantId, body) {
  if (!Array.isArray(body?.items) || body.items.length > 30) {
    throw Object.assign(new Error('Select between 1 and 30 dishes.'), { status: 400 });
  }
  const result = [];
  for (const selection of body.items) {
    const allowedKeys = ['menu_item_id', 'query', 'quantity', 'variantSelections', 'addons'];
    if (!selection || typeof selection !== 'object' ||
        Object.keys(selection).some(key => !allowedKeys.includes(key))) {
      throw Object.assign(new Error('Dish selections must contain only menu identifiers and quantities.'), { status: 400 });
    }
    const menuItemId = cleanString(selection.menu_item_id);
    const query = cleanString(selection.query);
    const quantity = Number(selection.quantity);
    if (!menuItemId || menuItemId.length > 200 || !query || query.length > 120 || !validQuantity(quantity)) {
      throw Object.assign(new Error('Dish identifier, search text, or quantity is invalid.'), { status: 400 });
    }
    const item = await findCurrentMenuItem(
      foodDiscovery,
      organizerId,
      restaurantId,
      query,
      menuItemId
    );
    if (quantity > Number(item.inStock)) {
      throw Object.assign(new Error('Dish quantity exceeds current availability.'), { status: 409 });
    }
    result.push({
      menu_item_id: item.menu_item_id,
      name: item.name,
      query: item.name,
      quantity,
      unitPrice: Number(item.price),
      variantSelections: validateVariants(item, selection.variantSelections),
      addons: validateAddons(item, selection.addons)
    });
  }
  return result;
}

function selectionKey(selection) {
  return JSON.stringify({
    menu_item_id: selection.menu_item_id,
    variantSelections: [...selection.variantSelections].sort((a, b) =>
      `${a.groupId}:${a.variationId}`.localeCompare(`${b.groupId}:${b.variationId}`)
    ),
    addons: [...selection.addons].sort((a, b) =>
      `${a.groupId}:${a.id}`.localeCompare(`${b.groupId}:${b.id}`)
    )
  });
}

function cartSelection(selection, item) {
  const cartItem = {
    menu_item_id: selection.menu_item_id,
    quantity: selection.quantity
  };
  if (selection.variantSelections.length) {
    const key = Array.isArray(item.variantsV2) ? 'variantsV2' : 'variants';
    cartItem[key] = selection.variantSelections.map(option => ({
      group_id: option.groupId,
      variation_id: option.variationId
    }));
  }
  if (selection.addons.length) {
    cartItem.addons = selection.addons.map(addon => ({
      group_id: addon.groupId,
      id: addon.id,
      quantity: addon.quantity
    }));
  }
  return cartItem;
}

function aggregateSelections(group) {
  const aggregated = new Map();
  for (const member of group.members) {
    for (const selection of member.selections || []) {
      const key = selectionKey(selection);
      const current = aggregated.get(key);
      if (current) current.quantity += selection.quantity;
      else aggregated.set(key, { ...selection, variantSelections: [...selection.variantSelections], addons: [...selection.addons] });
    }
  }
  return [...aggregated.values()];
}

function cleanCart(cart) {
  return {
    restaurant: cart.restaurant || null,
    items: cart.items.map(item => ({
      menu_item_id: item.menu_item_id,
      name: item.name,
      quantity: item.quantity,
      subtotal: item.subtotal,
      total: item.total,
      final_price: item.final_price,
      in_stock: item.in_stock,
      ...(Array.isArray(item.variants) ? { variants: item.variants } : {}),
      ...(Array.isArray(item.addons) ? { addons: item.addons } : {}),
      ...(Array.isArray(item.valid_addons) ? { valid_addons: item.valid_addons } : {})
    })),
    item_count: cart.item_count,
    pricing: {
      item_total: cart.pricing.item_total,
      delivery_charge: cart.pricing.delivery_charge,
      ...(cart.pricing.delivery_charge_strikeoff !== undefined
        ? { delivery_charge_strikeoff: cart.pricing.delivery_charge_strikeoff }
        : {}),
      taxes_and_charges: cart.pricing.taxes_and_charges,
      to_pay: cart.pricing.to_pay
    }
  };
}

function fingerprintCart(cart) {
  const items = (cart.items || []).map(item => ({
    menu_item_id: item.menu_item_id,
    quantity: item.quantity,
    total: item.total,
    variants: (item.variants || []).map(option => ({
      group_id: option.group_id || option.groupId,
      variation_id: option.variation_id || option.variationId || option.id
    })).sort((a, b) => `${a.group_id}:${a.variation_id}`.localeCompare(`${b.group_id}:${b.variation_id}`)),
    addons: (item.addons || []).map(addon => ({
      group_id: addon.group_id || addon.groupId,
      id: addon.id,
      quantity: addon.quantity || 1
    })).sort((a, b) => `${a.group_id}:${a.id}`.localeCompare(`${b.group_id}:${b.id}`))
  })).sort((a, b) => a.menu_item_id.localeCompare(b.menu_item_id) ||
    JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return crypto.createHash('sha256').update(JSON.stringify({
    restaurantId: cart.restaurant?.id || null,
    items,
    to_pay: cart.pricing?.to_pay
  })).digest('hex');
}

export async function prepareSwiggyGroupCart(group, foodDiscovery) {
  const aggregated = aggregateSelections(group);
  if (!aggregated.length) {
    throw Object.assign(new Error('Add at least one dish before preparing checkout.'), { status: 400 });
  }

  const currentCart = await foodDiscovery.getFoodCart(group.organizerId, {
    addressId: MOCK_ADDRESS_ID,
    restaurantName: group.restaurant.name
  });
  if (currentCart.items?.length &&
      (!group.cartId || !currentCart.cart_id || currentCart.cart_id !== group.cartId ||
       !group.cartFingerprint || fingerprintCart(currentCart) !== group.cartFingerprint)) {
    throw Object.assign(new Error('The organizer’s Swiggy cart already contains items. Clear it in Swiggy before preparing this group cart.'), {
      status: 409,
      code: 'SWIGGY_CART_NOT_EMPTY'
    });
  }

  const itemsById = new Map();
  const priceChanges = [];
  const stockTotals = new Map();
  for (const selection of aggregated) {
    const item = await findCurrentMenuItem(
      foodDiscovery,
      group.organizerId,
      group.restaurant.id,
      selection.query,
      selection.menu_item_id
    );
    const variants = validateVariants(item, selection.variantSelections);
    const addons = validateAddons(item, selection.addons);
    const normalized = { ...selection, variantSelections: variants, addons };
    const key = selectionKey(normalized);
    itemsById.set(key, item);
    stockTotals.set(item.menu_item_id, (stockTotals.get(item.menu_item_id) || 0) + selection.quantity);
    if (Number(item.price) !== selection.unitPrice) {
      priceChanges.push({
        menu_item_id: item.menu_item_id,
        name: item.name,
        previousUnitPrice: selection.unitPrice,
        currentUnitPrice: Number(item.price)
      });
    }
  }
  for (const [itemId, quantity] of stockTotals) {
    const item = [...itemsById.values()].find(candidate => candidate.menu_item_id === itemId);
    if (!item || quantity > Number(item.inStock)) {
      throw Object.assign(new Error('Group quantity exceeds current dish availability.'), { status: 409 });
    }
  }

  const cartItems = aggregated.map(selection => {
    const item = itemsById.get(selectionKey(selection));
    if (!item) {
      throw Object.assign(new Error('A selected dish could not be revalidated.'), { status: 409 });
    }
    return cartSelection(selection, item);
  });
  await foodDiscovery.updateFoodCart(group.organizerId, {
    restaurantId: group.restaurant.id,
    restaurantName: group.restaurant.name,
    addressId: MOCK_ADDRESS_ID,
    cartItems
  });
  const updatedCart = await foodDiscovery.getFoodCart(group.organizerId, {
    addressId: MOCK_ADDRESS_ID,
    restaurantName: group.restaurant.name
  });
  if (!updatedCart || updatedCart.restaurant?.id !== group.restaurant.id ||
      !Array.isArray(updatedCart.items) || !updatedCart.items.length ||
      !updatedCart.pricing || !Number.isFinite(Number(updatedCart.pricing.to_pay))) {
    throw Object.assign(new Error('Swiggy returned an invalid cart response.'), {
      status: 502,
      code: 'SWIGGY_CART_RESPONSE_INVALID'
    });
  }
  return {
    cartId: updatedCart.cart_id,
    cartFingerprint: fingerprintCart(updatedCart),
    checkout: {
      preparedAt: new Date().toISOString(),
      mode: 'mock',
      cart: cleanCart(updatedCart),
      priceChanges
    }
  };
}

export function createSwiggyBatchbiteRouter({ config, foodDiscovery, logger }) {
  const router = express.Router();

  async function loadMemberGroup(groupIdValue, viewerId) {
    const group = await inspectDb(db =>
      db.swiggyGroups.find(candidate =>
        candidate.id === groupIdValue &&
        candidate.members.some(member => member.studentId === viewerId)
      ) || null
    );
    return group;
  }

  function sendError(res, error, correlationId) {
    const status = Number.isInteger(error?.status) ? error.status : 502;
    if (status >= 500) {
      logger?.warn('swiggy_batchbite_group_failed', {
        correlationId,
        mode: config.mode,
        status,
        error: error?.code || error?.name || 'SwiggyError'
      });
    }
    const message = status === 503
      ? 'Swiggy cart preparation is unavailable in this environment.'
      : status >= 500
        ? 'Swiggy could not prepare the group cart. Try again.'
        : error.message;
    return routerError(res, status, message);
  }

  router.get('/groups', async (req, res, next) => {
    try {
      const groups = await inspectDb(db =>
        db.swiggyGroups
          .filter(group => group.members.some(member => member.studentId === req.user.id))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(group => publicGroup(group, req.user.id, config.mode))
      );
      res.json(groups);
    } catch (error) {
      next(error);
    }
  });

  router.post('/groups', async (req, res, next) => {
    const correlationId = crypto.randomUUID();
    try {
      const name = cleanString(req.body?.name);
      const restaurantId = cleanString(req.body?.restaurantId);
      if (name.length < 2 || name.length > 48 || !restaurantId || restaurantId.length > 200) {
        return routerError(res, 400, 'Provide a group name and a valid restaurant.');
      }
      let restaurant;
      if (req.body?.sourceType === 'indiarestros') {
        const detailData = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(restaurantId)}`);
        const osmRestaurant = detailData?.restaurant || detailData?.data || detailData;
        if (!osmRestaurant?.id && !osmRestaurant?.restaurant_id) return routerError(res, 404, 'Restaurant was not found in IndiaRestros.');
        restaurant = {
          id: String(osmRestaurant.id ?? osmRestaurant.restaurant_id ?? restaurantId),
          name: osmRestaurant.name || req.body.restaurantName || 'Restaurant',
          areaName: osmRestaurant.locality || osmRestaurant.city || 'Anna University, Chennai',
          imageUrl: osmRestaurant.image_url || osmRestaurant.imageUrl || '',
          sourceType: 'indiarestros',
        };
      } else {
        const restaurants = await foodDiscovery.searchRestaurants(req.user.id, {
          query: typeof req.body?.restaurantName === 'string'
            ? req.body.restaurantName.trim()
            : 'popular restaurants'
        });
        restaurant = restaurants.restaurants.find(item => item.id === restaurantId);
        if (!restaurant) return routerError(res, 404, 'Restaurant was not found in current Swiggy discovery results.');
        if (restaurant.availabilityStatus !== 'OPEN') return routerError(res, 409, 'This restaurant is not currently open.');
        const menu = await foodDiscovery.getRestaurantMenu(req.user.id, restaurantId);
        if (!menu.restaurant || menu.restaurant.id !== restaurantId) {
          return routerError(res, 409, 'Restaurant details could not be verified.');
        }
      }

      const created = await transact(db => {
        let inviteCode;
        do {
          inviteCode = `SG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        } while (db.swiggyGroups.some(group => group.inviteCode === inviteCode) ||
          db.groups.some(group => group.inviteCode === inviteCode));
        const group = {
          id: groupId(),
          name,
          organizer: req.user.name,
          organizerId: req.user.id,
          restaurant: {
            id: restaurant.id,
            name: restaurant.name,
            areaName: restaurant.areaName,
            imageUrl: restaurant.imageUrl,
            ...(restaurant.sourceType ? { sourceType: restaurant.sourceType } : {})
          },
          inviteCode,
          status: 'Open',
          createdAt: new Date().toISOString(),
          selectionRevision: 0,
          cartId: null,
          checkout: null,
          members: [{
            studentId: req.user.id,
            name: req.user.name,
            selections: [],
            joinedAt: new Date().toISOString()
          }]
        };
        db.swiggyGroups.push(group);
        return publicGroup(group, req.user.id, config.mode);
      });
      res.status(201).json(created);
    } catch (error) {
      sendError(res, error, correlationId);
    }
  });

  router.get('/groups/invite/:code', async (req, res, next) => {
    try {
      const group = await inspectDb(db =>
        db.swiggyGroups.find(candidate =>
          candidate.inviteCode.toLowerCase() === req.params.code.toLowerCase()
        ) || null
      );
      group ? res.json(publicGroup(group, req.user.id, config.mode)) : routerError(res, 404, 'No Swiggy group matches that invite code.');
    } catch (error) {
      next(error);
    }
  });

  router.get('/groups/:id', async (req, res, next) => {
    try {
      const group = await loadMemberGroup(req.params.id, req.user.id);
      group ? res.json(publicGroup(group, req.user.id, config.mode)) : routerError(res, 404, 'Swiggy group not found.');
    } catch (error) {
      next(error);
    }
  });

  router.post('/groups/:id/join', async (req, res, next) => {
    try {
      const result = await transact(db => {
        const group = db.swiggyGroups.find(candidate => candidate.id === req.params.id);
        if (!group) return { error: [404, 'Swiggy group not found.'] };
        if (group.status !== 'Open') return { error: [409, 'This group is closed to new members.'] };
        if (group.members.some(member => member.studentId === req.user.id)) {
          return { error: [409, 'You are already a member of this group.'] };
        }
        group.members.push({
          studentId: req.user.id,
          name: req.user.name,
          selections: [],
          joinedAt: new Date().toISOString()
        });
        group.selectionRevision += 1;
        group.checkout = null;
        return publicGroup(group, req.user.id, config.mode);
      });
      result.error ? routerError(res, ...result.error) : res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/groups/:id/leave', async (req, res, next) => {
    try {
      const result = await transact(db => {
        const group = db.swiggyGroups.find(candidate => candidate.id === req.params.id);
        if (!group) return { error: [404, 'Swiggy group not found.'] };
        if (group.status !== 'Open') return { error: [409, 'Only an open group can be changed.'] };
        const memberIndex = group.members.findIndex(member => member.studentId === req.user.id);
        if (memberIndex < 0) return { error: [403, 'Only a group member can leave.'] };
        if (group.organizerId === req.user.id) {
          group.status = 'Cancelled';
          group.cancelledAt = new Date().toISOString();
          group.checkout = null;
        } else {
          group.members.splice(memberIndex, 1);
          group.selectionRevision += 1;
          group.checkout = null;
        }
        return publicGroup(group, req.user.id, config.mode);
      });
      result.error ? routerError(res, ...result.error) : res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/groups/:id/menu', async (req, res, next) => {
    const correlationId = crypto.randomUUID();
    try {
      const group = await loadMemberGroup(req.params.id, req.user.id);
      if (!group) return routerError(res, 404, 'Swiggy group not found.');
      const query = cleanString(req.query.q);
      if (!query || query.length > 120) return routerError(res, 400, 'Enter a dish search between 1 and 120 characters.');
      if (group.restaurant.sourceType === 'indiarestros') {
        const data = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(group.restaurant.id)}/menu`, { limit: 60 });
        const categories = data?.sections || data?.categories || data?.menu || data?.items || data?.data || [];
        const flatten = (items, output = []) => {
          for (const entry of Array.isArray(items) ? items : []) {
            if (entry?.items || entry?.dishes || entry?.subcategories) flatten(entry.items || entry.dishes || entry.subcategories, output);
            else if (entry && (entry.name || entry.dish_name) && (entry.price !== undefined || entry.price_inr !== undefined)) output.push({ menu_item_id: String(entry.id ?? entry.menu_item_id ?? `${group.restaurant.id}-${output.length}`), restaurant_id: group.restaurant.id, name: entry.name || entry.dish_name, price: entry.price ?? entry.price_inr, description: entry.description || '' });
          }
          return output;
        };
        const items = flatten(categories).filter(item => item.name.toLowerCase().includes(query.toLowerCase()));
        return res.json({ mode: 'indiarestros', sourceType: 'indiarestros', items });
      }
      const result = await foodDiscovery.searchDishes(group.organizerId, {
        query,
        restaurantId: group.restaurant.id
      });
      const items = result.items.filter(item => item.restaurant_id === group.restaurant.id);
      res.json({ mode: config.mode, mock: config.mode === 'mock', items });
    } catch (error) {
      sendError(res, error, correlationId);
    }
  });

  router.put('/groups/:id/selections', async (req, res, next) => {
    const correlationId = crypto.randomUUID();
    try {
      const group = await loadMemberGroup(req.params.id, req.user.id);
      if (!group) return routerError(res, 404, 'Swiggy group not found.');
      if (group.status !== 'Open') return routerError(res, 409, 'This group is closed to changes.');
      const selections = await normalizeSelections(
        foodDiscovery,
        group.organizerId,
        group.restaurant.id,
        req.body
      );
      const result = await transact(db => {
        const current = db.swiggyGroups.find(candidate => candidate.id === group.id);
        if (!current || current.status !== 'Open') return { error: [409, 'This group is closed to changes.'] };
        const currentMember = current.members.find(candidate => candidate.studentId === req.user.id);
        if (!currentMember) return { error: [403, 'Only a group member can change their selections.'] };
        currentMember.selections = selections;
        current.selectionRevision += 1;
        current.checkout = null;
        return publicGroup(current, req.user.id, config.mode);
      });
      result.error ? routerError(res, ...result.error) : res.json(result);
    } catch (error) {
      sendError(res, error, correlationId);
    }
  });

  router.post('/groups/:id/prepare-checkout', async (req, res, next) => {
    const correlationId = crypto.randomUUID();
    try {
      const group = await loadMemberGroup(req.params.id, req.user.id);
      if (!group) return routerError(res, 404, 'Swiggy group not found.');
      if (group.organizerId !== req.user.id) return routerError(res, 403, 'Only the organizer can prepare this Swiggy cart.');
      if (group.status !== 'Open') return routerError(res, 409, 'This group is no longer open.');
      if (config.mode !== 'mock') {
        return routerError(res, 503, 'Live Swiggy cart preparation is disabled until approved per-student MCP credentials and address handling are connected.');
      }

      const prepared = await prepareSwiggyGroupCart(group, foodDiscovery);
      const result = await transact(db => {
        const current = db.swiggyGroups.find(candidate => candidate.id === group.id);
        if (!current || current.status !== 'Open') return { error: [409, 'This group is no longer open.'] };
        current.cartId = prepared.cartId || current.cartId;
        current.cartFingerprint = prepared.cartFingerprint;
        if (current.selectionRevision !== group.selectionRevision) {
          return { error: [409, 'Group selections changed while the cart was being prepared. Review and prepare again.'] };
        }
        current.checkout = prepared.checkout;
        return publicGroup(current, req.user.id, config.mode);
      });
      result.error ? routerError(res, ...result.error) : res.json(result);
    } catch (error) {
      sendError(res, error, correlationId);
    }
  });

  return router;
}
