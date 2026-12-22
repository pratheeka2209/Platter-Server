import { MongoClient } from 'mongodb';
import { inspectDb, transact } from './store.js';

const COLLECTION = process.env.CAMPUSBITE_BATCHBITE_COLLECTION || 'campusbite_batchbite_groups';
let clientPromise;
let indexPromise;

function useJsonStore() {
  return Boolean(process.env.CAMPUSBITE_DATA_FILE) || !process.env.MONGODB_URI;
}

export async function getMongoClient() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required for BatchBite Atlas storage.');
  clientPromise ||= (async () => {
    const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000, maxPoolSize: 10 });
    await client.connect();
    return client;
  })();
  return clientPromise;
}

export async function getMongoDatabase() {
  const client = await getMongoClient();
  return process.env.MONGODB_DATABASE ? client.db(process.env.MONGODB_DATABASE) : client.db();
}

async function collection() {
  const db = await getMongoDatabase();
  const groups = db.collection(COLLECTION);
  indexPromise ||= Promise.all([
    groups.createIndex({ id: 1 }, { unique: true }),
    groups.createIndex({ inviteCode: 1 }, { unique: true }),
    groups.createIndex({ organizerId: 1, creationKey: 1 }, { unique: true, partialFilterExpression: { creationKey: { $type: 'string' } } }),
    groups.createIndex({ memberIds: 1, updatedAt: -1 })
  ]).catch(error => { indexPromise = null; throw error; });
  await indexPromise;
  return groups;
}

export const indiaRestrosBatchbiteStore = {
  async listForStudent(studentId) {
    if (!useJsonStore()) return (await collection()).find({ memberIds: studentId }).sort({ updatedAt: -1 }).toArray();
    return inspectDb(db => db.indiaRestrosBatchbiteGroups.filter(group => group.memberIds.includes(studentId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  },
  async getById(id) {
    if (!useJsonStore()) return (await collection()).findOne({ id });
    return inspectDb(db => db.indiaRestrosBatchbiteGroups.find(group => group.id === id) || null);
  },
  async getByInvite(inviteCode) {
    if (!useJsonStore()) return (await collection()).findOne({ inviteCode });
    return inspectDb(db => db.indiaRestrosBatchbiteGroups.find(group => group.inviteCode === inviteCode) || null);
  },
  async getByCreationKey(organizerId, creationKey) {
    if (!useJsonStore()) return (await collection()).findOne({ organizerId, creationKey });
    return inspectDb(db => db.indiaRestrosBatchbiteGroups.find(group => group.organizerId === organizerId && group.creationKey === creationKey) || null);
  },
  async insert(group) {
    if (!useJsonStore()) {
      try { await (await collection()).insertOne(group); return group; }
      catch (error) { if (error.code === 11000) return null; throw error; }
    }
    return transact(db => {
      const duplicate = db.indiaRestrosBatchbiteGroups.some(item => item.id === group.id || item.inviteCode === group.inviteCode || (group.creationKey && item.organizerId === group.organizerId && item.creationKey === group.creationKey));
      if (duplicate) return null;
      db.indiaRestrosBatchbiteGroups.push(group);
      return group;
    });
  },
  async compareAndSwap(id, expectedRevision, nextGroup) {
    if (!useJsonStore()) {
      const result = await (await collection()).replaceOne({ id, revision: expectedRevision }, nextGroup);
      return result.modifiedCount === 1;
    }
    return transact(db => {
      const index = db.indiaRestrosBatchbiteGroups.findIndex(group => group.id === id && group.revision === expectedRevision);
      if (index < 0) return false;
      db.indiaRestrosBatchbiteGroups[index] = nextGroup;
      return true;
    });
  }
};

export async function closeIndiaRestrosBatchbiteStore() {
  if (!clientPromise) return;
  const client = await clientPromise.catch(() => null);
  clientPromise = null;
  indexPromise = null;
  await client?.close();
}
