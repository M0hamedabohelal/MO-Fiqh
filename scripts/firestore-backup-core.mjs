export const BACKUP_FORMAT = 'fqh-firestore-backup';
export const BACKUP_SCHEMA_VERSION = 1;

export const REQUIRED_COLLECTION_PATTERNS = Object.freeze([
  'lessons',
  'glossary',
  'announcements',
  'counters',
  'admins',
  'client_errors',
  'lessonRevisions',
  'lessonRevisions/{lessonDocId}/versions',
  'users',
  'users/{uid}/data',
  'users/{uid}/notes',
  'stats',
  'stats/views/counters',
]);
const ACTIVE_SUBCOLLECTION_IDS = Object.freeze(['versions', 'data', 'notes', 'counters']);

export function encodeFirestoreValue(value) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return { __firestoreType: 'date', value: value.toISOString() };
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { __firestoreType: 'bytes', value: Buffer.from(value).toString('base64') };
  }

  const type = value.constructor?.name;
  if (type === 'Timestamp' && Number.isInteger(value.seconds) && Number.isInteger(value.nanoseconds)) {
    return { __firestoreType: 'timestamp', seconds: value.seconds, nanoseconds: value.nanoseconds };
  }
  if (type === 'GeoPoint' && Number.isFinite(value.latitude) && Number.isFinite(value.longitude)) {
    return { __firestoreType: 'geoPoint', latitude: value.latitude, longitude: value.longitude };
  }
  if (type === 'DocumentReference' && typeof value.path === 'string') {
    return { __firestoreType: 'documentReference', path: value.path };
  }
  if (Array.isArray(value)) return value.map(encodeFirestoreValue);

  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, encodeFirestoreValue(entry)]));
}

export function decodeFirestoreValue(value, db, { Timestamp, GeoPoint } = {}) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((entry) => decodeFirestoreValue(entry, db, { Timestamp, GeoPoint }));

  switch (value.__firestoreType) {
    case 'date': return new Date(value.value);
    case 'bytes': return Buffer.from(value.value, 'base64');
    case 'timestamp':
      if (!Timestamp) throw new Error('Restore requires the Firebase Admin Timestamp type for timestamp values.');
      return new Timestamp(value.seconds, value.nanoseconds);
    case 'geoPoint':
      if (!GeoPoint) throw new Error('Restore requires the Firebase Admin GeoPoint type for geographic values.');
      return new GeoPoint(value.latitude, value.longitude);
    case 'documentReference': return db.doc(value.path);
    default:
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, decodeFirestoreValue(entry, db, { Timestamp, GeoPoint })]));
  }
}

const VALUE_TAGS = Object.freeze({
  date: ['__firestoreType', 'value'],
  bytes: ['__firestoreType', 'value'],
  timestamp: ['__firestoreType', 'seconds', 'nanoseconds'],
  geoPoint: ['__firestoreType', 'latitude', 'longitude'],
  documentReference: ['__firestoreType', 'path'],
});

function hasOnlyKeys(value, keys) {
  const actual = Object.keys(value).sort();
  return JSON.stringify(actual) === JSON.stringify([...keys].sort());
}

function isBase64(value) {
  return typeof value === 'string'
    && value.length % 4 === 0
    && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value);
}

function isDocumentPath(value) {
  return typeof value === 'string'
    && value.length > 0
    && !value.startsWith('/')
    && !value.endsWith('/')
    && value.split('/').length % 2 === 0
    && value.split('/').every((part) => part && part !== '.' && part !== '..');
}

