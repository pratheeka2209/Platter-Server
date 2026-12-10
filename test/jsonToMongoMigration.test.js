import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MONGO_COLLECTION_NAMES } from '../mongoRepository.js';
import { migrateJsonFile } from '../scripts/migrateJsonToMongo.js';

function sourceData(overrides = {}) {
  const source = Object.fromEntries(MONGO_COLLECTION_NAMES.map(name => [name, []]));
  Object.assign(source, {
    students: [{
      id: 'student-a',
      email: 'student-a@example.edu',
      passwordHash: 'test-hash',
      passwordSalt: 'test-salt',
      createdAt: '2026-01-01T00:00:00.000Z'
    }],
    authSessions: [{
      tokenHash: 'test-session-hash',
      studentId: 'student-a',
      expiresAt: 1893456000000
    }],
    swiggyConnections: [{
      studentId: 'student-a',
      accessToken: {
        version: 1,
        algorithm: 'aes-256-gcm',
        iv: 'test-iv',
        authTag: 'test-tag',
        ciphertext: 'encrypted-test-payload'
      },
      refreshToken: {
        version: 1,
        algorithm: 'aes-256-gcm',
        iv: 'test-refresh-iv',
        authTag: 'test-refresh-tag',
        ciphertext: 'encrypted-refresh-test-payload'
      },
      expiresAt: 1893456000000
    }]
  }, overrides);
  return source;
}

async function writeFixture(t, contents, filename = 'db.json') {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'campusbite-migration-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sourcePath = path.join(directory, filename);
  await writeFile(sourcePath, contents, 'utf8');
  return sourcePath;
}

function withoutMongoId(document) {
  if (!document) return null;
  const { _id, ...result } = document;
  return structuredClone(result);
}

function matches(document, filter, options = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = document[key];
    if (expected === null) return actual === null || actual === undefined;
    if (key === 'email' && options.collation?.strength === 2 &&
        typeof actual === 'string' && typeof expected === 'string') {
      return actual.toLowerCase() === expected.toLowerCase();
    }
    return actual === expected;
  });
}

class MockRepository {
  constructor() {
    this.documents = new Map(MONGO_COLLECTION_NAMES.map(name => [name, new Map()]));
    this.writes = [];
    this.reads = 0;
    this.closed = false;
  }

  seed(collection, id, document) {
    this.documents.get(collection).set(id, { ...structuredClone(document), _id: id });
  }

  async findById(collection, id) {
    this.reads += 1;
    return withoutMongoId(this.documents.get(collection).get(id));
  }

  async findOne(collection, filter, options) {
    this.reads += 1;
    const found = [...this.documents.get(collection).values()]
      .find(document => matches(document, filter, options));
    return withoutMongoId(found);
  }

  async insertOne(collection, document) {
    const stored = structuredClone(document);
    if (!stored._id && typeof stored.id === 'string') stored._id = stored.id;
    if (!stored._id) throw new Error('test repository requires deterministic IDs');
    const docs = this.documents.get(collection);
    if (docs.has(stored._id)) throw Object.assign(new Error('duplicate key'), { code: 11000 });
    docs.set(stored._id, stored);
    this.writes.push({ collection, id: stored._id });
    return { acknowledged: true, insertedId: stored._id };
  }

  async close() {
    this.closed = true;
  }

  count(collection) {
    return this.documents.get(collection).size;
  }
}

test('dry-run reports per-collection counts and performs no writes or index creation', async t => {
  const source = sourceData();
  const sourcePath = await writeFixture(t, JSON.stringify(source));
  const repository = new MockRepository();
  let factoryOptions;

  const report = await migrateJsonFile({
    sourcePath,
    dryRun: true,
    repositoryFactory: async options => {
      factoryOptions = options;
      return repository;
    }
  });

  assert.equal(report.status, 'dry-run');
  assert.deepEqual(factoryOptions, { ensureIndexes: false });
  assert.equal(repository.writes.length, 0);
  assert.equal(repository.count('students'), 0);
  assert.ok(repository.reads > 0);
  assert.equal(collection(report, 'students').sourceCount, 1);
  assert.equal(collection(report, 'students').plannedImportCount, 1);
  assert.equal(collection(report, 'students').documentIdCount, 1);
  assert.equal(collection(report, 'authSessions').sourceCount, 1);
  assert.equal(collection(report, 'authSessions').derivedIdCount, 1);
  assert.equal(collection(report, 'swiggyConnections').plannedImportCount, 1);
  assert.equal(report.collections.length, MONGO_COLLECTION_NAMES.length);
  assert.equal(report.totals.sourceCount, 3);
  assert.equal(report.validationErrors.length, 0);
  assert.equal(repository.closed, true);
  assert.equal(JSON.stringify(report).includes(source.students[0].email), false);
  assert.equal(JSON.stringify(report).includes('encrypted-test-payload'), false);
});

