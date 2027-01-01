import { createHash } from 'node:crypto';

export const BACKUP_FORMAT = 'fqh-firestore-backup';
// الإصدار 2: بيان بعدد وبصمة لكل مجموعة + نتيجة العد المستقل. لم تُنتَج أي نسخة بالإصدار 1 فعليًا.
export const BACKUP_SCHEMA_VERSION = 2;
// الحصة المجانية 50,000 قراءة يوميًا يشاركنا فيها المستخدمون؛ نتوقف قبلها بكثير.
export const MAX_BACKUP_READS = 20_000;
export const MAX_BACKUP_ATTEMPTS = 3;

/** خطأ رسالته مكتوبة هنا يدويًا، فلا تحمل معرّفات مستخدمين أو محتوى ويجوز طباعتها في السجلات. */
export class BackupError extends Error {
  constructor(message, { retryable = false } = {}) {
    super(message);
    this.name = 'BackupError';
    this.retryable = retryable;
  }
}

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
  'accountDeletions',
  'stats',
  'stats/views/counters',
]);
// بيانات قديمة لا يقرؤها الكود الحالي لكنها ما زالت في القاعدة (راجع تعليق firestore.rules).
const LEGACY_COLLECTION_IDS = Object.freeze(['stopMarksV2']);

const collectionIdOf = (path) => path.split('/').at(-1);
const KNOWN_COLLECTION_IDS = Object.freeze([...new Set([
  ...REQUIRED_COLLECTION_PATTERNS.map(collectionIdOf),
  ...LEGACY_COLLECTION_IDS,
])]);

/** يستبدل معرّفات المستندات بـ {id}: المسار الحقيقي يحوي uid ولا يجوز ظهوره في السجلات. */
export function redactPath(path) {
  return String(path).split('/').map((part, index) => (index % 2 === 1 ? '{id}' : part)).join('/');
}

export function encodeFirestoreValue(value) {
  if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) {
    return { __firestoreType: 'number', value: Object.is(value, -0) ? '-0' : String(value) };
  }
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

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new BackupError(`Unsupported Firestore value type: ${type || 'unknown'}.`);
  }
  const encoded = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, encodeFirestoreValue(entry)]));
  // مستخدم يستطيع حفظ خريطة فيها هذا المفتاح؛ بلا تغليف كانت ستُقرأ كنوع خاص وتُفشل كل نسخة.
  return Object.hasOwn(value, '__firestoreType') ? { __firestoreType: 'map', value: encoded } : encoded;
}

export function decodeFirestoreValue(value, db, { Timestamp, GeoPoint } = {}) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((entry) => decodeFirestoreValue(entry, db, { Timestamp, GeoPoint }));

  switch (value.__firestoreType) {
    case 'date': return new Date(value.value);
    case 'bytes': return Buffer.from(value.value, 'base64');
    case 'timestamp':
      if (!Timestamp) throw new BackupError('Restore requires the Firebase Admin Timestamp type for timestamp values.');
      return new Timestamp(value.seconds, value.nanoseconds);
    case 'geoPoint':
      if (!GeoPoint) throw new BackupError('Restore requires the Firebase Admin GeoPoint type for geographic values.');
      return new GeoPoint(value.latitude, value.longitude);
    case 'documentReference': return db.doc(value.path);
    case 'number': return Number(value.value);
    case 'map': return decodeEntries(value.value, db, { Timestamp, GeoPoint });
    default: return decodeEntries(value, db, { Timestamp, GeoPoint });
  }
}

function decodeEntries(value, db, types) {
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, decodeFirestoreValue(entry, db, types)]));
}

