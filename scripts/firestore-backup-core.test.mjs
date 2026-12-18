import { describe, expect, it } from 'vitest';
import {
  BACKUP_SCHEMA_VERSION,
  REQUIRED_COLLECTION_PATTERNS,
  exportFirestoreBackup,
  restoreFirestoreBackup,
  validateFirestoreBackup,
} from './firestore-backup-core.mjs';

function createFirestoreFixture({ emptySubcollections = false } = {}) {
  const collections = new Map([
    ['lessons', [{ id: 'lesson-1', data: { id: 1, title: 'Lesson one' } }]],
    ['glossary', []],
    ['announcements', [{ id: 'notice-1', data: { title: 'Notice' } }]],
    ['counters', [{ id: 'lessons', data: { nextId: 2 } }]],
    ['admins', [{ id: 'admin-1', data: { active: true } }]],
    ['client_errors', [{ id: 'error-1', data: { message: 'sample' } }]],
    ['lessonRevisions', [{ id: 'lesson-1', data: { isDeleted: true, deletedLesson: { id: 1 }, deletedAt: 123 } }]],
    ['lessonRevisions/lesson-1/versions', [{ id: 'revision-1', data: { lesson: { id: 1, title: 'Earlier' }, savedAt: 100 } }]],
    ['users', []],
    ['users/user-1/data', [
      { id: 'library', data: { bookmarks: ['1'] } },
      { id: 'announcementReads', data: { items: ['notice-1'] } },
    ]],
    ['users/user-1/notes', [{ id: '1', data: { lessonId: 1, text: 'Private note' } }]],
    ['stats', [{ id: 'views', data: { lesson_1: 4 } }]],
    ['stats/views/counters', [{ id: 'lesson_2', data: { count: 7 } }]],
  ]);
  const writes = [];

  if (emptySubcollections) {
    collections.set('lessonRevisions', []);
    collections.delete('lessonRevisions/lesson-1/versions');
    collections.set('users', []);
    collections.delete('users/user-1/data');
    collections.delete('users/user-1/notes');
    collections.set('stats', []);
    collections.delete('stats/views/counters');
  }

  const collectionRef = (path) => ({
    id: path.split('/').at(-1),
    path,
    async get() {
      const docs = collections.get(path) ?? [];
      return { docs: docs.map((record) => ({
        id: record.id,
        data: () => record.data,
        ref: {
          path: `${path}/${record.id}`,
          parent: { path },
          async listCollections() {
            const prefix = `${path}/${record.id}/`;
            return [...collections.keys()]
              .filter((candidate) => candidate.startsWith(prefix) && candidate.slice(prefix.length).split('/').length === 1)
              .map(collectionRef);
          },
        },
      })) };
    },
  });

  const db = {
    async listCollections() { return [...collections.keys()].filter((path) => !path.includes('/')).map(collectionRef); },
    collection: collectionRef,
    collectionGroup(id) {
      return { async get() {
        const docs = [];
        for (const [path, records] of collections) {
          if (path.split('/').at(-1) !== id) continue;
          for (const record of records) docs.push({ id: record.id, data: () => record.data, ref: { path: `${path}/${record.id}`, parent: { path } } });
        }
        return { docs };
      } };
    },
    doc(path) { return { path }; },
    batch() {
      const pending = [];
      return {
        set: (ref, data) => pending.push({ path: ref.path, data }),
        async commit() { writes.push(...pending); },
      };
    },
  };
  return { db, writes };
}

