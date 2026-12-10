import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoRepository } from './mongoRepository.js';
import { createEmptyDb, normalizeDb } from './dbSchema.js';
import { MongoStore } from './mongoStore.js';

const base = path.dirname(fileURLToPath(import.meta.url));
export const dataPath = process.env.CAMPUSBITE_DATA_FILE || path.join(base, 'data', 'db.json');
let activeStore = null;
let initialization = null;
let tail = Promise.resolve();

async function readJsonDb() {
  try {
    const raw = JSON.parse(await fs.readFile(dataPath, 'utf8'));
    return normalizeDb({ ...createEmptyDb(), ...raw });
  } catch (error) {
    if (error.code === 'ENOENT') return createEmptyDb();
    throw new Error('The application data file is invalid or unreadable.');
  }
}

async function atomicWrite(db) {
  await fs.mkdir(path.dirname(dataPath), { recursive: true });
  const temp = `${dataPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(db, null, 2), { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temp, dataPath);
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

function createJsonStore() {
  return {
    async readDb() {
      return readJsonDb();
    },
    async inspectDb(read) {
      return read(await readJsonDb());
    },
    async transact(change) {
      const db = await readJsonDb();
      const result = await change(db);
      await atomicWrite(db);
      return result;
    }
  };
}

function enqueue(operation) {
  const result = tail.then(operation);
  tail = result.catch(() => {});
  return result;
}

function requireStore() {
  if (!activeStore) throw new Error('Application storage has not been initialized.');
  return activeStore;
}

export async function initializeStore({ repository } = {}) {
  if (activeStore) return activeStore;
  if (initialization) return initialization;

  initialization = (async () => {
    if (!repository && process.env.NODE_ENV === 'test' && process.env.CAMPUSBITE_DATA_FILE) {
      activeStore = createJsonStore();
      return activeStore;
    }

    const mongoRepository = repository || await MongoRepository.connect();
    activeStore = new MongoStore(mongoRepository);
    return activeStore;
  })();

  try {
    return await initialization;
  } catch (error) {
    initialization = null;
    throw error;
  }
}

export function readDb() {
  return enqueue(() => requireStore().readDb());
}

export function transact(change) {
  if (typeof change !== 'function') throw new TypeError('A storage transaction callback is required.');
  return enqueue(() => requireStore().transact(change));
}

export function inspectDb(read) {
  if (typeof read !== 'function') throw new TypeError('A storage read callback is required.');
  return enqueue(() => requireStore().inspectDb(read));
}

export async function closeStore() {
  const store = activeStore;
  activeStore = null;
  initialization = null;
  if (store instanceof MongoStore) await store.repository.close();
}