const VALUE_TAGS = Object.freeze({
  date: ['__firestoreType', 'value'],
  bytes: ['__firestoreType', 'value'],
  timestamp: ['__firestoreType', 'seconds', 'nanoseconds'],
  geoPoint: ['__firestoreType', 'latitude', 'longitude'],
  documentReference: ['__firestoreType', 'path'],
  number: ['__firestoreType', 'value'],
  map: ['__firestoreType', 'value'],
});
const SPECIAL_NUMBERS = Object.freeze(['NaN', 'Infinity', '-Infinity', '-0']);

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
  if (depth > 100) throw new BackupError(`Backup value at ${location} is nested too deeply.`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new BackupError(`Backup value at ${location} must be a finite number.`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry) => validateEncodedFirestoreValue(entry, location, depth + 1));
    return;
  }
  if (typeof value !== 'object') throw new BackupError(`Backup value at ${location} has an unsupported JSON type.`);

  if (Object.hasOwn(value, '__firestoreType')) {
    const type = value.__firestoreType;
    if (typeof type !== 'string' || !Object.hasOwn(VALUE_TAGS, type)) {
      throw new BackupError(`Backup value at ${location} has an unsupported Firestore type tag.`);
    }
    if (!hasOnlyKeys(value, VALUE_TAGS[type])) {
      throw new BackupError(`Backup value at ${location} has malformed ${type} fields.`);
    }
    if (type === 'date' && (typeof value.value !== 'string' || !Number.isFinite(Date.parse(value.value)))) {
      throw new BackupError(`Backup value at ${location} has an invalid date.`);
    }
    if (type === 'bytes' && !isBase64(value.value)) {
      throw new BackupError(`Backup value at ${location} has invalid base64 bytes.`);
    }
    if (type === 'timestamp' && (!Number.isSafeInteger(value.seconds)
      || !Number.isInteger(value.nanoseconds) || value.nanoseconds < 0 || value.nanoseconds > 999_999_999)) {
      throw new BackupError(`Backup value at ${location} has an invalid timestamp.`);
    }
    if (type === 'geoPoint' && (!Number.isFinite(value.latitude) || value.latitude < -90 || value.latitude > 90
      || !Number.isFinite(value.longitude) || value.longitude < -180 || value.longitude > 180)) {
      throw new BackupError(`Backup value at ${location} has an invalid GeoPoint.`);
    }
    if (type === 'documentReference' && !isDocumentPath(value.path)) {
      throw new BackupError(`Backup value at ${location} has an invalid document reference path.`);
    }
    if (type === 'number' && !SPECIAL_NUMBERS.includes(value.value)) {
      throw new BackupError(`Backup value at ${location} has an invalid special number.`);
    }
    if (type === 'map') {
      if (!value.value || typeof value.value !== 'object' || Array.isArray(value.value)) {
        throw new BackupError(`Backup value at ${location} has an invalid escaped map.`);
      }
      validateEntries(value.value, location, depth);
    }
    return;
  }

  validateEntries(value, location, depth);
}

// الموقع في رسالة الخطأ هو نمط المجموعة فقط: أسماء الحقول قد تكون من إدخال المستخدم.
function validateEntries(value, location, depth) {
  Object.values(value).forEach((entry) => validateEncodedFirestoreValue(entry, location, depth + 1));
}

// ─── البصمات ───
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const byText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

function hashCollection(documents) {
  return sha256(canonicalJson([...documents].sort((left, right) => byText(left.id, right.id))));
}

/** عدد وبصمة لكل مجموعة، ثم بصمة واحدة للمحتوى كله لا تتأثر بترتيب القراءة. */
export function buildContentManifest(collections) {
  const entries = Object.keys(collections).sort(byText)
    .map((path) => [path, { documents: collections[path].length, sha256: hashCollection(collections[path]) }]);
  return {
    collections: Object.fromEntries(entries),
    contentSha256: sha256(entries.map(([path, entry]) => `${path}\n${entry.documents}\n${entry.sha256}\n`).join('')),
  };
}

// ─── القراءة ───
/** يعدّ القراءات كما تحاسب عليها Firestore (الحد الأدنى قراءة واحدة لكل طلب) ويوقف النسخ عند السقف. */
function createReadBudget(maxReads) {
  let used = 0;
  return {
    get used() { return used; },
    /** يُستدعى قبل الطلب عندما نعرف تكلفته مسبقًا، فلا نتجاوز السقف أصلًا. */
    require(reads) {
      if (used + Math.max(1, reads) > maxReads) {
        throw new BackupError(`Read safety cap reached: ${used} used, ${Math.max(1, reads)} more needed, cap ${maxReads}.`);
      }
    },
    charge(reads) {
      used += Math.max(1, reads);
      if (used > maxReads) throw new BackupError(`Read safety cap exceeded: ${used} reads used, cap ${maxReads}.`);
    },
  };
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index]);
    }
  }));
  return results;
}

