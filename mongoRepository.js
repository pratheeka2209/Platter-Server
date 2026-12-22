import { MongoClient } from 'mongodb';

export const MONGO_COLLECTION_NAMES = Object.freeze([
  'students',
  'groups',
  'swiggyGroups',
  'orders',
  'individualOrders',
  'groupOrders',
  'sessions',
  'authSessions',
  'favorites',
  'connections',
  'idempotency',
  'swiggyConnections',
  'swiggyOAuthClients',
  'swiggyOAuthStates',
  'swiggyAddressSelections'
]);

const INDEXES = Object.freeze({
  students: [
    {
      key: { email: 1 },
      options: {
        name: 'students_email_unique',
        unique: true,
        collation: { locale: 'en', strength: 2 },
        partialFilterExpression: { email: { $type: 'string' } }
      }
    }
  ],
  groups: [
    {
      key: { inviteCode: 1 },
      options: {
        name: 'groups_invite_code_unique',
        unique: true,
        partialFilterExpression: { inviteCode: { $type: 'string' } }
      }
    }
  ],
  swiggyGroups: [
    {
      key: { inviteCode: 1 },
      options: {
        name: 'swiggy_groups_invite_code_unique',
        unique: true,
        partialFilterExpression: { inviteCode: { $type: 'string' } }
      }
    }
  ],
  authSessions: [
    {
      key: { tokenHash: 1 },
      options: { name: 'auth_sessions_token_hash_unique', unique: true }
    }
  ],
  favorites: [
    {
      key: { studentId: 1, offerId: 1 },
      options: {
        name: 'favorites_offer_unique',
        unique: true,
        partialFilterExpression: { offerId: { $type: 'string' } }
      }
    },
    {
      key: {
        studentId: 1,
        providerType: 1,
        itemType: 1,
        restaurantId: 1,
        swiggyItemId: 1
      },
      options: {
        name: 'favorites_swiggy_item_unique',
        unique: true,
        partialFilterExpression: { providerType: 'swiggy' }
      }
    }
  ],
  connections: [
    {
      key: { ownerId: 1, studentId: 1 },
      options: { name: 'connections_owner_student_unique', unique: true }
    }
  ],
  idempotency: [
    {
      key: { ownerId: 1, scope: 1, key: 1 },
      options: { name: 'idempotency_owner_scope_key_unique', unique: true }
    }
  ],
  swiggyConnections: [
    {
      key: { studentId: 1 },
      options: { name: 'swiggy_connections_student_unique', unique: true }
    }
  ],
  swiggyOAuthStates: [
    {
      key: { stateHash: 1 },
      options: { name: 'swiggy_oauth_state_hash_unique', unique: true }
    }
  ],
  swiggyAddressSelections: [
    {
      key: { studentId: 1 },
      options: { name: 'swiggy_address_selection_student_unique', unique: true }
    }
  ]
});

export class MongoRepositoryError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'MongoRepositoryError';
    this.code = code;
  }
}

function connectionErrorDetails(error) {
  const pending = [error];
  const seen = new Set();
  const details = [];

  while (pending.length && details.length < 20) {
    const current = pending.shift();
    if (!current || (typeof current !== 'object' && typeof current !== 'function') ||
        seen.has(current)) {
      continue;
    }

    seen.add(current);
    details.push({
      name: current.name,
      code: current.code,
      codeName: current.codeName,
      serverSelectionTimedOut: typeof current.message === 'string' &&
        /server selection timed out/i.test(current.message)
    });

    if (current.cause) pending.push(current.cause);
    if (current.originalError) pending.push(current.originalError);
    if (Array.isArray(current.errors)) pending.push(...current.errors);
    if (current.reason?.servers instanceof Map) {
      for (const server of current.reason.servers.values()) {
        if (server.error) pending.push(server.error);
      }
    }
  }

  return details;
}

function classifyConnectionError(error) {
  const details = connectionErrorDetails(error);
  const names = details.map(detail => detail.name);
  const codes = details.map(detail => detail.code);
  const codeNames = details.map(detail => detail.codeName);

  if (names.includes('MongoParseError') || codes.includes('ERR_INVALID_URL')) {
    return {
      code: 'MONGODB_URI_INVALID',
      message: 'MongoDB URI is invalid. Check its scheme, host, escaping, and options.'
    };
  }
  if (codes.includes(18) || codeNames.includes('AuthenticationFailed')) {
    return {
      code: 'MONGODB_AUTHENTICATION_FAILED',
      message: 'MongoDB authentication failed. Check the Atlas database-user configuration.'
    };
  }
  if (codes.some(code => [
    'ENOTFOUND',
    'EAI_AGAIN',
    'ENODATA',
    'ESERVFAIL',
    'EREFUSED'
  ].includes(code))) {
    return {
      code: 'MONGODB_DNS_FAILED',
      message: 'MongoDB DNS resolution failed. Check the Atlas hostname and DNS resolver.'
    };
  }
  if (codes.some(code => [
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'EPIPE'
  ].includes(code))) {
    return {
      code: 'MONGODB_NETWORK_FAILED',
      message: 'MongoDB network connection failed. Check Atlas network access and firewall rules.'
    };
  }
  if (codes.some(code =>
    typeof code === 'string' &&
    (/^(CERT|ERR_TLS|ERR_SSL)/.test(code) || code === 'SELF_SIGNED_CERT_IN_CHAIN')
  )) {
    return {
      code: 'MONGODB_TLS_FAILED',
      message: 'MongoDB TLS negotiation failed. Check TLS support and system configuration.'
    };
  }
  if (names.includes('MongoServerSelectionError')) {
    if (details.some(detail => detail.serverSelectionTimedOut)) {
      return {
        code: 'MONGODB_SERVER_SELECTION_TIMEOUT',
        message: 'MongoDB server selection timed out. Check cluster state, Atlas network access, and firewall rules.'
      };
    }
    return {
      code: 'MONGODB_SERVER_SELECTION_FAILED',
      message: 'No MongoDB server could be selected. Check cluster state, DNS, and network access.'
    };
  }

  return {
    code: 'MONGODB_CONNECTION_FAILED',
    message: 'MongoDB connection failed. Check the Atlas cluster, network access, and credentials.'
  };
}

