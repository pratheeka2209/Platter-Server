import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MongoRepository,
  MongoRepositoryError
} from '../mongoRepository.js';

function matches(document, filter, options = {}) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$gte' in value) {
      return document[key] >= value.$gte;
    }
    if (key === 'email' && options.collation?.strength === 2 &&
        typeof document[key] === 'string' && typeof value === 'string') {
      return document[key].toLowerCase() === value.toLowerCase();
    }
    return document[key] === value;
  });
}

class FakeCollection {
  constructor() {
    this.documents = [];
    this.indexes = [];
  }

  async createIndex(key, options) {
    this.indexes.push({ key, options });
    return options.name;
  }

  async insertOne(document) {
    const saved = { ...document, _id: document._id ?? `generated-${this.documents.length + 1}` };
    if (this.documents.some(existing => existing._id === saved._id)) {
      throw Object.assign(new Error('duplicate key'), { code: 11000 });
    }
    this.documents.push(saved);
    return { acknowledged: true, insertedId: saved._id };
  }

  async insertMany(documents) {
    const insertedIds = {};
    for (const [index, document] of documents.entries()) {
      const result = await this.insertOne(document);
      insertedIds[index] = result.insertedId;
    }
    return { acknowledged: true, insertedCount: documents.length, insertedIds };
  }

  async findOne(filter, options) {
    return this.documents.find(document => matches(document, filter, options)) ?? null;
  }

  find(filter) {
    return {
      toArray: async () => this.documents.filter(document => matches(document, filter))
    };
  }

  async updateOne(filter, update) {
    const document = this.documents.find(candidate => matches(candidate, filter));
    if (!document) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    for (const [key, value] of Object.entries(update.$set || {})) document[key] = value;
    for (const [key, value] of Object.entries(update.$inc || {})) {
      document[key] = (document[key] || 0) + value;
    }
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  }

  async replaceOne(filter, replacement) {
    const index = this.documents.findIndex(document => matches(document, filter));
    if (index < 0) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    this.documents[index] = { ...replacement, _id: this.documents[index]._id };
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  }

  async deleteOne(filter) {
    const index = this.documents.findIndex(document => matches(document, filter));
    if (index < 0) return { acknowledged: true, deletedCount: 0 };
    this.documents.splice(index, 1);
    return { acknowledged: true, deletedCount: 1 };
  }
}

class FakeDatabase {
  constructor() {
    this.collections = new Map();
  }

  collection(name) {
    if (!this.collections.has(name)) this.collections.set(name, new FakeCollection());
    return this.collections.get(name);
  }
}

class FakeSession {
  constructor() {
    this.ended = false;
    this.transactionCount = 0;
  }

  async withTransaction(callback) {
    this.transactionCount += 1;
    return callback();
  }

  async endSession() {
    this.ended = true;
  }
}

class FakeMongoClient {
  static instances = [];

  constructor(uri) {
    this.uri = uri;
    this.database = new FakeDatabase();
    this.session = new FakeSession();
    this.closed = false;
    FakeMongoClient.instances.push(this);
  }

  async connect() {
    if (this.shouldFail) throw new Error(`connection failed for ${this.uri}`);
  }

  db(name) {
    this.databaseName = name;
    return this.database;
  }

  startSession() {
    return this.session;
  }

  async close() {
    this.closed = true;
  }
}

test('requires MONGODB_URI without attempting a connection', async () => {
  await assert.rejects(
    MongoRepository.connect({ uri: '' }),
    error => error instanceof MongoRepositoryError && error.code === 'MONGODB_URI_MISSING'
  );
});

