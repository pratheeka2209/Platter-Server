import { surplusCollections, withSurplusTransaction } from './batchbiteSurplusStore.js';
import { makeId } from './surplusData.js';

const HOUR = 60 * 60 * 1000;
const sampleRows = [
  { id: 'DEMO-SL-PANEER-RICE', restaurantId: 'DEMO-R-ANNAMALAI', restaurantName: 'Campus Demo Kitchen', locality: 'Guindy', foodName: 'Paneer Rice Bowl', description: 'Paneer, fragrant rice, and seasonal vegetables. Sample surplus listing for previewing BatchBite.', category: 'Rice bowls', vegetarian: true, allergens: ['milk'], totalQuantity: 18, minimumQuantity: 6, maximumPerStudent: 4, surplusPrice: 79, originalPrice: 149, lat: 13.0067, lon: 80.2206, pickupHours: 4, safeHours: 7, instructions: 'Demo listing. For real food, follow the restaurant’s handling and reheating instructions.' },
  { id: 'DEMO-SL-CHICKEN-BIRYANI', restaurantId: 'DEMO-R-ANNA-NAGAR', restaurantName: 'Sample Spice House', locality: 'Anna Nagar', foodName: 'Chicken Dum Biryani', description: 'Single-serve chicken dum biryani with raita. Sample surplus listing for previewing BatchBite.', category: 'Biryani', vegetarian: false, allergens: ['milk'], totalQuantity: 14, minimumQuantity: 5, maximumPerStudent: 3, surplusPrice: 119, originalPrice: 219, lat: 13.0878, lon: 80.2105, pickupHours: 3, safeHours: 6, instructions: 'Demo listing. For real food, follow the restaurant’s handling and reheating instructions.' },
  { id: 'DEMO-SL-IDLI-BOX', restaurantId: 'DEMO-R-ADYAR', restaurantName: 'Demo Tiffin Corner', locality: 'Adyar', foodName: 'Idli & Sambar Box', description: 'Four soft idlis with sambar and chutney. Sample surplus listing for previewing BatchBite.', category: 'South Indian', vegetarian: true, allergens: ['mustard'], totalQuantity: 20, minimumQuantity: 8, maximumPerStudent: 6, surplusPrice: 49, originalPrice: 99, lat: 13.0012, lon: 80.2565, pickupHours: 5, safeHours: 8, instructions: 'Demo listing. For real food, follow the restaurant’s handling and reheating instructions.' },
  { id: 'DEMO-SL-VEG-THALI', restaurantId: 'DEMO-R-TNAGAR', restaurantName: 'Sample Home Plate', locality: 'T. Nagar', foodName: 'Homestyle Veg Thali', description: 'A full veg thali with rice, dal, two seasonal sides, and roti. Sample surplus listing for previewing BatchBite.', category: 'Thali', vegetarian: true, allergens: ['gluten'], totalQuantity: 12, minimumQuantity: 4, maximumPerStudent: 3, surplusPrice: 99, originalPrice: 189, lat: 13.0418, lon: 80.2337, pickupHours: 4, safeHours: 7, instructions: 'Demo listing. For real food, follow the restaurant’s handling and reheating instructions.' }
];

export function buildSurplusDemoListings(now = new Date()) {
  return sampleRows.map((row, index) => {
    const pickupStartAt = new Date(now.getTime() + (index ? 45 : 30) * 60 * 1000);
    const pickupDeadline = new Date(now.getTime() + row.pickupHours * HOUR);
    const safeConsumptionDeadline = new Date(now.getTime() + row.safeHours * HOUR);
    return {
      id: row.id, restaurantId: row.restaurantId,
      restaurant: { id: row.restaurantId, name: row.restaurantName, address: `${row.locality}, Chennai`, locality: row.locality, city: 'Chennai', lat: row.lat, lon: row.lon, source: 'CampusBite sample data', capturedAt: now },
      foodName: row.foodName, description: row.description, imageUrl: '', category: row.category, vegetarian: row.vegetarian,
      allergens: row.allergens, foodSafetyInstructions: row.instructions, originalPrice: row.originalPrice,
      originalPriceSource: 'Sample reference price (demo only)', originalPriceCheckedAt: now, menuSource: null,
      surplusPrice: row.surplusPrice, totalQuantity: row.totalQuantity, reservedQuantity: 0, soldQuantity: 0,
      remainingQuantity: row.totalQuantity, minimumQuantity: row.minimumQuantity, maximumPerStudent: row.maximumPerStudent,
      pickupStartAt, pickupDeadline, safeConsumptionDeadline, preparedAt: now,
      status: 'ACTIVE', activeGroupId: null, demoSeed: true, surplusAttestedBy: 'campusbite-demo-seed',
      createdBy: 'campusbite-demo-seed', creationKey: row.id, createdAt: now, updatedAt: now
    };
  });
}

export async function seedSurplusDemoListings({ collectionsProvider = surplusCollections, transaction = withSurplusTransaction, now = new Date() } = {}) {
  const c = await collectionsProvider();
  if (await c.listings.countDocuments({}) > 0) return { seeded: false, count: 0 };
  const seedRows = buildSurplusDemoListings(now);
  try {
    await transaction(async (collections, session) => {
      if (await collections.listings.countDocuments({}, { session }) > 0) return;
      for (const listing of seedRows) {
        await collections.listings.insertOne(listing, { session });
        await collections.audits.insertOne({ id: makeId('SLAUD'), listingId: listing.id, action: 'DEMO_SEED_CREATED', quantityChange: listing.totalQuantity, reservedChange: 0, actorId: 'campusbite-demo-seed', reason: 'Sample listing for local BatchBite preview. Not a restaurant offer.', createdAt: now }, { session });
      }
    });
    return { seeded: true, count: seedRows.length };
  } catch (error) {
    if (error?.code === 11000) return { seeded: false, count: 0 };
    throw error;
  }
}

export function surplusDemoSeedingEnabled(env = process.env) {
  if (env.CAMPUSBITE_SEED_SURPLUS_DEMO === 'false') return false;
  return env.CAMPUSBITE_SEED_SURPLUS_DEMO === 'true' || env.NODE_ENV !== 'production';
}
