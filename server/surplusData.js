import crypto from 'node:crypto';

export const clean = value => typeof value === 'string' ? value.trim() : '';
export const makeId = prefix => `${prefix}-${crypto.randomUUID()}`;
export const money = value => {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : null;
};
export function parseDate(value, label, { required = false } = {}) {
  if (!value && !required) return null;
  const parsed = new Date(value);
  if (!value || !Number.isFinite(parsed.getTime())) throw Object.assign(new Error(`${label} must be a valid date and time.`), { status: 400 });
  return parsed;
}
export function validateListingInput(input, { now = new Date(), creating = true } = {}) {
  const foodName = clean(input?.foodName);
  const description = clean(input?.description);
  const category = clean(input?.category);
  const instructions = clean(input?.foodSafetyInstructions);
  const totalQuantity = Number(input?.totalQuantity ?? input?.availableQuantity);
  const minimumQuantity = Number(input?.minimumQuantity);
  const maximumPerStudent = input?.maximumPerStudent == null || input.maximumPerStudent === '' ? null : Number(input.maximumPerStudent);
  const surplusPrice = money(input?.surplusPrice);
  const originalPrice = money(input?.originalPrice);
  if (foodName.length < 2 || foodName.length > 100) throw Object.assign(new Error('Food name must be between 2 and 100 characters.'), { status: 400 });
  if (description.length > 600) throw Object.assign(new Error('Description must be at most 600 characters.'), { status: 400 });
  if (category.length < 2 || category.length > 48) throw Object.assign(new Error('Choose a food category.'), { status: 400 });
  if (!Number.isSafeInteger(totalQuantity) || totalQuantity < 1 || totalQuantity > 10000) throw Object.assign(new Error('Available quantity must be a whole number between 1 and 10,000.'), { status: 400 });
  if (!Number.isSafeInteger(minimumQuantity) || minimumQuantity < 1 || minimumQuantity > totalQuantity) throw Object.assign(new Error('Minimum group quantity must be between 1 and available quantity.'), { status: 400 });
  if (maximumPerStudent !== null && (!Number.isSafeInteger(maximumPerStudent) || maximumPerStudent < 1 || maximumPerStudent > totalQuantity)) throw Object.assign(new Error('Maximum quantity per student must be between 1 and available quantity.'), { status: 400 });
  if (surplusPrice === null || surplusPrice <= 0) throw Object.assign(new Error('Enter a valid discounted surplus price.'), { status: 400 });
  if (input?.originalPrice !== undefined && input.originalPrice !== '' && originalPrice === null) throw Object.assign(new Error('Original price must be a valid amount.'), { status: 400 });
  if (originalPrice !== null && originalPrice <= surplusPrice) throw Object.assign(new Error('The reference price must be higher than the surplus price.'), { status: 400 });
  const pickupStartAt = parseDate(input?.pickupStartAt, 'Pickup start time', { required: true });
  const pickupDeadline = parseDate(input?.pickupDeadline, 'Pickup deadline', { required: true });
  const safeConsumptionDeadline = parseDate(input?.safeConsumptionDeadline, 'Safe-consumption deadline', { required: true });
  const preparedAt = parseDate(input?.preparedAt, 'Preparation time');
  if (pickupStartAt <= now || pickupDeadline <= pickupStartAt || safeConsumptionDeadline < pickupDeadline || (preparedAt && preparedAt > safeConsumptionDeadline)) throw Object.assign(new Error('Pickup and food-safety times must be in the correct order and in the future.'), { status: 400 });
  const imageUrl = clean(input?.imageUrl);
  if (imageUrl) { try { if (!['http:', 'https:'].includes(new URL(imageUrl).protocol)) throw new Error(); } catch { throw Object.assign(new Error('Image URL must use HTTP or HTTPS.'), { status: 400 }); } }
  if (input?.vegetarian !== undefined && input.vegetarian !== null && typeof input.vegetarian !== 'boolean') throw Object.assign(new Error('Vegetarian status must be true, false, or unknown.'), { status: 400 });
  const allergens = Array.isArray(input?.allergens) ? [...new Set(input.allergens.map(clean).filter(Boolean))] : [];
  if (allergens.length > 30 || allergens.some(item => item.length > 60)) throw Object.assign(new Error('Provide at most 30 allergen labels, each under 60 characters.'), { status: 400 });
  if (instructions.length < 5 || instructions.length > 600) throw Object.assign(new Error('Food-safety instructions must be between 5 and 600 characters.'), { status: 400 });
  return {
    foodName, description, category, totalQuantity, minimumQuantity, maximumPerStudent,
    surplusPrice, originalPrice, imageUrl, vegetarian: input?.vegetarian ?? null, allergens,
    foodSafetyInstructions: instructions, pickupStartAt, pickupDeadline, safeConsumptionDeadline,
    preparedAt, ...(creating ? {} : {})
  };
}

export function haversineMeters(a, b) {
  if (![a?.lat, a?.lon, b?.lat, b?.lon].every(value => Number.isFinite(Number(value)))) return null;
  const toRadians = degrees => degrees * Math.PI / 180;
  const lat1 = toRadians(Number(a.lat)), lat2 = toRadians(Number(b.lat));
  const dLat = lat2 - lat1, dLon = toRadians(Number(b.lon) - Number(a.lon));
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}

export function publicListing(listing, group, ownReservation, distanceMeters = null) {
  return {
    id: listing.id, restaurantId: listing.restaurantId, restaurant: listing.restaurant,
    foodName: listing.foodName, description: listing.description, imageUrl: listing.imageUrl,
    originalPrice: listing.originalPrice, originalPriceSource: listing.originalPriceSource,
    originalPriceCheckedAt: listing.originalPriceCheckedAt, surplusPrice: listing.surplusPrice,
    totalQuantity: listing.totalQuantity, reservedQuantity: listing.reservedQuantity,
    remainingQuantity: listing.remainingQuantity, soldQuantity: listing.soldQuantity,
    minimumQuantity: listing.minimumQuantity, maximumPerStudent: listing.maximumPerStudent,
    pickupStartAt: listing.pickupStartAt, pickupDeadline: listing.pickupDeadline,
    preparedAt: listing.preparedAt, safeConsumptionDeadline: listing.safeConsumptionDeadline,
    category: listing.category, vegetarian: listing.vegetarian, allergens: listing.allergens,
    foodSafetyInstructions: listing.foodSafetyInstructions, status: listing.status,
    demoSeed: listing.demoSeed === true,
    createdAt: listing.createdAt, menuSource: listing.menuSource || null,
    distanceMeters,
    group: group ? {
      id: group.id, status: group.status, totalReservedQuantity: group.totalReservedQuantity,
      minimumQuantity: group.minimumQuantity, participantCount: group.participantIds.length,
      progressPercent: Math.min(100, Math.floor(group.totalReservedQuantity / group.minimumQuantity * 100)),
      canSubmit: group.status === 'MINIMUM_REACHED'
    } : null,
    ownReservation: ownReservation ? {
      id: ownReservation.id, quantity: ownReservation.quantity, total: ownReservation.total,
      status: ownReservation.status, paymentStatus: ownReservation.paymentStatus
    } : null
  };
}