test('sanitizes MongoDB connection failures and closes the failed client', async () => {
  const secretUri = 'mongodb+srv://user:do-not-log@example.invalid/campusbite';
  class UnavailableMongoClient extends FakeMongoClient {
    async connect() {
      throw new Error(`simulated failure: ${secretUri}`);
    }
  }

  const logged = [];
  const originalConsole = {
    log: console.log,
    warn: console.warn,
    error: console.error
  };
  for (const method of Object.keys(originalConsole)) {
    console[method] = (...args) => logged.push(args.join(' '));
  }
  let error;
  try {
    error = await MongoRepository.connect({
      uri: secretUri,
      MongoClientClass: UnavailableMongoClient
    }).then(
      () => null,
      caught => caught
    );
  } finally {
    for (const [method, original] of Object.entries(originalConsole)) {
      console[method] = original;
    }
  }

  assert.ok(error instanceof MongoRepositoryError);
  assert.equal(error.code, 'MONGODB_CONNECTION_FAILED');
  assert.equal(error.message.includes(secretUri), false);
  assert.equal(error.message.includes('do-not-log'), false);
  assert.deepEqual(logged, []);
  assert.equal(UnavailableMongoClient.instances.at(-1).closed, true);
});

test('classifies connection failures without exposing low-level error details', async () => {
  const cases = [
    { code: 'ENOTFOUND', expected: 'MONGODB_DNS_FAILED' },
    { code: 'ETIMEDOUT', expected: 'MONGODB_NETWORK_FAILED' },
    { code: 'ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR', expected: 'MONGODB_TLS_FAILED' },
    {
      name: 'MongoServerSelectionError',
      message: 'Server selection timed out after 5000 ms',
      expected: 'MONGODB_SERVER_SELECTION_TIMEOUT'
    },
    {
      code: 18,
      codeName: 'AuthenticationFailed',
      expected: 'MONGODB_AUTHENTICATION_FAILED'
    }
  ];

  for (const testCase of cases) {
    class ClassifiedFailureClient extends FakeMongoClient {
      async connect() {
        throw Object.assign(new Error('private connection detail'), testCase);
      }
    }

    await assert.rejects(
      MongoRepository.connect({
        uri: 'mongodb://user:private-password@atlas.example.invalid/campusbite',
        MongoClientClass: ClassifiedFailureClient
      }),
      error => {
        assert.ok(error instanceof MongoRepositoryError);
        assert.equal(error.code, testCase.expected);
        assert.equal(error.message.includes('private connection detail'), false);
        assert.equal(error.message.includes('Server selection timed out'), false);
        assert.equal(error.message.includes('private-password'), false);
        return true;
      }
    );
  }
});

test('classifies malformed MongoDB URIs without exposing them', async () => {
  await assert.rejects(
    MongoRepository.connect({ uri: 'not-a-mongodb-uri' }),
    error => {
      assert.ok(error instanceof MongoRepositoryError);
      assert.equal(error.code, 'MONGODB_URI_INVALID');
      assert.equal(error.message.includes('not-a-mongodb-uri'), false);
      return true;
    }
  );
});

test('connects, creates indexes, and preserves document IDs through repository operations', async () => {
  FakeMongoClient.instances = [];
  const repository = await MongoRepository.connect({
    uri: 'mongodb://localhost:27017/campusbite-test',
    databaseName: 'campusbite-test',
    MongoClientClass: FakeMongoClient
  });
  const client = FakeMongoClient.instances.at(-1);
  assert.equal(client.databaseName, 'campusbite-test');
  assert.ok(client.database.collections.size > 0);

  const student = {
    id: 'student-1',
    email: 'student@example.edu',
    passwordHash: 'kept-as-is',
    passwordSalt: 'kept-as-is-too',
    loginCount: 0
  };
  await repository.insertOne('students', student);
  assert.deepEqual(await repository.findById('students', student.id), student);
  assert.deepEqual(await repository.findOne('students', { email: student.email }), student);
  assert.deepEqual(await repository.findStudentByEmail(student.email.toUpperCase()), student);
  assert.deepEqual(await repository.findMany('students'), [student]);
  assert.equal((await repository.findManyWithIds('students'))[0]._id, student.id);

  await repository.updateOne(
    'students',
    { id: student.id, loginCount: { $gte: 0 } },
    { $inc: { loginCount: 1 }, $set: { displayName: 'Student One' } }
  );
  assert.deepEqual(await repository.findById('students', student.id), {
    ...student,
    loginCount: 1,
    displayName: 'Student One'
  });
  await repository.replaceOne('students', { id: student.id }, {
    ...student,
    displayName: 'Replaced'
  });
  assert.equal((await repository.findById('students', student.id)).displayName, 'Replaced');

  const encryptedConnection = {
    studentId: student.id,
    accessToken: {
      version: 1,
      algorithm: 'aes-256-gcm',
      iv: 'test-iv',
      authTag: 'test-tag',
      ciphertext: 'opaque-ciphertext'
    }
  };
  await repository.insertOne('swiggyConnections', encryptedConnection);
  assert.deepEqual(
    await repository.findOne('swiggyConnections', { studentId: student.id }),
    encryptedConnection
  );

  await repository.deleteOne('students', { id: student.id });
  assert.equal(await repository.findById('students', student.id), null);
});

