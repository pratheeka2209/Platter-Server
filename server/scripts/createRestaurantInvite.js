import 'dotenv/config';
import crypto from 'node:crypto';
import { isSurplusDemoMemoryStore, surplusCollections, withSurplusTransaction } from '../batchbiteSurplusStore.js';
import { indiaRestrosRequest } from '../indiaRestrosService.js';
import { clean, makeId } from '../surplusData.js';

function argsFrom(argv) {
  return Object.fromEntries(argv.filter(value => value.startsWith('--')).map(value => {
    const at = value.indexOf('=');
    return at < 0 ? [value.slice(2), ''] : [value.slice(2, at), value.slice(at + 1)];
  }));
}

const args = argsFrom(process.argv.slice(2));
const email = clean(args.email).toLowerCase();
const restaurantId = clean(args['restaurant-id']);
if (!process.env.MONGODB_URI || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !restaurantId) {
  process.stderr.write('Usage: node scripts/createRestaurantInvite.js --email=verified@example.com --restaurant-id=IRR-...\n');
  process.exitCode = 2;
} else {
  try {
    const raw = await indiaRestrosRequest(`/restaurants/${encodeURIComponent(restaurantId)}`);
    const restaurant = raw?.restaurant || raw?.data?.restaurant || raw?.data || raw;
    if (String(restaurant?.id ?? restaurant?.restaurant_id ?? '') !== restaurantId || !restaurant?.name) throw new Error('IndiaRestros did not return that restaurant ID.');
    const snapshot = {
      id: restaurantId, name: restaurant.name,
      address: typeof restaurant.address === 'string' ? restaurant.address : restaurant.address?.formatted || restaurant.address?.label || '',
      locality: restaurant.locality || restaurant.area || '', city: restaurant.city || '',
      image: restaurant.photo || restaurant.photo_url || restaurant.photos?.[0]?.url || restaurant.photos?.[0]?.thumb || '',
      lat: Number.isFinite(Number(restaurant.lat)) ? Number(restaurant.lat) : null,
      lon: Number.isFinite(Number(restaurant.lon)) ? Number(restaurant.lon) : null,
      rating: restaurant.rating_external?.value ?? restaurant.rating ?? null,
      source: 'IndiaRestros', capturedAt: new Date()
    };
    const c = await surplusCollections();
    if (isSurplusDemoMemoryStore()) throw new Error('Atlas is unavailable; refusing to create a non-persistent restaurant invitation in the demo store.');
    if (await c.representatives.findOne({ email, status: 'ACTIVE' })) throw new Error('An active representative already exists for this email.');
    const inviteToken = crypto.randomBytes(32).toString('base64url');
    const now = new Date(), expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const record = { id: makeId('RINV'), tokenHash: crypto.createHash('sha256').update(inviteToken).digest('hex'), email, restaurantId, restaurant: snapshot, createdAt: now, expiresAt, claimedAt: null };
    await withSurplusTransaction(async (collections, session) => {
      if (await collections.representatives.findOne({ email }, { session })) throw new Error('A representative account already exists for this email.');
      await collections.invites.insertOne(record, { session });
    });
    process.stdout.write(`One-time invitation for ${email} at ${snapshot.name}:\n${inviteToken}\nExpires: ${expiresAt.toISOString()}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