test('repeated explicit imports skip identical documents and preserve OAuth envelopes', async t => {
  const source = sourceData();
  const sourcePath = await writeFixture(t, JSON.stringify(source));
  const repository = new MockRepository();

  const first = await migrateJsonFile({ sourcePath, repository, dryRun: false });
  const firstWriteCount = repository.writes.length;
  const second = await migrateJsonFile({ sourcePath, repository, dryRun: false });

  assert.equal(first.status, 'completed');
  assert.equal(first.totals.importedCount, 3);
  assert.equal(second.status, 'completed');
  assert.equal(second.totals.importedCount, 0);
  assert.equal(second.totals.skippedCount, 3);
  assert.equal(repository.writes.length, firstWriteCount);
  assert.equal(repository.count('students'), 1);
  assert.equal(repository.count('authSessions'), 1);
  assert.equal(repository.count('swiggyConnections'), 1);
  assert.deepEqual(
    await repository.findOne('swiggyConnections', { studentId: 'student-a' }),
    source.swiggyConnections[0]
  );
  assert.equal(JSON.stringify(second).includes(source.students[0].email), false);
  assert.equal(JSON.stringify(second).includes('encrypted-refresh-test-payload'), false);
});

test('malformed JSON fails validation without connecting or writing', async t => {
  const sourcePath = await writeFixture(t, '{"students": [');
  let factoryCalls = 0;

  const report = await migrateJsonFile({
    sourcePath,
    repositoryFactory: async () => {
      factoryCalls += 1;
      return new MockRepository();
    }
  });

  assert.equal(report.status, 'blocked');
  assert.equal(report.validationErrors[0].code, 'INVALID_JSON');
  assert.equal(report.totals.validationErrorCount, 1);
  assert.equal(factoryCalls, 0);
});

test('a conflicting existing ID blocks the entire import without overwriting or partial writes', async t => {
  const source = sourceData({
    students: [
      { id: 'student-a', email: 'student-a@example.edu', name: 'Changed source record' },
      { id: 'student-b', email: 'student-b@example.edu', name: 'New record' }
    ],
    authSessions: [],
    swiggyConnections: []
  });
  const sourcePath = await writeFixture(t, JSON.stringify(source));
  const repository = new MockRepository();
  repository.seed('students', 'student-a', {
    id: 'student-a',
    email: 'student-a@example.edu',
    name: 'Existing database record'
  });

  const report = await migrateJsonFile({ sourcePath, repository, dryRun: false });

  assert.equal(report.status, 'blocked');
  assert.equal(report.totals.conflictCount, 1);
  assert.equal(report.conflicts[0].code, 'EXISTING_ID_CONTENT_MISMATCH');
  assert.equal(report.totals.plannedImportCount, 1);
  assert.equal(repository.writes.length, 0);
  assert.equal((await repository.findById('students', 'student-a')).name, 'Existing database record');
  assert.equal(repository.count('students'), 1);
});

test('rejects duplicate source IDs and unmapped collections before database access', async t => {
  const source = sourceData({
    students: [
      { id: 'duplicate-id', email: 'one@example.edu' },
      { id: 'duplicate-id', email: 'two@example.edu' }
    ],
    unknownCollection: [{ id: 'not-imported' }]
  });
  const sourcePath = await writeFixture(t, JSON.stringify(source));
  let factoryCalls = 0;

  const report = await migrateJsonFile({
    sourcePath,
    repositoryFactory: async () => {
      factoryCalls += 1;
      return new MockRepository();
    }
  });

  assert.equal(report.status, 'blocked');
  assert.ok(report.validationErrors.some(error => error.code === 'DUPLICATE_DOCUMENT_ID'));
  assert.ok(report.validationErrors.some(error => error.code === 'UNMAPPED_TOP_LEVEL_FIELD'));
  assert.equal(factoryCalls, 0);
});

test('refuses db.json.bak even when explicitly passed as a source path', async t => {
  const sourcePath = await writeFixture(t, JSON.stringify(sourceData()), 'db.json.bak');
  let factoryCalls = 0;
  const report = await migrateJsonFile({
    sourcePath,
    dryRun: false,
    repositoryFactory: async () => {
      factoryCalls += 1;
      return new MockRepository();
    }
  });

  assert.equal(report.status, 'blocked');
  assert.equal(report.validationErrors[0].code, 'BACKUP_SOURCE_NOT_ALLOWED');
  assert.equal(factoryCalls, 0);
});

function collection(report, name) {
  return report.collections.find(item => item.collection === name);
}