/**
 * يقرأ المجموعة وكل ما تحتها مرة واحدة فقط.
 * listDocuments() تُرجع أيضًا المستندات «الشبحية» (غير موجودة لكن تحتها مجموعات، مثل users/{uid})،
 * فلا نحتاج قائمة يدوية بأسماء المجموعات الفرعية حتى نصل إلى بياناتها.
 */
async function readCollectionTree(db, collectionPath, collections, budget) {
  if (Object.hasOwn(collections, collectionPath)) return;
  collections[collectionPath] = [];
  const collectionRef = db.collection(collectionPath);

  budget.require(1);
  const references = await collectionRef.listDocuments();
  budget.charge(references.length);

  budget.require(references.length);
  const snapshot = await collectionRef.get();
  budget.charge(snapshot.docs.length);
  collections[collectionPath] = snapshot.docs.map((document) => ({
    id: document.id,
    data: encodeFirestoreValue(document.data()),
  }));

  const byPath = new Map([...references, ...snapshot.docs.map((document) => document.ref)].map((ref) => [ref.path, ref]));
  budget.require(byPath.size);
  const nested = await mapWithConcurrency([...byPath.values()], 20, async (ref) => {
    budget.charge(1);
    return ref.listCollections();
  });
  await mapWithConcurrency(nested.flat(), 5, (subcollection) => readCollectionTree(db, subcollection.path, collections, budget));
}

/** عدّ مستقل عن التصدير: استعلام count() على مستوى اسم المجموعة أينما كانت في القاعدة. */
async function countDocuments(db, collectionIds, budget) {
  const counts = {};
  for (const id of [...collectionIds].sort(byText)) {
    budget.require(1);
    const snapshot = await db.collectionGroup(id).count().get();
    counts[id] = snapshot.data().count;
    budget.charge(Math.ceil(counts[id] / 1000));
  }
  return counts;
}

function countExportedByCollectionId(collections) {
  const counts = {};
  for (const [path, documents] of Object.entries(collections)) {
    const id = collectionIdOf(path);
    counts[id] = (counts[id] ?? 0) + documents.length;
  }
  return counts;
}

const sum = (values) => values.reduce((total, value) => total + value, 0);

async function attemptExport(db, knownIds, budget) {
  const roots = await db.listCollections();
  budget.charge(1);
  const rootNames = new Set([
    ...roots.map((collection) => collection.id),
    ...REQUIRED_COLLECTION_PATTERNS.filter((path) => !path.includes('/')),
  ]);
  rootNames.forEach((id) => knownIds.add(id));

  const before = await countDocuments(db, knownIds, budget);
  // كل مستند يكلّف ثلاث قراءات: إدراج المعرّف، والبيانات، وسرد مجموعاته الفرعية.
  budget.require(3 * sum(Object.values(before)));

  const collections = {};
  for (const name of [...rootNames].sort(byText)) await readCollectionTree(db, name, collections, budget);

  const exported = countExportedByCollectionId(collections);
  const unexpectedIds = Object.keys(exported).filter((id) => !knownIds.has(id));
  const after = await countDocuments(db, [...knownIds, ...unexpectedIds], budget);
  unexpectedIds.forEach((id) => knownIds.add(id));

  const counts = {};
  const mismatched = [];
  for (const id of [...knownIds].sort(byText)) {
    // مجموعة لم نكن نعرف اسمها قبل القراءة: ليس لها عدّ سابق، ويكفي تطابق التصدير مع العد اللاحق.
    counts[id] = { before: before[id] ?? null, exported: exported[id] ?? 0, after: after[id] };
    const expected = counts[id].before ?? counts[id].after;
    if (counts[id].exported !== expected || counts[id].after !== expected) mismatched.push(id);
  }
  if (mismatched.length) {
    throw new BackupError(
      `Independent count() does not match the export for: ${mismatched.map((id) => `${id} (${counts[id].before}/${counts[id].exported}/${counts[id].after})`).join(', ')}.`,
      { retryable: true },
    );
  }
  return { collections, counts, unexpectedIds };
}

