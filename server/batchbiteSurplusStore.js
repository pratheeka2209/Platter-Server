import { getMongoClient, getMongoDatabase } from './indiaRestrosBatchbiteStore.js';

const names = {
  listings: process.env.CAMPUSBITE_SURPLUS_LISTINGS_COLLECTION || 'campusbite_surplus_listings',
  groups: process.env.CAMPUSBITE_SURPLUS_GROUPS_COLLECTION || 'campusbite_surplus_groups',
  reservations: process.env.CAMPUSBITE_SURPLUS_RESERVATIONS_COLLECTION || 'campusbite_surplus_reservations',
  audits: process.env.CAMPUSBITE_SURPLUS_AUDIT_COLLECTION || 'campusbite_surplus_inventory_audit',
  representatives: process.env.CAMPUSBITE_RESTAURANT_REPS_COLLECTION || 'campusbite_restaurant_representatives',
  invites: process.env.CAMPUSBITE_RESTAURANT_INVITES_COLLECTION || 'campusbite_restaurant_invites',
  sessions: process.env.CAMPUSBITE_RESTAURANT_SESSIONS_COLLECTION || 'campusbite_restaurant_sessions'
};
let collectionsPromise;
let memoryCollections;
let usingMemoryCollections = false;
let memoryTransactionQueue = Promise.resolve();

function memoryFallbackAllowed() {
  return process.env.CAMPUSBITE_SEED_SURPLUS_DEMO !== 'false' &&
    (process.env.CAMPUSBITE_SEED_SURPLUS_DEMO === 'true' || process.env.NODE_ENV !== 'production');
}

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
      return Object.entries(expected).every(([operator, value]) => {
        if (operator === '$in') return value.some(item => Array.isArray(actual) ? actual.includes(item) : actual === item);
        if (operator === '$gt') return actual > value;
        if (operator === '$type') return value === 'string' ? typeof actual === 'string' : true;
        return false;
      });
    }
    return Array.isArray(actual) ? actual.includes(expected) : actual === expected;
  });
}

function makeMemoryCollections() {
  if (memoryCollections) return memoryCollections;
  const uniqueKeys = {
    listings: [['id'], ['createdBy', 'creationKey']], groups: [['id'], ['organizerId', 'soloOrderKey']],
    reservations: [['id'], ['groupPurchaseId', 'studentId']], audits: [['id']],
    representatives: [['id'], ['email']], invites: [['id'], ['tokenHash']], sessions: [['id'], ['tokenHash']]
  };
  const result = {};
  for (const name of Object.keys(names)) {
    const docs = [];
    result[name] = {
      async createIndex() { return `${name}_demo_index`; },
      find(filter = {}) {
        let rows = docs.filter(doc => matches(doc, filter));
        return {
          sort(spec) { const [key, direction] = Object.entries(spec)[0] || []; rows = [...rows].sort((a, b) => ((a[key] > b[key]) - (a[key] < b[key])) * direction); return this; },
          async toArray() { return structuredClone(rows); }
        };
      },
      async findOne(filter = {}) { const row = docs.find(doc => matches(doc, filter)); return row ? structuredClone(row) : null; },
      async countDocuments(filter = {}) { return docs.filter(doc => matches(doc, filter)).length; },
      async insertOne(value) {
        const duplicate = docs.some(doc => uniqueKeys[name].some(keys => keys.every(key => value[key] !== undefined && doc[key] === value[key])));
        if (duplicate) throw Object.assign(new Error(`Duplicate key in demo ${name} collection.`), { code: 11000 });
        docs.push(structuredClone(value)); return { insertedId: value.id };
      },
      async updateOne(filter, update) {
        const doc = docs.find(row => matches(row, filter)); if (!doc) return { matchedCount: 0, modifiedCount: 0 };
        Object.assign(doc, structuredClone(update.$set || {}));
        for (const [key, amount] of Object.entries(update.$inc || {})) doc[key] = (doc[key] || 0) + amount;
        return { matchedCount: 1, modifiedCount: 1 };
      },
      async updateMany(filter, update) {
        const rows = docs.filter(row => matches(row, filter));
        for (const doc of rows) {
          Object.assign(doc, structuredClone(update.$set || {}));
          for (const [key, amount] of Object.entries(update.$inc || {})) doc[key] = (doc[key] || 0) + amount;
        }
        return { matchedCount: rows.length, modifiedCount: rows.length };
      },
      async replaceOne(filter, replacement) {
        const index = docs.findIndex(row => matches(row, filter)); if (index < 0) return { matchedCount: 0, modifiedCount: 0 };
        docs[index] = structuredClone(replacement); return { matchedCount: 1, modifiedCount: 1 };
      },
      async deleteOne(filter) { const index = docs.findIndex(row => matches(row, filter)); if (index < 0) return { deletedCount: 0 }; docs.splice(index, 1); return { deletedCount: 1 }; }
    };
  }
  memoryCollections = result;
  return result;
}

async function collections() {
  collectionsPromise ||= (async () => {
    try {
      const db = await getMongoDatabase();
      const result = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, db.collection(name)]));
      await Promise.all([
      result.listings.createIndex({ id: 1 }, { unique: true }),
      result.listings.createIndex({ createdBy: 1, creationKey: 1 }, { unique: true, partialFilterExpression: { creationKey: { $type: 'string' } } }),
      result.listings.createIndex({ status: 1, pickupDeadline: 1, restaurantId: 1 }),
      result.groups.createIndex({ id: 1 }, { unique: true }),
      result.groups.createIndex({ listingId: 1, createdAt: -1 }),
      result.groups.createIndex({ organizerId: 1, soloOrderKey: 1 }, { unique: true, partialFilterExpression: { soloOrderKey: { $type: 'string' } } }),
      result.reservations.createIndex({ id: 1 }, { unique: true }),
      result.reservations.createIndex({ groupPurchaseId: 1, studentId: 1 }, { unique: true }),
      result.reservations.createIndex({ studentId: 1, createdAt: -1 }),
      result.audits.createIndex({ listingId: 1, createdAt: -1 }),
      result.representatives.createIndex({ email: 1 }, { unique: true }),
      result.representatives.createIndex({ restaurantId: 1, status: 1 }),
      result.invites.createIndex({ tokenHash: 1 }, { unique: true }),
      result.sessions.createIndex({ tokenHash: 1 }, { unique: true }),
      result.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
      ]);
      return result;
    } catch (error) {
      if (!memoryFallbackAllowed()) throw error;
      usingMemoryCollections = true;
      console.warn('MongoDB Atlas unavailable; using temporary in-memory BatchBite demo data.');
      return makeMemoryCollections();
    }
  })().catch(error => { collectionsPromise = null; throw error; });
  return collectionsPromise;
}

export async function surplusCollections() { return collections(); }
export function isSurplusDemoMemoryStore() { return usingMemoryCollections; }

export async function withSurplusTransaction(change) {
  const c = await collections();
  if (usingMemoryCollections) {
    const previous = memoryTransactionQueue;
    let release;
    memoryTransactionQueue = new Promise(resolve => { release = resolve; });
    await previous;
    try { return await change(c, null); }
    finally { release(); }
  }
  const client = await getMongoClient();
  const session = client.startSession();
  try {
    let value;
    await session.withTransaction(async () => { value = await change(c, session); });
    return value;
  } finally { await session.endSession(); }
}

export const surplusCollectionNames = Object.freeze({ ...names });
