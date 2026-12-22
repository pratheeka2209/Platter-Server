import assert from 'node:assert/strict';
import test from 'node:test';
import { MONGO_COLLECTION_NAMES } from '../mongoRepository.js';
import { MongoStore } from '../mongoStore.js';
import { closeStore, initializeStore, inspectDb } from '../store.js';

class MemoryRepository {
  constructor(seed = {}) {
    this.collections = new Map(
      MONGO_COLLECTION_NAMES.map(name => [
        name,
        new Map((seed[name] || []).map(document => [document._id, structuredClone(document)]))
      ])
    );
  }

  async withTransaction(operation) {
    const snapshot = new Map(
      [...this.collections].map(([name, documents]) => [
        name,
        new Map([...documents].map(([id, document]) => [id, structuredClone(document)]))
      ])
    );
    try {
      return await operation({ session: {} });
    } catch (error) {
      this.collections = snapshot;
      throw error;
    }
  }

  async findManyWithIds(collection, filter) {
    const documents = [...this.collections.get(collection).values()];
    return documents.filter(document =>
      Object.entries(filter).every(([key, value]) => document[key] === value)
    ).map(document => structuredClone(document));
  }

  async insertOne(collection, document) {
    const documents = this.collections.get(collection);
    if (documents.has(document._id)) throw Object.assign(new Error('duplicate key'), { code: 11000 });
    documents.set(document._id, structuredClone(document));
    return { acknowledged: true, insertedId: document._id };
  }

  async replaceOne(collection, filter, replacement) {
    const documents = this.collections.get(collection);
    if (!documents.has(filter._id)) return { acknowledged: true, matchedCount: 0 };
    documents.set(filter._id, structuredClone(replacement));
    return { acknowledged: true, matchedCount: 1 };
  }

  async deleteOne(collection, filter) {
    const deletedCount = this.collections.get(collection).delete(filter._id) ? 1 : 0;
    return { acknowledged: true, deletedCount };
  }

  async close() {}

  get(collection, id) {
    const document = this.collections.get(collection).get(id);
    return document ? structuredClone(document) : null;
  }
}

test('MongoStore keeps IDs, hashes, session records and encrypted OAuth fields intact', async () => {
  const oauthEnvelope = {
    version: 1,
    algorithm: 'aes-256-gcm',
    iv: 'test-iv',
    authTag: 'test-tag',
    ciphertext: 'encrypted-test-value'
  };
  const repository = new MemoryRepository({
    students: [{
      _id: 'student-existing',
      id: 'student-existing',
      email: 'existing@example.edu',
      passwordHash: 'existing-hash',
      passwordSalt: 'existing-salt',
      name: 'Before'
    }],
    authSessions: [{
      _id: 'existing-session-hash-id',
      tokenHash: 'existing-session-hash',
      studentId: 'student-existing',
      expiresAt: 1893456000000
    }],
    swiggyConnections: [{
      _id: 'existing-encrypted-connection-id',
      studentId: 'student-existing',
      accessToken: oauthEnvelope
    }]
  });
  const store = new MongoStore(repository);

  const originalSession = await store.inspectDb(db =>
    db.authSessions.find(session => session.studentId === 'student-existing')
  );
  assert.equal(originalSession.tokenHash, 'existing-session-hash');

  await store.transact(db => {
    db.students.find(student => student.id === 'student-existing').name = 'After';
    db.favorites.push({
      studentId: 'student-existing',
      offerId: 'biryani',
      createdAt: '2026-12-10T00:00:00.000Z'
    });
  });

  assert.equal(repository.get('students', 'student-existing').id, 'student-existing');
  assert.equal(repository.get('students', 'student-existing').passwordHash, 'existing-hash');
  assert.equal(repository.get('students', 'student-existing').passwordSalt, 'existing-salt');
  assert.equal(repository.get('students', 'student-existing').name, 'After');
  assert.deepEqual(repository.get('authSessions', 'existing-session-hash-id'), {
    _id: 'existing-session-hash-id',
    tokenHash: 'existing-session-hash',
    studentId: 'student-existing',
    expiresAt: 1893456000000
  });
  assert.deepEqual(
    repository.get('swiggyConnections', 'existing-encrypted-connection-id').accessToken,
    oauthEnvelope
  );
  assert.equal(repository.collections.get('favorites').size, 1);
});

test('MongoStore deletes only records removed by the application transaction', async () => {
  const repository = new MemoryRepository({
    favorites: [
      { _id: 'favorite-a', studentId: 'student-a', offerId: 'biryani' },
      { _id: 'favorite-b', studentId: 'student-b', offerId: 'pizza' }
    ]
  });
  const store = new MongoStore(repository);

  await store.transact(db => {
    db.favorites = db.favorites.filter(favorite => favorite.studentId !== 'student-a');
  });

  assert.equal(repository.get('favorites', 'favorite-a'), null);
  assert.deepEqual(repository.get('favorites', 'favorite-b'), {
    _id: 'favorite-b',
    studentId: 'student-b',
    offerId: 'pizza'
  });
});

test('MongoStore rolls back persistence when a transaction callback fails', async () => {
  const repository = new MemoryRepository({
    students: [{ _id: 'student-a', id: 'student-a', name: 'Original' }]
  });
  const store = new MongoStore(repository);

  await assert.rejects(store.transact(db => {
    db.students[0].name = 'Uncommitted';
    throw new Error('transaction rejected');
  }), /transaction rejected/);

  assert.equal(repository.get('students', 'student-a').name, 'Original');
});

test('production storage initialization fails closed without MongoDB configuration', async () => {
  const originalEnvironment = {
    nodeEnv: process.env.NODE_ENV,
    dataFile: process.env.CAMPUSBITE_DATA_FILE,
    mongoUri: process.env.MONGODB_URI
  };
  process.env.CAMPUSBITE_DATA_FILE = 'must-not-fallback-to-json.json';
  delete process.env.MONGODB_URI;
  process.env.NODE_ENV = 'production';

  try {
    await assert.rejects(
      initializeStore(),
      error => error.code === 'MONGODB_URI_MISSING'
    );

    const repository = new MemoryRepository({
      students: [{ _id: 'student-a', id: 'student-a', name: 'Mongo-backed' }]
    });
    await initializeStore({ repository });
    assert.equal(await inspectDb(db => db.students[0].name), 'Mongo-backed');
  } finally {
    await closeStore();
    if (originalEnvironment.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalEnvironment.nodeEnv;
    if (originalEnvironment.dataFile === undefined) delete process.env.CAMPUSBITE_DATA_FILE;
    else process.env.CAMPUSBITE_DATA_FILE = originalEnvironment.dataFile;
    if (originalEnvironment.mongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalEnvironment.mongoUri;
  }
});
