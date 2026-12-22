import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotEnv } from 'dotenv';
import { MONGO_COLLECTION_NAMES, MongoRepository } from '../mongoRepository.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const serverDirectory = path.resolve(scriptDirectory, '..');
export const DEFAULT_SOURCE_PATH = path.join(serverDirectory, 'data', 'db.json');

const REPORT_FIELDS = [
  'sourceCount',
  'documentIdCount',
  'derivedIdCount',
  'plannedImportCount',
  'importedCount',
  'skippedCount',
  'conflictCount',
  'validationErrorCount'
];

function createReport(dryRun) {
  return {
    sourceFile: 'server/data/db.json',
    mode: dryRun ? 'dry-run' : 'apply',
    status: 'blocked',
    totals: Object.fromEntries(REPORT_FIELDS.map(field => [field, 0])),
    collections: MONGO_COLLECTION_NAMES.map(collection => ({
      collection,
      sourceCount: 0,
      documentIdCount: 0,
      derivedIdCount: 0,
      plannedImportCount: 0,
      importedCount: 0,
      skippedCount: 0,
      conflictCount: 0,
      validationErrorCount: 0
    })),
    validationErrors: [],
    conflicts: [],
    operationErrors: []
  };
}

function collectionReport(report, collection) {
  return report.collections.find(item => item.collection === collection);
}

function addValidationError(report, collection, index, code) {
  const entry = { code };
  if (collection) entry.collection = collection;
  if (Number.isInteger(index)) entry.index = index;
  report.validationErrors.push(entry);
  if (collection) collectionReport(report, collection).validationErrorCount += 1;
}

function addConflict(report, collection, index, code) {
  collectionReport(report, collection).conflictCount += 1;
  report.conflicts.push({ collection, index, code });
}

function addOperationError(report, collection, index, code) {
  const entry = { code };
  if (collection) entry.collection = collection;
  if (Number.isInteger(index)) entry.index = index;
  report.operationErrors.push(entry);
}

function safeOperationCode(error) {
  if (error?.code === 11000) return 'DUPLICATE_KEY';
  if (typeof error?.code === 'string' && /^MONGODB_[A-Z0-9_]{1,60}$/.test(error.code)) {
    return error.code;
  }
  return 'MONGODB_OPERATION_FAILED';
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const properties = Object.keys(value).sort().map(key =>
      `${JSON.stringify(key)}:${stableStringify(value[key])}`
    );
    return `{${properties.join(',')}}`;
  }
  return JSON.stringify(value);
}

function stringValue(document, field) {
  return typeof document[field] === 'string' && document[field].length > 0
    ? document[field]
    : null;
}

function uniqueLookup(collection, document) {
  let filter;
  let options;
  let identity;

  if (collection === 'students' && stringValue(document, 'email')) {
    const email = document.email;
    filter = { email };
    options = { collation: { locale: 'en', strength: 2 } };
    identity = ['students', email.toLowerCase()];
  } else if (['groups', 'swiggyGroups'].includes(collection) &&
      stringValue(document, 'inviteCode')) {
    filter = { inviteCode: document.inviteCode };
    identity = [collection, document.inviteCode];
  } else if (collection === 'authSessions' && stringValue(document, 'tokenHash')) {
    filter = { tokenHash: document.tokenHash };
    identity = [collection, document.tokenHash];
  } else if (collection === 'favorites' &&
      document.providerType === 'swiggy' &&
      stringValue(document, 'studentId') &&
      stringValue(document, 'itemType') &&
      stringValue(document, 'restaurantId')) {
    filter = {
      studentId: document.studentId,
      providerType: 'swiggy',
      itemType: document.itemType,
      restaurantId: document.restaurantId,
      swiggyItemId: document.swiggyItemId ?? null
    };
    identity = ['favorites', ...Object.values(filter)];
  } else if (collection === 'favorites' &&
      stringValue(document, 'studentId') &&
      stringValue(document, 'offerId')) {
    filter = { studentId: document.studentId, offerId: document.offerId };
    identity = ['favorites', document.studentId, document.offerId];
  } else if (collection === 'connections' &&
      stringValue(document, 'ownerId') &&
      stringValue(document, 'studentId')) {
    filter = { ownerId: document.ownerId, studentId: document.studentId };
    identity = ['connections', document.ownerId, document.studentId];
  } else if (collection === 'idempotency' &&
      stringValue(document, 'ownerId') &&
      stringValue(document, 'scope') &&
      stringValue(document, 'key')) {
    filter = {
      ownerId: document.ownerId,
      scope: document.scope,
      key: document.key
    };
    identity = ['idempotency', document.ownerId, document.scope, document.key];
  } else if (collection === 'swiggyConnections' &&
      stringValue(document, 'studentId')) {
    filter = { studentId: document.studentId };
    identity = ['swiggyConnections', document.studentId];
  } else if (collection === 'swiggyOAuthStates' &&
      stringValue(document, 'stateHash')) {
    filter = { stateHash: document.stateHash };
    identity = ['swiggyOAuthStates', document.stateHash];
  } else if (collection === 'swiggyAddressSelections' &&
      stringValue(document, 'studentId')) {
    filter = { studentId: document.studentId };
    identity = ['swiggyAddressSelections', document.studentId];
  }

  return filter ? { filter, options, key: stableStringify(identity) } : null;
}