function validateEncodedFirestoreValue(value, location, depth = 0) {
  if (depth > 100) throw new Error(`Backup value at ${location} is nested too deeply.`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Backup value at ${location} must be a finite number.`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => validateEncodedFirestoreValue(entry, `${location}[${index}]`, depth + 1));
    return;
  }
  if (typeof value !== 'object') throw new Error(`Backup value at ${location} has an unsupported JSON type.`);

  if (Object.hasOwn(value, '__firestoreType')) {
    const type = value.__firestoreType;
    if (typeof type !== 'string' || !Object.hasOwn(VALUE_TAGS, type)) {
      throw new Error(`Backup value at ${location} has an unsupported Firestore type tag.`);
    }
    if (!hasOnlyKeys(value, VALUE_TAGS[type])) {
      throw new Error(`Backup value at ${location} has malformed ${type} fields.`);
    }
    if (type === 'date' && (typeof value.value !== 'string' || !Number.isFinite(Date.parse(value.value)))) {
      throw new Error(`Backup value at ${location} has an invalid date.`);
    }
    if (type === 'bytes' && !isBase64(value.value)) {
      throw new Error(`Backup value at ${location} has invalid base64 bytes.`);
    }
    if (type === 'timestamp' && (!Number.isSafeInteger(value.seconds)
      || !Number.isInteger(value.nanoseconds) || value.nanoseconds < 0 || value.nanoseconds > 999_999_999)) {
      throw new Error(`Backup value at ${location} has an invalid timestamp.`);
    }
    if (type === 'geoPoint' && (!Number.isFinite(value.latitude) || value.latitude < -90 || value.latitude > 90
      || !Number.isFinite(value.longitude) || value.longitude < -180 || value.longitude > 180)) {
      throw new Error(`Backup value at ${location} has an invalid GeoPoint.`);
    }
    if (type === 'documentReference' && !isDocumentPath(value.path)) {
      throw new Error(`Backup value at ${location} has an invalid document reference path.`);
    }
    return;
  }

  Object.entries(value).forEach(([key, entry]) => {
    validateEncodedFirestoreValue(entry, `${location}.${key}`, depth + 1);
  });
}

async function readCollectionRecursively(db, collectionPath, collections) {
  const collectionRef = db.collection(collectionPath);
  const snapshot = await collectionRef.get();
  const documents = [];
  collections[collectionPath] = documents;

  for (const document of snapshot.docs) {
    documents.push({ id: document.id, data: encodeFirestoreValue(document.data()) });
    const subcollections = await document.ref.listCollections();
    for (const subcollection of subcollections) {
      await readCollectionRecursively(db, subcollection.path, collections);
    }
  }
}

export async function exportFirestoreBackup(db, { projectId, exportedAt = new Date().toISOString() }) {
  if (!projectId) throw new Error('A Firebase project ID is required for a full backup.');
  const existingRoots = await db.listCollections();
  const rootNames = new Set([...existingRoots.map((collection) => collection.id), ...REQUIRED_COLLECTION_PATTERNS.filter((path) => !path.includes('/'))]);
  const collections = {};
  for (const name of [...rootNames].sort()) await readCollectionRecursively(db, name, collections);

  // Subcollections can outlive a deleted parent document. Collection-group sweeps
  // ensure those orphaned but active records are still included in the export.
  for (const collectionId of ACTIVE_SUBCOLLECTION_IDS) {
    const snapshot = await db.collectionGroup(collectionId).get();
    for (const document of snapshot.docs) {
      await readCollectionRecursively(db, document.ref.parent.path, collections);
    }
  }

  const backup = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    projectId,
    mode: 'admin_full',
    coverage: {
      complete: true,
      requiredPatterns: [...REQUIRED_COLLECTION_PATTERNS],
      collectionPaths: Object.keys(collections).sort(),
    },
    collections,
    documentCount: Object.values(collections).reduce((total, documents) => total + documents.length, 0),
  };
  validateFirestoreBackup(backup);
  return backup;
}

function validateCollectionPath(path) {
  if (typeof path !== 'string' || !path || path.startsWith('/') || path.endsWith('/')) return false;
  const parts = path.split('/');
  return parts.length % 2 === 1 && parts.every((part) => part && part !== '.' && part !== '..');
}

export function validateFirestoreBackup(backup) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) throw new Error('Backup root must be a JSON object.');
  if (backup.format !== BACKUP_FORMAT) throw new Error(`Unsupported backup format: ${String(backup.format)}.`);
  if (backup.schemaVersion !== BACKUP_SCHEMA_VERSION) throw new Error(`Unsupported backup schema version: ${String(backup.schemaVersion)}.`);
  if (backup.mode !== 'admin_full') throw new Error('Only complete admin_full backups can be restored.');
  if (!backup.projectId || !Number.isFinite(Date.parse(backup.exportedAt))) throw new Error('Backup projectId and exportedAt are required.');
  if (!backup.coverage?.complete || !Array.isArray(backup.coverage.requiredPatterns) || !Array.isArray(backup.coverage.collectionPaths)) {
    throw new Error('Backup is missing complete collection coverage metadata.');
  }
  if (JSON.stringify([...backup.coverage.requiredPatterns].sort()) !== JSON.stringify([...REQUIRED_COLLECTION_PATTERNS].sort())) {
    throw new Error('Backup required collection coverage does not match this application schema.');
  }
  if (!backup.collections || typeof backup.collections !== 'object' || Array.isArray(backup.collections)) {
    throw new Error('Backup collections must be an object keyed by Firestore collection path.');
  }

  const paths = Object.keys(backup.collections).sort();
  if (JSON.stringify([...backup.coverage.collectionPaths].sort()) !== JSON.stringify(paths)) {
    throw new Error('Backup collection path manifest does not match its exported collections.');
  }
  for (const root of REQUIRED_COLLECTION_PATTERNS.filter((path) => !path.includes('/'))) {
    if (!paths.includes(root)) throw new Error(`Backup does not cover required collection ${root}.`);
  }
  const covered = (pattern) => {
    const expectedParts = pattern.split('/');
    return paths.some((path) => {
      const actualParts = path.split('/');
      return expectedParts.length === actualParts.length && expectedParts.every((part, index) =>
        (part.startsWith('{') && part.endsWith('}')) || part === actualParts[index],
      );
    });
  };
  const hasConcreteParent = (pattern) => {
    const parts = pattern.split('/');
    const parentCollectionPath = parts.slice(0, -2).join('/');
    const parentId = parts.at(-2);
    const parentDocuments = backup.collections[parentCollectionPath];
    if (!Array.isArray(parentDocuments)) return false;
    return parentDocuments.some((document) => parentId.startsWith('{') || document.id === parentId);
  };
  for (const pattern of REQUIRED_COLLECTION_PATTERNS.filter((path) => path.includes('/'))) {
    if (!covered(pattern) && hasConcreteParent(pattern)) {
      throw new Error(`Backup does not cover required subcollection pattern ${pattern}.`);
    }
  }

  let documentCount = 0;
  for (const path of paths) {
    if (!validateCollectionPath(path)) throw new Error(`Unsupported or malformed Firestore collection path: ${path}.`);
    const documents = backup.collections[path];
    if (!Array.isArray(documents)) throw new Error(`Collection ${path} must contain a document array.`);
    const seen = new Set();
    for (const document of documents) {
      if (!document || typeof document.id !== 'string' || !document.id || document.id.includes('/') || !document.data || typeof document.data !== 'object' || Array.isArray(document.data)) {
        throw new Error(`Collection ${path} contains a malformed document record.`);
      }
      if (seen.has(document.id)) throw new Error(`Collection ${path} contains duplicate document ID ${document.id}.`);
      validateEncodedFirestoreValue(document.data, `${path}/${document.id}`);
      seen.add(document.id);
    }
    documentCount += documents.length;
  }
  if (backup.documentCount !== documentCount) throw new Error(`Manifest document count ${backup.documentCount} does not match exported count ${documentCount}.`);
  if (backup.collections.lessons.length === 0) throw new Error('Backup contains no lesson documents; refusing an empty or partial export.');

  return { collectionCount: paths.length, documentCount, lessonCount: backup.collections.lessons.length, collectionPaths: paths };
}

export async function restoreFirestoreBackup(db, backup, { dryRun = false, batchSize = 450, Timestamp, GeoPoint } = {}) {
  const validation = validateFirestoreBackup(backup);
  if (dryRun) return { ...validation, writes: 0 };
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) throw new Error('Firestore restore batchSize must be between 1 and 500.');

  const records = Object.entries(backup.collections)
    .flatMap(([collectionPath, documents]) => documents.map((document) => ({ collectionPath, ...document })))
    .sort((left, right) => left.collectionPath.split('/').length - right.collectionPath.split('/').length);
  const decodedRecords = records.map((record) => ({
    ...record,
    data: decodeFirestoreValue(record.data, db, { Timestamp, GeoPoint }),
  }));
  let writes = 0;
  for (let offset = 0; offset < decodedRecords.length; offset += batchSize) {
    const batch = db.batch();
    for (const record of decodedRecords.slice(offset, offset + batchSize)) {
      const ref = db.doc(`${record.collectionPath}/${record.id}`);
      batch.set(ref, record.data);
    }
    await batch.commit();
    writes += Math.min(batchSize, decodedRecords.length - offset);
  }
  return { ...validation, writes };
}
