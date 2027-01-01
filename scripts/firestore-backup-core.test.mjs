import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BACKUP_SCHEMA_VERSION,
  MAX_BACKUP_READS,
  REQUIRED_COLLECTION_PATTERNS,
  buildContentManifest,
  decodeFirestoreValue,
  encodeFirestoreValue,
  exportFirestoreBackup,
  redactPath,
  restoreFirestoreBackup,
  validateFirestoreBackup,
} from './firestore-backup-core.mjs';

const PROJECT = { projectId: 'test-project', retryDelayMs: 0 };

// بيانات وهمية بالكامل. users/user-1 غير موجود كمستند، كما في القاعدة الحقيقية.
const SAMPLE = {
  'lessons/lesson-1': { id: 1, title: 'Lesson one' },
  'announcements/notice-1': { title: 'Notice' },
  'counters/lessons': { nextId: 2 },
  'admins/admin-1': { active: true },
  'client_errors/error-1': { message: 'sample' },
  'lessonRevisions/lesson-1': { isDeleted: true, deletedLesson: { id: 1 }, deletedAt: 123 },
  'lessonRevisions/lesson-1/versions/revision-1': { lesson: { id: 1, title: 'Earlier' }, savedAt: 100 },
  'users/user-1/data/library': { bookmarks: ['1'] },
  'users/user-1/data/announcementReads': { items: ['notice-1'] },
  'users/user-1/notes/1': { lessonId: 1, text: 'Private note' },
  'stats/views': { lesson_1: 4 },
  'stats/views/counters/lesson_2': { count: 7 },
};

/** Firestore في الذاكرة يحاكي ما يهمنا: المستندات الشبحية، وcount()، وعدد مرات القراءة. */
function createFakeFirestore(initial = SAMPLE, { onCount = () => {} } = {}) {
  const documents = new Map(Object.entries(structuredClone(initial)));
  const writes = [];
  const commits = [];
  const dataReads = new Map();
  const visits = new Map();
  let billedReads = 0;
  const bill = (reads) => { billedReads += Math.max(1, reads); };
  const parentOf = (path) => path.split('/').slice(0, -1).join('/');

  const childCollections = (documentPath) => {
    const prefix = documentPath ? `${documentPath}/` : '';
    return [...new Set([...documents.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length).split('/')[0]))]
      .filter((id) => id && [...documents.keys()].some((path) => path.startsWith(`${prefix}${id}/`)))
      .map((id) => collection(`${prefix}${id}`));
  };
  const documentRef = (path) => ({
    path,
    id: path.split('/').at(-1),
    async listCollections() { bill(1); return childCollections(path); },
  });
  const collection = (path) => ({
    id: path.split('/').at(-1),
    path,
    async listDocuments() {
      const ids = new Set([...documents.keys()].filter((key) => key.startsWith(`${path}/`)).map((key) => key.slice(path.length + 1).split('/')[0]));
      bill(ids.size);
      return [...ids].map((id) => documentRef(`${path}/${id}`));
    },
    async get() {
      visits.set(path, (visits.get(path) ?? 0) + 1);
      const found = [...documents].filter(([key]) => parentOf(key) === path);
      bill(found.length);
      return { docs: found.map(([key, data]) => {
        dataReads.set(key, (dataReads.get(key) ?? 0) + 1);
        return { id: key.split('/').at(-1), data: () => data, ref: documentRef(key) };
      }) };
    },
  });

  return {
    documents, writes, commits, dataReads, visits,
    get billedReads() { return billedReads; },
    db: {
      async listCollections() { bill(1); return childCollections(''); },
      collection,
      collectionGroup: (id) => ({ count: () => ({ async get() {
        onCount(id, documents);
        const count = [...documents.keys()].filter((path) => path.split('/').at(-2) === id).length;
        bill(Math.ceil(count / 1000));
        return { data: () => ({ count }) };
      } }) }),
      doc: (path) => ({ path }),
      batch() {
        const pending = [];
        return {
          set: (ref, data) => pending.push({ path: ref.path, data }),
          async commit() {
            commits.push(pending.length);
            writes.push(...pending);
            pending.forEach(({ path, data }) => documents.set(path, data));
          },
        };
      },
    },
  };
}