async function closeAfterInitializationFailure(client) {
  if (!client) return;
  try {
    await client.close();
  } catch {
    // Keep the sanitized initialization error as the primary failure.
  }
}

function toMongoDocument(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new TypeError('MongoDB documents must be objects.');
  }
  const result = { ...document };
  if (result._id === undefined && typeof result.id === 'string' && result.id) {
    result._id = result.id;
  }
  return result;
}

function toApplicationDocument(document) {
  if (!document) return null;
  const { _id, ...result } = document;
  return result;
}

export class MongoRepository {
  constructor(client, database) {
    if (!client || !database) throw new TypeError('A MongoDB client and database are required.');
    this.client = client;
    this.database = database;
  }

  static async connect({
    uri = process.env.MONGODB_URI,
    databaseName,
    clientOptions = {},
    ensureIndexes = true,
    MongoClientClass = MongoClient
  } = {}) {
    if (typeof uri !== 'string' || !uri.trim()) {
      throw new MongoRepositoryError(
        'MONGODB_URI is required to connect to MongoDB.',
        'MONGODB_URI_MISSING'
      );
    }

    let client;
    try {
      client = new MongoClientClass(uri, {
        appName: 'CampusBite',
        serverSelectionTimeoutMS: 5000,
        ...clientOptions
      });
      await client.connect();
    } catch (error) {
      await closeAfterInitializationFailure(client);
      const details = classifyConnectionError(error);
      throw new MongoRepositoryError(details.message, details.code);
    }

    try {
      const repository = new MongoRepository(client, client.db(databaseName));
      if (ensureIndexes) await repository.ensureIndexes();
      return repository;
    } catch {
      await closeAfterInitializationFailure(client);
      throw new MongoRepositoryError(
        'MongoDB storage initialization failed.',
        'MONGODB_INITIALIZATION_FAILED'
      );
    }
  }

  collection(name) {
    if (!MONGO_COLLECTION_NAMES.includes(name)) {
      throw new RangeError(`Unknown CampusBite collection: ${name}`);
    }
    return this.database.collection(name);
  }

  async ensureIndexes() {
    for (const [collectionName, indexes] of Object.entries(INDEXES)) {
      const collection = this.collection(collectionName);
      for (const index of indexes) {
        await collection.createIndex(index.key, { ...index.options });
      }
    }
  }

  async findById(collectionName, id, options = {}) {
    const document = await this.collection(collectionName).findOne({ _id: id }, options);
    return toApplicationDocument(document);
  }

  async findOne(collectionName, filter, options = {}) {
    const document = await this.collection(collectionName).findOne(filter, options);
    return toApplicationDocument(document);
  }

  async findStudentByEmail(email) {
    return this.findOne(
      'students',
      { email },
      { collation: { locale: 'en', strength: 2 } }
    );
  }

  async findMany(collectionName, filter = {}, options = {}) {
    const documents = await this.collection(collectionName).find(filter, options).toArray();
    return documents.map(toApplicationDocument);
  }

  async findManyWithIds(collectionName, filter = {}, options = {}) {
    return this.collection(collectionName).find(filter, options).toArray();
  }

  async insertOne(collectionName, document, options = {}) {
    return this.collection(collectionName).insertOne(toMongoDocument(document), options);
  }

  async insertMany(collectionName, documents, options = {}) {
    if (!Array.isArray(documents)) throw new TypeError('MongoDB insertMany requires an array.');
    return this.collection(collectionName).insertMany(
      documents.map(toMongoDocument),
      options
    );
  }

  async updateOne(collectionName, filter, update, options = {}) {
    return this.collection(collectionName).updateOne(filter, update, options);
  }

  async replaceOne(collectionName, filter, document, options = {}) {
    return this.collection(collectionName).replaceOne(
      filter,
      toMongoDocument(document),
      options
    );
  }

  async deleteOne(collectionName, filter, options = {}) {
    return this.collection(collectionName).deleteOne(filter, options);
  }

  async withTransaction(operation, transactionOptions) {
    if (typeof operation !== 'function') throw new TypeError('A transaction callback is required.');
    const session = this.client.startSession();
    try {
      return await session.withTransaction(
        () => operation({ session }),
        transactionOptions
      );
    } finally {
      await session.endSession();
    }
  }

  async close() {
    await this.client.close();
  }
}