function deterministicId(collection, document, lookup) {
  const identity = lookup?.key || stableStringify(document);
  const digest = createHash('sha256').update(identity, 'utf8').digest('hex');
  return `cb-import:${collection}:${digest}`;
}

function parseSource(sourceText, dryRun) {
  const report = createReport(dryRun);
  let source;
  try {
    source = JSON.parse(sourceText);
  } catch {
    addValidationError(report, null, null, 'INVALID_JSON');
    return { report, documents: [] };
  }

  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    addValidationError(report, null, null, 'INVALID_ROOT_OBJECT');
    return { report, documents: [] };
  }

  const knownCollections = new Set(MONGO_COLLECTION_NAMES);
  for (const key of Object.keys(source)) {
    if (!knownCollections.has(key)) {
      addValidationError(report, null, null, 'UNMAPPED_TOP_LEVEL_FIELD');
    }
  }

  const documents = [];
  for (const collection of MONGO_COLLECTION_NAMES) {
    const collectionData = Object.hasOwn(source, collection) ? source[collection] : [];
    if (!Array.isArray(collectionData)) {
      addValidationError(report, collection, null, 'COLLECTION_MUST_BE_ARRAY');
      continue;
    }

    const stats = collectionReport(report, collection);
    stats.sourceCount = collectionData.length;
    const seenIds = new Set();
    const seenUniqueKeys = new Set();

    for (const [index, document] of collectionData.entries()) {
      if (!document || typeof document !== 'object' || Array.isArray(document)) {
        addValidationError(report, collection, index, 'DOCUMENT_MUST_BE_OBJECT');
        continue;
      }
      if (Object.hasOwn(document, '_id')) {
        addValidationError(report, collection, index, 'RESERVED_ID_FIELD');
        continue;
      }

      const hasId = Object.hasOwn(document, 'id');
      if (hasId && (typeof document.id !== 'string' || !document.id.trim())) {
        addValidationError(report, collection, index, 'INVALID_DOCUMENT_ID');
        continue;
      }

      const lookup = uniqueLookup(collection, document);
      const mongoId = hasId ? document.id : deterministicId(collection, document, lookup);
      if (hasId) stats.documentIdCount += 1;
      else stats.derivedIdCount += 1;

      if (seenIds.has(mongoId)) {
        addValidationError(report, collection, index, 'DUPLICATE_DOCUMENT_ID');
        continue;
      }
      seenIds.add(mongoId);

      if (lookup?.key && seenUniqueKeys.has(lookup.key)) {
        addValidationError(report, collection, index, 'DUPLICATE_UNIQUE_KEY');
        continue;
      }
      if (lookup?.key) seenUniqueKeys.add(lookup.key);

      documents.push({
        collection,
        index,
        mongoId,
        sourceDocument: document,
        mongoDocument: hasId ? document : { ...document, _id: mongoId },
        hasId,
        lookup
      });
    }
  }

  return { report, documents };
}

function sameDocument(left, right) {
  return stableStringify(left) === stableStringify(right);
}

function finalizeReport(report, status) {
  report.status = status;
  for (const field of REPORT_FIELDS) {
    report.totals[field] = report.collections.reduce((total, item) => total + item[field], 0);
  }
  report.totals.validationErrorCount = report.validationErrors.length;
  return report;
}

async function findExistingNaturalKey(repository, entry) {
  if (!entry.lookup) return null;
  return repository.findOne(
    entry.collection,
    entry.lookup.filter,
    entry.lookup.options || {}
  );
}