export async function exportFirestoreBackup(db, {
  projectId,
  sourceCommit = null,
  maxReads = MAX_BACKUP_READS,
  maxAttempts = MAX_BACKUP_ATTEMPTS,
  retryDelayMs = 5_000,
  onRetry = () => {},
} = {}) {
  if (!projectId) throw new BackupError('A Firebase project ID is required for a full backup.');
  // السقف يشمل كل المحاولات معًا، حتى لا تضاعف الإعادة استهلاك الحصة.
  const budget = createReadBudget(maxReads);
  const knownIds = new Set(KNOWN_COLLECTION_IDS);

  for (let attempt = 1; ; attempt += 1) {
    const startedAt = new Date().toISOString();
    try {
      const { collections, counts, unexpectedIds } = await attemptExport(db, knownIds, budget);
      const backup = {
        format: BACKUP_FORMAT,
        schemaVersion: BACKUP_SCHEMA_VERSION,
        exportedAt: startedAt,
        finishedAt: new Date().toISOString(),
        projectId,
        sourceCommit,
        mode: 'admin_full',
        coverage: {
          complete: true,
          requiredPatterns: [...REQUIRED_COLLECTION_PATTERNS],
          collectionPaths: Object.keys(collections).sort(byText),
        },
        manifest: {
          ...buildContentManifest(collections),
          verification: { attempts: attempt, reads: budget.used, counts, unexpectedIds },
        },
        collections,
        documentCount: sum(Object.values(collections).map((documents) => documents.length)),
      };
      validateFirestoreBackup(backup);
      return backup;
    } catch (error) {
      if (!(error instanceof BackupError) || !error.retryable || attempt >= maxAttempts) throw error;
      onRetry({ attempt, maxAttempts, reason: error.message });
      await new Promise((resolve) => { setTimeout(resolve, retryDelayMs); });
    }
  }
}

function validateCollectionPath(path) {
  if (typeof path !== 'string' || !path || path.startsWith('/') || path.endsWith('/')) return false;
  const parts = path.split('/');
  return parts.length % 2 === 1 && parts.every((part) => part && part !== '.' && part !== '..');
}

export function validateFirestoreBackup(backup) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) throw new BackupError('Backup root must be a JSON object.');
  if (backup.format !== BACKUP_FORMAT) throw new BackupError(`Unsupported backup format: ${String(backup.format)}.`);
  if (backup.schemaVersion !== BACKUP_SCHEMA_VERSION) throw new BackupError(`Unsupported backup schema version: ${String(backup.schemaVersion)}.`);
  if (backup.mode !== 'admin_full') throw new BackupError('Only complete admin_full backups can be restored.');
  if (!backup.projectId || !Number.isFinite(Date.parse(backup.exportedAt))) throw new BackupError('Backup projectId and exportedAt are required.');
  if (!backup.coverage?.complete || !Array.isArray(backup.coverage.requiredPatterns) || !Array.isArray(backup.coverage.collectionPaths)) {
    throw new BackupError('Backup is missing complete collection coverage metadata.');
  }
  if (JSON.stringify([...backup.coverage.requiredPatterns].sort()) !== JSON.stringify([...REQUIRED_COLLECTION_PATTERNS].sort())) {
    throw new BackupError('Backup required collection coverage does not match this application schema.');
  }
  if (!backup.collections || typeof backup.collections !== 'object' || Array.isArray(backup.collections)) {
    throw new BackupError('Backup collections must be an object keyed by Firestore collection path.');
  }

  const paths = Object.keys(backup.collections).sort();
  if (JSON.stringify([...backup.coverage.collectionPaths].sort()) !== JSON.stringify(paths)) {
    throw new BackupError('Backup collection path manifest does not match its exported collections.');
  }
  for (const root of REQUIRED_COLLECTION_PATTERNS.filter((path) => !path.includes('/'))) {
    if (!paths.includes(root)) throw new BackupError(`Backup does not cover required collection ${root}.`);
  }
  // إثبات المجموعات الفرعية: كل اسم مطلوب يجب أن يكون له عدّ مستقل مطابق لما صُدِّر فعلًا.
  const counts = backup.manifest?.verification?.counts;
  if (!counts || typeof counts !== 'object') throw new BackupError('Backup is missing its independent count verification.');
  const exportedCounts = countExportedByCollectionId(
    Object.fromEntries(Object.entries(backup.collections).filter(([, documents]) => Array.isArray(documents))),
  );
  for (const id of new Set([...REQUIRED_COLLECTION_PATTERNS.map(collectionIdOf), ...Object.keys(exportedCounts)])) {
    const entry = counts[id];
    const expected = exportedCounts[id] ?? 0;
    if (!entry || entry.exported !== expected || entry.after !== expected || (entry.before !== null && entry.before !== expected)) {
      throw new BackupError(`Backup count verification does not match its content for collection ID ${id}.`);
    }
  }

  let documentCount = 0;
  for (const path of paths) {
    if (!validateCollectionPath(path)) throw new BackupError(`Unsupported or malformed Firestore collection path: ${redactPath(path)}.`);
    const documents = backup.collections[path];
    if (!Array.isArray(documents)) throw new BackupError(`Collection ${redactPath(path)} must contain a document array.`);
    const seen = new Set();
    for (const document of documents) {
      if (!document || typeof document.id !== 'string' || !document.id || document.id.includes('/') || !document.data || typeof document.data !== 'object' || Array.isArray(document.data)) {
        throw new BackupError(`Collection ${redactPath(path)} contains a malformed document record.`);
      }
      if (seen.has(document.id)) throw new BackupError(`Collection ${redactPath(path)} contains a duplicate document ID.`);
      validateEncodedFirestoreValue(document.data, `${redactPath(path)}/{id}`);
      seen.add(document.id);
    }
    documentCount += documents.length;
  }
  if (backup.documentCount !== documentCount) throw new BackupError(`Manifest document count ${backup.documentCount} does not match exported count ${documentCount}.`);
  const manifest = buildContentManifest(backup.collections);
  for (const path of paths) {
    const recorded = backup.manifest.collections?.[path];
    if (recorded?.documents !== manifest.collections[path].documents || recorded?.sha256 !== manifest.collections[path].sha256) {
      throw new BackupError(`Checksum or count mismatch for collection ${redactPath(path)}.`);
    }
  }
  if (Object.keys(backup.manifest.collections).length !== paths.length || backup.manifest.contentSha256 !== manifest.contentSha256) {
    throw new BackupError('Backup content checksum does not match its manifest.');
  }
  if (backup.collections.lessons.length === 0) throw new BackupError('Backup contains no lesson documents; refusing an empty or partial export.');

  return { collectionCount: paths.length, documentCount, lessonCount: backup.collections.lessons.length, collectionPaths: paths, contentSha256: manifest.contentSha256 };
}

