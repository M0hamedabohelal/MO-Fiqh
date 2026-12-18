import { getFirestore, isFirebaseConfigured } from '../../firebase/config';
import type { Firestore } from 'firebase/firestore';
import type * as FsMod from 'firebase/firestore';
import { logError } from '../../utils/logError';
import { cloudEnabled, getSyncEpoch } from '../../utils/librarySync';
import type { NoteSaveResult } from './saveResult';

const pendingWrites = new Map<string, Set<Promise<NoteSaveResult>>>();

export interface NoteDoc {
  lessonId: number | string;
  text: string;
  updatedAt: number;
}

async function getDb(): Promise<{ db: Firestore; fs: typeof FsMod }> {
  if (!isFirebaseConfigured) throw new Error('Firebase غير مهيأ');
  const { db, fsMod } = await getFirestore();
  return { db, fs: fsMod };
}

export function noteDocPath(uid: string, lessonId: number | string): string {
  return `users/${uid}/notes/${lessonId}`;
}

/**
 * حفظ ملاحظة لمسألة معينة في المجموعة الفرعية (Subcollection)
 * لتفادي الوصول إلى سقف 1MB المخصص لمستند واحد في Firestore عند تدوين ملاحظات مطوّلة.
 */
export function saveNoteToSubcollection(
  uid: string,
  lessonId: number | string,
  text: string,
): Promise<NoteSaveResult> {
  if (!cloudEnabled(uid)) return Promise.resolve('local');
  const write = writeNote(uid, lessonId, text, getSyncEpoch(uid));
  const pending = pendingWrites.get(uid) ?? new Set<Promise<NoteSaveResult>>();
  pendingWrites.set(uid, pending);
  pending.add(write);
  const cleanup = () => {
    pending.delete(write);
    if (!pending.size) pendingWrites.delete(uid);
  };
  void write.then(cleanup, cleanup);
  return write;
}

async function writeNote(uid: string, lessonId: number | string, text: string, epoch: number): Promise<NoteSaveResult> {
  const trimmed = text.trim();
  const { db, fs } = await getDb();
  const allowed = () => cloudEnabled(uid) && getSyncEpoch(uid) === epoch;
  if (!allowed()) return 'local';
  const ref = fs.doc(db, noteDocPath(uid, lessonId));

  if (!trimmed) {
    // نص فارغ يطابق رغبة الحذف
    await fs.deleteDoc(ref);
    return allowed() ? 'cloud' : 'local';
  }

  const payload: NoteDoc = {
    lessonId,
    text: trimmed.slice(0, 3000),
    updatedAt: Date.now(),
  };

  await fs.setDoc(ref, payload);
  if (!allowed()) {
    await fs.deleteDoc(ref);
    return 'local';
  }
  return 'cloud';
}

/**
 * حذف ملاحظة مسألة من المجموعة الفرعية
 */
export async function deleteNoteFromSubcollection(
  uid: string,
  lessonId: number | string,
): Promise<void> {
  if (!uid) return;
  const { db, fs } = await getDb();
  const ref = fs.doc(db, noteDocPath(uid, lessonId));
  await fs.deleteDoc(ref);
}

/** Delete every note document owned by this account, in Firestore-sized batches. */
export async function deleteAllNotesFromSubcollection(uid: string): Promise<void> {
  if (!uid) return;
  // Drain pre-pause writes and their compensating deletions before scanning.
  await Promise.allSettled([...(pendingWrites.get(uid) ?? [])]);
  const { db, fs } = await getDb();
  const notes = await fs.getDocs(fs.collection(db, `users/${uid}/notes`));

  for (let start = 0; start < notes.docs.length; start += 450) {
    const batch = fs.writeBatch(db);
    notes.docs.slice(start, start + 450).forEach((note) => batch.delete(note.ref));
    await batch.commit();
  }
}

/**
 * جلب جميع الملاحظات للمستخدم من المجموعة الفرعية
 */
export async function fetchNotesFromSubcollection(
  uid: string,
): Promise<Record<string, string>> {
  if (!uid) return {};
  try {
    const { db, fs } = await getDb();
    const notesCol = fs.collection(db, `users/${uid}/notes`);
    const snapshot = await fs.getDocs(notesCol);
    const notesMap: Record<string, string> = {};

    snapshot.docs.forEach((docSnap) => {
      const data = docSnap.data() as Partial<NoteDoc>;
      if (data && typeof data.text === 'string' && data.lessonId !== undefined) {
        notesMap[String(data.lessonId)] = data.text;
      }
    });

    return notesMap;
  } catch (error) {
    logError('notes.subcollection.fetch', error);
    return {};
  }
}

/**
 * ترحيل الملاحظات المخزنة في الكائن الموحد إلى المجموعة الفرعية
 */
export async function migrateLegacyNotesToSubcollection(
  uid: string,
  legacyNotes: Record<string, string>,
): Promise<{ migratedCount: number; errors: number }> {
  if (!uid || !legacyNotes) return { migratedCount: 0, errors: 0 };
  const entries = Object.entries(legacyNotes).filter(([, text]) => typeof text === 'string' && text.trim().length > 0);
  if (entries.length === 0) return { migratedCount: 0, errors: 0 };

  let migratedCount = 0;
  let errors = 0;

  for (const [lessonId, text] of entries) {
    try {
      if (await saveNoteToSubcollection(uid, lessonId, text) === 'cloud') migratedCount++;
    } catch (err) {
      errors++;
      logError('notes.subcollection.migrate', err);
    }
  }

  return { migratedCount, errors };
}