test('supports a read-only connection without creating indexes', async () => {
  FakeMongoClient.instances = [];
  const repository = await MongoRepository.connect({
    uri: 'mongodb://localhost:27017/campusbite-test',
    ensureIndexes: false,
    MongoClientClass: FakeMongoClient
  });

  assert.equal(repository.database.collections.size, 0);
  await repository.close();
});

test('sets unique indexes for authentication, idempotency, favorites, and OAuth records', async () => {
  FakeMongoClient.instances = [];
  const repository = await MongoRepository.connect({
    uri: 'mongodb://localhost:27017/campusbite-test',
    MongoClientClass: FakeMongoClient
  });
  const database = repository.database;
  const indexNames = collectionName =>
    database.collection(collectionName).indexes.map(index => index.options.name);
  const indexByName = (collectionName, name) =>
    database.collection(collectionName).indexes.find(index => index.options.name === name);

  assert.ok(indexNames('students').includes('students_email_unique'));
  assert.ok(indexNames('authSessions').includes('auth_sessions_token_hash_unique'));
  assert.ok(indexNames('idempotency').includes('idempotency_owner_scope_key_unique'));
  assert.ok(indexNames('groups').includes('groups_invite_code_unique'));
  assert.ok(indexNames('swiggyGroups').includes('swiggy_groups_invite_code_unique'));
  assert.ok(indexNames('favorites').includes('favorites_offer_unique'));
  assert.ok(indexNames('favorites').includes('favorites_swiggy_item_unique'));
  assert.ok(indexNames('connections').includes('connections_owner_student_unique'));
  assert.ok(indexNames('swiggyConnections').includes('swiggy_connections_student_unique'));
  assert.ok(indexNames('swiggyOAuthStates').includes('swiggy_oauth_state_hash_unique'));
  assert.ok(indexNames('swiggyAddressSelections').includes('swiggy_address_selection_student_unique'));
  assert.ok(indexNames('students').every(name => indexByName('students', name).options.unique));
  assert.ok(indexNames('idempotency').every(name => indexByName('idempotency', name).options.unique));
});

test('runs repository updates inside a MongoDB session transaction', async () => {
  FakeMongoClient.instances = [];
  const repository = await MongoRepository.connect({
    uri: 'mongodb://localhost:27017/campusbite-test',
    MongoClientClass: FakeMongoClient
  });
  await repository.insertOne('groups', { id: 'group-1', status: 'Open' });

  const result = await repository.withTransaction(async ({ session }) => {
    assert.ok(session);
    return repository.updateOne(
      'groups',
      { id: 'group-1', status: 'Open' },
      { $set: { status: 'Payment Pending' } },
      { session }
    );
  });

  assert.equal(result.modifiedCount, 1);
  assert.equal((await repository.findById('groups', 'group-1')).status, 'Payment Pending');
  assert.equal(FakeMongoClient.instances.at(-1).session.transactionCount, 1);
  assert.equal(FakeMongoClient.instances.at(-1).session.ended, true);
});

test('rejects collection names outside the CampusBite schema', async () => {
  const repository = new MongoRepository(new FakeMongoClient('fake-uri'), new FakeDatabase());
  assert.throws(() => repository.collection('unknown'), /Unknown CampusBite collection/);
});