describe('backup completeness', () => {
  it('exports every required collection with counts and checksums', async () => {
    const source = createFakeFirestore();
    const backup = await exportFirestoreBackup(source.db, { ...PROJECT, sourceCommit: 'abc' });
    const result = validateFirestoreBackup(backup);

    expect(backup).toMatchObject({ schemaVersion: BACKUP_SCHEMA_VERSION, sourceCommit: 'abc', documentCount: 12 });
    expect(backup.coverage.requiredPatterns).toEqual(REQUIRED_COLLECTION_PATTERNS);
    expect(backup.collections.users).toEqual([]);
    expect(backup.collections.glossary).toEqual([]);
    expect(backup.manifest.collections['users/user-1/data']).toEqual({ documents: 2, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(backup.manifest.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(backup.manifest.verification.counts.notes).toEqual({ before: 1, exported: 1, after: 1 });
    expect(result.documentCount).toBe(12);
  });

  it('finds subcollections under missing parents even when their name is unknown', async () => {
    const source = createFakeFirestore({
      ...SAMPLE,
      'users/ghost/stopMarksV2/a': { old: true },
      'users/ghost/futureFeature/b': { x: 1 },
      'users/ghost/futureFeature/missing/deeper/c': { y: 2 },
      'newRoot/r': { z: 3 },
    });
    const backup = await exportFirestoreBackup(source.db, PROJECT);

    expect(backup.documentCount).toBe(16);
    expect(backup.coverage.collectionPaths).toEqual(expect.arrayContaining([
      'users/ghost/stopMarksV2', 'users/ghost/futureFeature', 'users/ghost/futureFeature/missing/deeper', 'newRoot',
    ]));
    expect(backup.manifest.verification.unexpectedIds.sort()).toEqual(['deeper', 'futureFeature']);
    expect(backup.manifest.verification.counts.futureFeature).toEqual({ before: null, exported: 1, after: 1 });
  });

  it('accepts a database whose optional subcollections are all empty', async () => {
    const source = createFakeFirestore({ 'lessons/1': { id: 1 }, 'lessonRevisions/1': { isDeleted: false }, 'stats/views': {} });
    const backup = await exportFirestoreBackup(source.db, PROJECT);
    expect(() => validateFirestoreBackup(backup)).not.toThrow();
  });

  it('refuses a database without lessons', async () => {
    const source = createFakeFirestore({ 'announcements/1': { title: 'x' } });
    await expect(exportFirestoreBackup(source.db, PROJECT)).rejects.toThrow(/no lesson documents/);
  });
});

/** مسارات المجموعات المذكورة في firestore.rules، بأي أسماء متغيرات. */
function collectionPatternsFromRules(rules) {
  const source = rules.replace(/^\s*\/\/.*$/gm, '');
  const tokens = source.matchAll(/match\s+(\/\S+)\s*\{|[{}]/g);
  const stack = [];
  const patterns = new Set();
  for (const [token, path] of tokens) {
    if (path) {
      stack.push(path);
      const full = stack.filter(Boolean).join('').replace('/databases/{database}/documents', '');
      if (full && !full.includes('=**')) patterns.add(full.slice(1).split('/').slice(0, -1).join('/'));
    } else if (token === '{') stack.push('');
    else stack.pop();
  }
  return patterns;
}
const normalize = (pattern) => pattern.replace(/\{[^}]+\}/g, '{}');

describe('firestore.rules versus backup coverage', () => {
  const fromRules = [...collectionPatternsFromRules(readFileSync('firestore.rules', 'utf8'))].map(normalize).sort();

  it('reads the real rule paths, including nested ones', () => {
    expect(fromRules).toHaveLength(13);
    expect(fromRules).toEqual(expect.arrayContaining(['lessons', 'accountDeletions', 'users/{}/data', 'users/{}/notes', 'lessonRevisions/{}/versions', 'stats/views/counters']));
  });

  it('covers every collection that the rules open to clients', () => {
    const covered = new Set(REQUIRED_COLLECTION_PATTERNS.map(normalize));
    expect(fromRules.filter((pattern) => !covered.has(pattern))).toEqual([]);
  });

  it('notices a rule for a collection that the backup does not list', () => {
    const patterns = collectionPatternsFromRules('match /databases/{database}/documents { match /users/{uid}/bookmarksV3/{id} { allow read: if true; } }');
    expect([...patterns]).toEqual(['users/{uid}/bookmarksV3']);
  });

  it('actually exports a document placed in each rule path', async () => {
    const documents = Object.fromEntries(fromRules.map((pattern, index) => [`${pattern.replaceAll('{}', 'some-id')}/doc-${index}`, { index }]));
    const backup = await exportFirestoreBackup(createFakeFirestore(documents).db, PROJECT);
    expect(backup.documentCount).toBe(fromRules.length);
  });
});

describe('read budget', () => {
  it('reads each document and each collection exactly once', async () => {
    const source = createFakeFirestore();
    await exportFirestoreBackup(source.db, PROJECT);
    expect([...source.dataReads.values()]).toEqual(Array(12).fill(1));
    expect([...source.visits.values()].every((visits) => visits === 1)).toBe(true);
  });

  it('reports the same number of reads that Firestore would bill', async () => {
    const source = createFakeFirestore();
    const backup = await exportFirestoreBackup(source.db, PROJECT);
    expect(backup.manifest.verification.reads).toBe(source.billedReads);
  });

  it('defaults to 20,000 reads and stops before reading any content that would exceed the cap', async () => {
    expect(MAX_BACKUP_READS).toBe(20_000);
    const many = Object.fromEntries(Array.from({ length: 7_000 }, (_, index) => [`lessons/${index}`, { index }]));
    const source = createFakeFirestore(many);
    await expect(exportFirestoreBackup(source.db, PROJECT)).rejects.toThrow(/Read safety cap reached/);
    expect(source.dataReads.size).toBe(0);
    expect(source.billedReads).toBeLessThan(100);
  });

  it('never exceeds the cap even when documents appear after the first count', async () => {
    let added = false;
    const source = createFakeFirestore(SAMPLE, { onCount: (id, documents) => {
      if (id !== 'versions' || added) return;
      added = true;
      for (let index = 0; index < 500; index += 1) documents.set(`lessons/late-${index}`, { index });
    } });
    await expect(exportFirestoreBackup(source.db, { ...PROJECT, maxReads: 200 })).rejects.toThrow(/Read safety cap/);
    expect(source.dataReads.size).toBeLessThan(200);
  });
});

describe('independent count() verification', () => {
  /** يضيف مستندًا بين عد «قبل» وعد «بعد» في أول عدة محاولات. */
  const withConcurrentWrites = (times) => {
    let counted = 0;
    return createFakeFirestore(SAMPLE, { onCount: (id, documents) => {
      if (id !== 'notes') return;
      counted += 1;
      if (counted % 2 === 0 && counted / 2 <= times) documents.set(`users/user-1/notes/new-${counted}`, { text: 'late' });
    } });
  };

  it('retries when a user writes during the export, then succeeds', async () => {
    const retries = [];
    const backup = await exportFirestoreBackup(withConcurrentWrites(2).db, { ...PROJECT, onRetry: (info) => retries.push(info) });
    expect(backup.manifest.verification.attempts).toBe(3);
    expect(backup.documentCount).toBe(14);
    expect(retries).toHaveLength(2);
    expect(retries[0].reason).toContain('notes (1/1/2)');
  });

  it('fails clearly after three attempts', async () => {
    await expect(exportFirestoreBackup(withConcurrentWrites(99).db, PROJECT)).rejects.toThrow(/count\(\) does not match the export for: notes/);
  });

  it('catches documents that the traversal missed', async () => {
    const source = createFakeFirestore();
    const original = source.db.collection;
    source.db.collection = (path) => {
      const reference = original(path);
      return path === 'users' ? { ...reference, listDocuments: async () => [] } : reference;
    };
    await expect(exportFirestoreBackup(source.db, PROJECT)).rejects.toThrow(/data \(2\/0\/2\), notes \(1\/0\/1\)/);
  });

  it('does not retry a permission error', async () => {
    const source = createFakeFirestore();
    let calls = 0;
    source.db.listCollections = async () => { calls += 1; throw Object.assign(new Error('denied'), { code: 7 }); };
    await expect(exportFirestoreBackup(source.db, PROJECT)).rejects.toMatchObject({ code: 7 });
    expect(calls).toBe(1);
  });
});

describe('manifest validation', () => {
  const broken = async (change) => {
    const backup = await exportFirestoreBackup(createFakeFirestore().db, PROJECT);
    change(backup);
    return () => validateFirestoreBackup(backup);
  };

  it.each([
    ['missing required pattern', (backup) => backup.coverage.requiredPatterns.pop(), /coverage/],
    ['wrong total', (backup) => { backup.documentCount -= 1; }, /document count/],
    ['missing root', (backup) => {
      delete backup.collections.glossary;
      backup.coverage.collectionPaths = backup.coverage.collectionPaths.filter((path) => path !== 'glossary');
    }, /required collection glossary/],
    ['malformed path', (backup) => {
      backup.collections['users/user-1/notes/too-deep'] = [];
      backup.coverage.collectionPaths.push('users/user-1/notes/too-deep');
      backup.manifest.verification.counts['too-deep'] = { before: 0, exported: 0, after: 0 };
    }, /malformed Firestore collection path/],
    ['one changed character', (backup) => { backup.collections.lessons[0].data.title = 'Lesson onE'; }, /Checksum or count mismatch for collection lessons/],
    ['changed global checksum', (backup) => { backup.manifest.contentSha256 = '0'.repeat(64); }, /content checksum/],
    ['missing manifest', (backup) => { delete backup.manifest; }, /independent count verification/],
    ['edited count evidence', (backup) => { backup.manifest.verification.counts.notes.after = 2; }, /count verification does not match/],
    ['older schema', (backup) => { backup.schemaVersion = 1; }, /schema version/],
  ])('rejects %s', async (_name, change, message) => {
    expect(await broken(change)).toThrow(message);
  });

  it('gives the same checksum for any document or key order', () => {
    const first = buildContentManifest({ b: [{ id: '1', data: { x: 1, y: 2 } }, { id: '2', data: {} }], a: [] });
    const second = buildContentManifest({ a: [], b: [{ id: '2', data: {} }, { data: { y: 2, x: 1 }, id: '1' }] });
    expect(second.contentSha256).toBe(first.contentSha256);
  });

  it('never puts user ids, document ids or field names in an error message', async () => {
    const backup = await exportFirestoreBackup(createFakeFirestore().db, PROJECT);
    backup.collections['users/user-1/notes'][0].data.secretField = { __firestoreType: 'timestamp', seconds: 'x', nanoseconds: 0 };
    expect(() => validateFirestoreBackup(backup)).toThrow('Backup value at users/{id}/notes/{id} has an invalid timestamp.');
    expect(redactPath('users/user-1/notes/7')).toBe('users/{id}/notes/{id}');
  });
});

describe('value encoding', () => {
  const roundTrip = (value) => decodeFirestoreValue(JSON.parse(JSON.stringify(encodeFirestoreValue(value))), {}, {});

  it('keeps numbers that JSON cannot represent', () => {
    expect(roundTrip({ a: NaN, b: Infinity, c: -Infinity, d: -0, e: 1.5 })).toEqual({ a: NaN, b: Infinity, c: -Infinity, d: -0, e: 1.5 });
  });

  it('a user map that imitates an internal type tag cannot break or alter the backup', async () => {
    const hostile = { library: { __firestoreType: 'timestamp', seconds: 'x', nested: { __firestoreType: 'unknown' } } };
    const source = createFakeFirestore({ ...SAMPLE, 'users/user-2/data/library': hostile });
    const backup = await exportFirestoreBackup(source.db, PROJECT);
    const target = createFakeFirestore({});
    await restoreFirestoreBackup(target.db, JSON.parse(JSON.stringify(backup)));
    expect(target.documents.get('users/user-2/data/library')).toEqual(hostile);
  });

  it('refuses an unknown Firestore type instead of saving it wrongly', () => {
    class VectorValue { constructor() { this.values = [1]; } }
    expect(() => encodeFirestoreValue({ embedding: new VectorValue() })).toThrow(/Unsupported Firestore value type: VectorValue/);
  });
});

describe('restore', () => {
  it('dry run writes nothing; a real restore writes every exported document', async () => {
    const backup = await exportFirestoreBackup(createFakeFirestore().db, PROJECT);
    const target = createFakeFirestore({});

    expect(await restoreFirestoreBackup(target.db, backup, { dryRun: true })).toMatchObject({ documentCount: 12, writes: 0 });
    expect(target.writes).toHaveLength(0);

    expect((await restoreFirestoreBackup(target.db, backup, { batchSize: 5 })).writes).toBe(12);
    expect(target.commits).toEqual([5, 5, 2]);
    expect(Object.fromEntries(target.documents)).toEqual(SAMPLE);
  });

  it('documented behavior: keeps extra documents and brings back data deleted after the backup', async () => {
    const source = createFakeFirestore();
    const backup = await exportFirestoreBackup(source.db, PROJECT);
    source.documents.delete('users/user-1/notes/1');
    source.documents.set('lessons/added-later', { id: 99 });

    await restoreFirestoreBackup(source.db, backup);
    expect(source.documents.get('users/user-1/notes/1')).toEqual(SAMPLE['users/user-1/notes/1']);
    expect(source.documents.get('lessons/added-later')).toEqual({ id: 99 });
  });

  it('splits batches by size as well as by count', async () => {
    const large = 'x'.repeat(900_000);
    const source = createFakeFirestore(Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`lessons/${index}`, { large }])));
    const backup = await exportFirestoreBackup(source.db, PROJECT);
    const target = createFakeFirestore({});
    await restoreFirestoreBackup(target.db, backup);
    expect(target.commits).toEqual([4, 4, 2]);
  });

  it('rejects a corrupt deep timestamp before any batch is written', async () => {
    const backup = await exportFirestoreBackup(createFakeFirestore().db, PROJECT);
    backup.collections.lessons[0].data.metadata = { nested: { __firestoreType: 'timestamp', seconds: 'invalid', nanoseconds: -1 } };
    const target = createFakeFirestore({});
    await expect(restoreFirestoreBackup(target.db, backup)).rejects.toThrow(/invalid timestamp/);
    expect(target.writes).toHaveLength(0);
  });
});