// حد طلب الكتابة في Firestore هو 10 MiB، ومستند المكتبة قد يقترب من 1 MiB: العدد وحده لا يكفي.
const MAX_BATCH_BYTES = 4 * 1024 * 1024;

function splitIntoBatches(records, batchSize) {
  const batches = [];
  let bytes = 0;
  for (const record of records) {
    const size = Buffer.byteLength(JSON.stringify(record.data));
    if (!batches.length || batches.at(-1).length >= batchSize || bytes + size > MAX_BATCH_BYTES) {
      batches.push([]);
      bytes = 0;
    }
    batches.at(-1).push(record);
    bytes += size;
  }
  return batches;
}

/**
 * سلوكان مقصودان وموثّقان: يكتب مستندات النسخة ولا يحذف الزائد الموجود في القاعدة،
 * وقد يعيد بيانات حذفها أصحابها بعد تاريخ النسخة.
 */
export async function restoreFirestoreBackup(db, backup, { dryRun = false, batchSize = 450, Timestamp, GeoPoint } = {}) {
  const validation = validateFirestoreBackup(backup);
  if (dryRun) return { ...validation, writes: 0 };
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) throw new BackupError('Firestore restore batchSize must be between 1 and 500.');

  const records = Object.entries(backup.collections)
    .flatMap(([collectionPath, documents]) => documents.map((document) => ({ collectionPath, ...document })))
    .sort((left, right) => left.collectionPath.split('/').length - right.collectionPath.split('/').length);
  // فك كل القيم قبل أول كتابة: قيمة تالفة توقف الاسترجاع كله لا نصفه.
  const batches = splitIntoBatches(records, batchSize).map((batch) => batch.map((record) => ({
    path: `${record.collectionPath}/${record.id}`,
    data: decodeFirestoreValue(record.data, db, { Timestamp, GeoPoint }),
  })));
  let writes = 0;
  for (const entries of batches) {
    const batch = db.batch();
    for (const entry of entries) batch.set(db.doc(entry.path), entry.data);
    await batch.commit();
    writes += entries.length;
  }
  return { ...validation, writes };
}