async function planImport(parsed, repository, dryRun) {
  const { report, documents } = parsed;
  const plan = [];

  if (report.validationErrors.length) return finalizeReport(report, 'blocked');

  try {
    for (const entry of documents) {
      const existingById = await repository.findById(entry.collection, entry.mongoId);
      if (existingById) {
        if (sameDocument(existingById, entry.sourceDocument)) {
          collectionReport(report, entry.collection).skippedCount += 1;
        } else {
          addConflict(report, entry.collection, entry.index, 'EXISTING_ID_CONTENT_MISMATCH');
        }
        continue;
      }

      const existingByKey = await findExistingNaturalKey(repository, entry);
      if (existingByKey) {
        if (!entry.hasId && sameDocument(existingByKey, entry.sourceDocument)) {
          collectionReport(report, entry.collection).skippedCount += 1;
        } else {
          addConflict(report, entry.collection, entry.index, 'EXISTING_UNIQUE_KEY');
        }
        continue;
      }

      collectionReport(report, entry.collection).plannedImportCount += 1;
      plan.push(entry);
    }
  } catch (error) {
    addOperationError(report, null, null, safeOperationCode(error));
    return finalizeReport(report, 'blocked');
  }

  if (report.conflicts.length) return finalizeReport(report, 'blocked');
  if (dryRun) return finalizeReport(report, 'dry-run');

  for (const entry of plan) {
    try {
      await repository.insertOne(entry.collection, entry.mongoDocument);
      collectionReport(report, entry.collection).importedCount += 1;
    } catch (error) {
      if (error?.code === 11000) {
        try {
          const currentById = await repository.findById(entry.collection, entry.mongoId);
          const currentByKey = currentById ? null : await findExistingNaturalKey(repository, entry);
          const current = currentById || currentByKey;
          if (current && sameDocument(current, entry.sourceDocument)) {
            collectionReport(report, entry.collection).skippedCount += 1;
          } else {
            addConflict(report, entry.collection, entry.index, 'CONCURRENT_UNIQUE_KEY_CONFLICT');
          }
          continue;
        } catch (readError) {
          addOperationError(report, entry.collection, entry.index, safeOperationCode(readError));
          return finalizeReport(report, 'partial');
        }
      }

      addOperationError(report, entry.collection, entry.index, safeOperationCode(error));
      return finalizeReport(report, 'partial');
    }
  }

  return finalizeReport(report, report.conflicts.length ? 'completed_with_conflicts' : 'completed');
}

export async function migrateJsonData(sourceText, { repository, dryRun = true } = {}) {
  const parsed = parseSource(sourceText, dryRun);
  if (parsed.report.validationErrors.length) {
    return finalizeReport(parsed.report, 'blocked');
  }
  if (!repository) {
    addOperationError(parsed.report, null, null, 'MONGODB_REPOSITORY_REQUIRED');
    return finalizeReport(parsed.report, 'blocked');
  }
  return planImport(parsed, repository, dryRun);
}

export async function migrateJsonFile({
  sourcePath = DEFAULT_SOURCE_PATH,
  repository,
  repositoryFactory = options => MongoRepository.connect(options),
  dryRun = true
} = {}) {
  const report = createReport(dryRun);
  if (path.basename(sourcePath).toLowerCase() === 'db.json.bak') {
    addValidationError(report, null, null, 'BACKUP_SOURCE_NOT_ALLOWED');
    return finalizeReport(report, 'blocked');
  }

  let sourceText;
  try {
    sourceText = await readFile(sourcePath, 'utf8');
  } catch {
    addOperationError(report, null, null, 'SOURCE_FILE_UNAVAILABLE');
    return finalizeReport(report, 'blocked');
  }

  const parsed = parseSource(sourceText, dryRun);
  if (parsed.report.validationErrors.length) {
    return finalizeReport(parsed.report, 'blocked');
  }

  let activeRepository = repository;
  const ownsRepository = !activeRepository;
  try {
    if (!activeRepository) {
      activeRepository = await repositoryFactory({ ensureIndexes: !dryRun });
    }
    return await planImport(parsed, activeRepository, dryRun);
  } catch (error) {
    addOperationError(parsed.report, null, null, safeOperationCode(error));
    return finalizeReport(parsed.report, 'blocked');
  } finally {
    if (ownsRepository && activeRepository) {
      try {
        await activeRepository.close();
      } catch {
        addOperationError(parsed.report, null, null, 'MONGODB_CLOSE_FAILED');
        if (parsed.report.status === 'dry-run' || parsed.report.status === 'completed') {
          finalizeReport(parsed.report, 'partial');
        } else {
          finalizeReport(parsed.report, parsed.report.status);
        }
      }
    }
  }
}

function parseArguments(args) {
  const supported = new Set(['--dry-run', '--apply', '--help']);
  if (args.some(argument => !supported.has(argument))) return { error: 'INVALID_ARGUMENT' };
  if (args.includes('--help')) return { help: true };
  if (args.includes('--dry-run') && args.includes('--apply')) return { error: 'CONFLICTING_MODE' };
  return { dryRun: !args.includes('--apply') };
}

async function main(args = process.argv.slice(2)) {
  const parsedArgs = parseArguments(args);
  if (parsedArgs.error) {
    process.stderr.write('Usage: node scripts/migrateJsonToMongo.js [--dry-run|--apply]\n');
    process.exitCode = 2;
    return;
  }
  if (parsedArgs.help) {
    process.stdout.write('Usage: node scripts/migrateJsonToMongo.js [--dry-run|--apply]\n');
    process.stdout.write('Defaults to --dry-run. The only supported source is server/data/db.json.\n');
    return;
  }

  loadDotEnv({ path: path.join(serverDirectory, '.env') });
  const report = await migrateJsonFile({ dryRun: parsedArgs.dryRun });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!['dry-run', 'completed'].includes(report.status)) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    process.stderr.write('MongoDB migration failed. See sanitized report codes; no document values were logged.\n');
    process.exitCode = 1;
  });
}
