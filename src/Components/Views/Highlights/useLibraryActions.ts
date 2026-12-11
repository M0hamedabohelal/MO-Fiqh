import { useCallback, useState } from 'react';
import type { RefObject } from 'react';
import type { HighlightItem, Lesson } from '../../../types';
import type { StopMarkMap } from '../../../features/stopMarks';
import { buildBackup, downloadBackup, parseBackupFile, backupToText } from '../../../utils/libraryBackup';
import { triggerHaptic } from '../../../utils/haptics';

interface LibraryBackupInput {
  bookmarks: string[];
  highlights: HighlightItem[];
  notes: Record<string, string>;
  readLessons: string[];
  stopMarks: StopMarkMap;
}

interface UseLibraryActionsArgs extends LibraryBackupInput {
  lessons: Lesson[];
  restoreLibrary: (data: {
    bookmarks?: string[];
    notes?: Record<string, string>;
    readLessons?: string[];
    highlights?: HighlightItem[];
    stopMarks?: StopMarkMap;
  }) => void;
  /** مرجع حقل ملف الاستعادة — يُفرَّغ بعد كل محاولة كي يُقبل الملف نفسه مرتين */
  fileRef: RefObject<HTMLInputElement | null>;
}

interface UseLibraryActionsReturn {
  notice: string;
  copiedId: string | number | null;
  handleBackup: () => void;
  handleCopyAll: () => Promise<void>;
  handleCopySingle: (id: string | number, text: string) => Promise<void>;
  handleRestoreFile: (file: File | undefined) => Promise<void>;
}

/**
 * إجراءات مكتبة الفوائد (نسخ احتياطي، نسخ الكل، نسخ فردي، استعادة ملف).
 * سلوك الإشعارات والمهل مطابق حرفيًا للنسخة الأصلية داخل الشاشة.
 */
export function useLibraryActions({
  bookmarks,
  highlights,
  notes,
  readLessons,
  stopMarks,
  lessons,
  restoreLibrary,
  fileRef,
}: UseLibraryActionsArgs): UseLibraryActionsReturn {
  const [copiedId, setCopiedId] = useState<string | number | null>(null);
  const [notice, setNotice] = useState('');

  const titleOf = useCallback(
    (id: string): string => lessons.find((l) => String(l.id) === String(id))?.title || '',
    [lessons],
  );

  const handleBackup = (): void => {
    downloadBackup(buildBackup({ bookmarks, highlights, notes, readLessons, stopMarks }));
    setNotice('تم تنزيل نسخة احتياطية من مكتبتك.');
    setTimeout(() => setNotice(''), 3000);
  };

  const handleCopyAll = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(backupToText({ bookmarks, highlights, notes, readLessons, stopMarks }, titleOf));
      setNotice('تم نسخ كل الفوائد والملاحظات إلى الحافظة.');
    } catch {
      setNotice('تعذر النسخ إلى الحافظة.');
    }
    setTimeout(() => setNotice(''), 3000);
  };

  const handleCopySingle = async (id: string | number, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      triggerHaptic('success');
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setNotice('تعذر النسخ إلى الحافظة.');
      setTimeout(() => setNotice(''), 2500);
    }
  };

  const handleRestoreFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      const text = await file.text();
      const data = parseBackupFile(text);
      restoreLibrary(data);
      setNotice(`تمت الاستعادة ودمج ${data.bookmarks.length} مفضلة و${data.highlights.length} فائدة.`);
    } catch (err) {
      setNotice((err as Error).message);
    }
    setTimeout(() => setNotice(''), 4000);
    if (fileRef.current) fileRef.current.value = '';
  };

  return { notice, copiedId, handleBackup, handleCopyAll, handleCopySingle, handleRestoreFile };
}
