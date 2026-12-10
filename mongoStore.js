import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { MONGO_COLLECTION_NAMES } from './mongoRepository.js';
import { createEmptyDb, normalizeDb } from './dbSchema.js';

function jsonDocument(document) {
  const serialized = JSON.stringify(document);
  if (serialized === undefined) throw new TypeError('Storage documents must be JSON serializable.');
  return JSON.parse(serialized);
}

export class MongoStore {
  constructor(repository) {
    if (!repository) throw new TypeError('A MongoDB repository is required.');
    this.repository = repository;
  }

  async loadState(session) {
    const db = createEmptyDb();
    const mongoIds = new WeakMap();
    const beforeByCollection = new Map();

    for (const collection of MONGO_COLLECTION_NAMES) {
      const before = new Map();
      const storedDocuments = await this.repository.findManyWithIds(
        collection,
        {},
        session ? { session } : {}
      );

      for (const stored of storedDocuments) {
        const { _id, ...document } = stored;
        mongoIds.set(document, _id);
        before.set(_id, structuredClone(document));
        db[collection].push(document);
      }

      beforeByCollection.set(collection, before);
    }

    normalizeDb(db, mongoIds);
    return { db, mongoIds, beforeByCollection };
  }

  async readDb() {
    return this.repository.withTransaction(async ({ session }) => {
      const { db } = await this.loadState(session);
      return db;
    });
  }

  async inspectDb(read) {
    return this.repository.withTransaction(async ({ session }) => {
      const { db } = await this.loadState(session);
      return read(db);
    });
  }

  async transact(change) {
    return this.repository.withTransaction(async ({ session }) => {
      const state = await this.loadState(session);
      const result = await change(state.db);
      await this.persistChanges(state, session);
      return result;
    });
  }

  async persistChanges({ db, mongoIds, beforeByCollection }, session) {
    for (const collection of MONGO_COLLECTION_NAMES) {
      const before = beforeByCollection.get(collection);
      const retained = new Set();
      const seen = new Set();

      if (!Array.isArray(db[collection])) {
        throw new TypeError(`Storage collection ${collection} must remain an array.`);
      }

      for (const document of db[collection]) {
        if (!document || typeof document !== 'object' || Array.isArray(document)) {
          throw new TypeError(`Storage collection ${collection} contains an invalid document.`);
        }

        let mongoId = mongoIds.get(document);
        if (mongoId === undefined && typeof document.id === 'string' &&
            before.get(document.id)?.id === document.id) {
          mongoId = document.id;
        }

        if (mongoId !== undefined && before.has(mongoId)) {
          if (seen.has(mongoId)) {
            throw new Error(`Duplicate document ID in ${collection}.`);
          }
          seen.add(mongoId);
          const previous = before.get(mongoId);
          if (previous.id !== document.id && previous.id !== undefined) {
            throw new Error('Existing application document IDs cannot be changed.');
          }
          const current = jsonDocument(document);
          if (!isDeepStrictEqual(previous, current)) {
            const replacement = await this.repository.replaceOne(
              collection,
              { _id: mongoId },
              { ...current, _id: mongoId },
              { session }
            );
            if (replacement.matchedCount !== 1) {
              throw new Error(`Concurrent update detected in ${collection}.`);
            }
          }
          retained.add(mongoId);
          continue;
        }

        mongoId = typeof document.id === 'string' && document.id
          ? document.id
          : randomUUID();
        if (seen.has(mongoId) || before.has(mongoId)) {
          throw new Error(`Duplicate document ID in ${collection}.`);
        }
        seen.add(mongoId);
        await this.repository.insertOne(
          collection,
          { ...jsonDocument(document), _id: mongoId },
          { session }
        );
      }

      for (const mongoId of before.keys()) {
        if (!retained.has(mongoId)) {
          await this.repository.deleteOne(collection, { _id: mongoId }, { session });
        }
      }
    }
  }
}