describe('versioned Firestore backup manifest', () => {
  it('accepts a complete database with no concrete documents in optional subcollections', async () => {
    const { db } = createFirestoreFixture({ emptySubcollections: true });
    const backup = await exportFirestoreBackup(db, { projectId: 'test-project' });

    expect(backup.collections.lessons).toHaveLength(1);
    expect(backup.collections.users).toEqual([]);
    expect(() => validateFirestoreBackup(backup)).not.toThrow();
  });

  it('declares every active root collection and required nested data path', async () => {
    const { db } = createFirestoreFixture();
    const backup = await exportFirestoreBackup(db, { projectId: 'test-project', exportedAt: '2026-01-01T00:00:00.000Z' });
    const result = validateFirestoreBackup(backup);

    expect(backup.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(backup.coverage.complete).toBe(true);
    expect(backup.coverage.requiredPatterns).toEqual(REQUIRED_COLLECTION_PATTERNS);
    expect(backup.coverage.collectionPaths).toContain('users/user-1/notes');
    expect(backup.coverage.collectionPaths).toContain('lessonRevisions/lesson-1/versions');
    expect(backup.coverage.collectionPaths).toContain('stats/views/counters');
    expect(backup.collections.lessonRevisions[0].data).toMatchObject({ isDeleted: true, deletedLesson: { id: 1 }, deletedAt: 123 });
    expect(result.documentCount).toBe(12);
  });

  it('rejects missing required coverage and manifest/document count mismatches', async () => {
    const { db } = createFirestoreFixture();
    const backup = await exportFirestoreBackup(db, { projectId: 'test-project' });
    const missingCoverage = structuredClone(backup);
    missingCoverage.coverage.requiredPatterns.pop();
    expect(() => validateFirestoreBackup(missingCoverage)).toThrow(/coverage/);

    const wrongCount = structuredClone(backup);
    wrongCount.documentCount -= 1;
    expect(() => validateFirestoreBackup(wrongCount)).toThrow(/document count/);

    const missingRoot = structuredClone(backup);
    delete missingRoot.collections.glossary;
    missingRoot.coverage.collectionPaths = missingRoot.coverage.collectionPaths.filter((path) => path !== 'glossary');
    expect(() => validateFirestoreBackup(missingRoot)).toThrow(/required collection glossary/);

    const malformedCollection = structuredClone(backup);
    malformedCollection.collections['users/user-1/notes/too-deep'] = [];
    malformedCollection.coverage.collectionPaths.push('users/user-1/notes/too-deep');
    expect(() => validateFirestoreBackup(malformedCollection)).toThrow(/malformed Firestore collection path/);
  });

  it('dry-run validates complete coverage without writes; confirmed restore writes every exported document', async () => {
    const { db } = createFirestoreFixture();
    const backup = await exportFirestoreBackup(db, { projectId: 'test-project' });
    const target = createFirestoreFixture();

    const dryRun = await restoreFirestoreBackup(target.db, backup, { dryRun: true });
    expect(dryRun.documentCount).toBe(12);
    expect(dryRun.writes).toBe(0);
    expect(target.writes).toHaveLength(0);

    const restored = await restoreFirestoreBackup(target.db, backup, { batchSize: 3 });
    expect(restored.writes).toBe(12);
    expect(target.writes).toHaveLength(12);
    expect(target.writes).toContainEqual({ path: 'users/user-1/notes/1', data: { lessonId: 1, text: 'Private note' } });
    expect(target.writes).toContainEqual({ path: 'lessonRevisions/lesson-1', data: { isDeleted: true, deletedLesson: { id: 1 }, deletedAt: 123 } });
    expect(target.writes).toContainEqual({ path: 'lessonRevisions/lesson-1/versions/revision-1', data: { lesson: { id: 1, title: 'Earlier' }, savedAt: 100 } });
  });

  it('rejects a corrupt deep timestamp before any restore batch is written', async () => {
    const { db } = createFirestoreFixture();
    const backup = await exportFirestoreBackup(db, { projectId: 'test-project' });
    backup.collections.lessons[0].data.metadata = {
      nested: { __firestoreType: 'timestamp', seconds: 'invalid', nanoseconds: -1 },
    };
    const target = createFirestoreFixture();

    expect(() => validateFirestoreBackup(backup)).toThrow(/invalid timestamp/);
    await expect(restoreFirestoreBackup(target.db, backup, { dryRun: true })).rejects.toThrow(/invalid timestamp/);
    expect(target.writes).toHaveLength(0);
    await expect(restoreFirestoreBackup(target.db, backup)).rejects.toThrow(/invalid timestamp/);
    expect(target.writes).toHaveLength(0);
  });
});
