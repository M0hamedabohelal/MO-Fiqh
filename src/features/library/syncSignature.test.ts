import { describe, it, expect } from 'vitest';
import { toSyncable, computePushStamps, FAST_SYNC_DEBOUNCE_MS, NOTE_SYNC_DEBOUNCE_MS, APPLYING_WINDOW_MS } from './syncSignature';
import type { LibrarySyncInput } from './syncSignature';
import type { SyncableLibrary } from './index';
import { librarySignature, mergeLibraries } from '../../utils/librarySync';

const input = (over: Partial<LibrarySyncInput> = {}): LibrarySyncInput => ({
  bookmarks: [],
  highlights: [],
  notes: {},
  readLessons: [],
  stopMarks: {},
  theme: 'dark',
  ...over,
});

const lib = (over: Partial<SyncableLibrary> = {}): SyncableLibrary => ({
  bookmarks: [], highlights: [], notes: {}, readLessons: [], updatedAt: {}, ...over,
});

describe('ثوابت المزامنة', () => {
  it('تحافظ على قيم التأخير الأصلية', () => {
    expect(FAST_SYNC_DEBOUNCE_MS).toBe(300);
    expect(NOTE_SYNC_DEBOUNCE_MS).toBe(1000);
    expect(APPLYING_WINDOW_MS).toBe(250);
  });
});

describe('toSyncable', () => {
  it('يطبّع المفضلة والمقروءة إلى نصوص ويضع الثيم الافتراضي', () => {
    const out = toSyncable(
      input({ bookmarks: [1, 2] as unknown as string[], readLessons: [3] as unknown as string[], theme: undefined as unknown as string }),
      { k: 5 },
    );
    expect(out.bookmarks).toEqual(['1', '2']);
    expect(out.readLessons).toEqual(['3']);
    expect(out.theme).toBe('dark');
    expect(out.updatedAt).toEqual({ k: 5 });
  });

  it('يحافظ على الثيم المحدد', () => {
    expect(toSyncable(input({ theme: 'light' }), {}).theme).toBe('light');
  });
});

describe('computePushStamps', () => {
  const now = 1_000_000;

  it('تغيير اللون يغير التوقيع والختم ويصل لجهاز ثان في كلا اتجاهي الدمج', () => {
    const old = lib({ highlights: [{ id: 'h1', lessonId: 1, text: 'فائدة', color: 'yellow' }], updatedAt: { 'hl:h1': 100 } });
    const next = lib({ highlights: [{ ...old.highlights[0], color: 'green' }] });
    expect(librarySignature(next)).not.toBe(librarySignature(old));
    next.updatedAt = computePushStamps(next, old, old.updatedAt, now);
    expect(next.updatedAt['hl:h1']).toBe(now);
    expect(mergeLibraries(old, next).highlights[0].color).toBe('green');
    expect(mergeLibraries(next, old).highlights[0].color).toBe('green');
    expect(computePushStamps(next, next, next.updatedAt, now + 1)['hl:h1']).toBe(now);
  });

  it('التوقيع مستقل عن ترتيب الفوائد وترتيب خصائصها', () => {
    const a = { id: 'a', lessonId: 1, text: 'x', color: 'green' };
    const b = { id: 'b', lessonId: 2, text: 'y' };
    expect(librarySignature(lib({ highlights: [a, b] }))).toBe(librarySignature(lib({ highlights: [b, { color: 'green', text: 'x', lessonId: 1, id: 'a' }] })));
  });

  it('يختم المفضلة الجديدة بالآن', () => {
    const payload = lib({ bookmarks: ['1'] });
    const stamps = computePushStamps(payload, lib(), {}, now);
    expect(stamps['bm:1']).toBe(now);
  });

  it('لا يعيد ختم مفضلة موجودة بنفس القيمة', () => {
    const payload = lib({ bookmarks: ['1'] });
    const stamps = computePushStamps(payload, lib({ bookmarks: ['1'] }), { 'bm:1': 500 }, now);
    expect(stamps['bm:1']).toBe(500);
  });

  it('يختم العنصر المحذوف (كان في السابق وغاب عن الحمولة) كشاهد حذف', () => {
    const payload = lib({ bookmarks: [] });
    const stamps = computePushStamps(payload, lib({ bookmarks: ['1'] }), { 'bm:1': 500 }, now);
    expect(stamps['bm:1']).toBe(now);
  });

  it('يختم تغيّر نص الملاحظة', () => {
    const payload = lib({ notes: { '5': 'جديد' } });
    const stamps = computePushStamps(payload, lib({ notes: { '5': 'قديم' } }), { 'note:5': 10 }, now);
    expect(stamps['note:5']).toBe(now);
  });

  it('يختم الملاحظة المحذوفة', () => {
    const payload = lib({ notes: {} });
    const stamps = computePushStamps(payload, lib({ notes: { '5': 'قديم' } }), { 'note:5': 10 }, now);
    expect(stamps['note:5']).toBe(now);
  });

  it('يختم الفائدة الجديدة والمحذوفة', () => {
    const added = computePushStamps(
      lib({ highlights: [{ id: 'h1', lessonId: 1, text: 'x' }] }),
      lib(),
      {},
      now,
    );
    expect(added['hl:h1']).toBe(now);

    const removed = computePushStamps(
      lib({ highlights: [] }),
      lib({ highlights: [{ id: 'h1', lessonId: 1, text: 'x' }] }),
      { 'hl:h1': 10 },
      now,
    );
    expect(removed['hl:h1']).toBe(now);
  });

  it('يختم تغيّر الثيم والمسائل المقروءة الجديدة', () => {
    const changed = computePushStamps(
      lib({ theme: 'light', readLessons: ['9'] }),
      lib({ theme: 'dark' }),
      {},
      now,
    );
    expect(changed['theme']).toBe(now);
    expect(changed['read:9']).toBe(now);
  });

  it('لا يعدّل أختامًا لا علاقة لها بالتغيّر', () => {
    const stamps = computePushStamps(lib({ bookmarks: ['1'] }), lib({ bookmarks: ['1'] }), { unrelated: 42 }, now);
    expect(stamps.unrelated).toBe(42);
  });

  it('يرفع التعديل بلحظة وقوعه لا بلحظة الرفع، ولا يتبنى ختمًا لعنصر لم يتغير في الحمولة', () => {
    const prev = lib({ notes: { '5': 'قديم', '6': 'ثابت' }, bookmarks: ['1'], updatedAt: { 'note:5': 10, 'note:6': 10, 'bm:1': 10 } });
    const stamps = computePushStamps(
      lib({ notes: { '5': 'جديد', '6': 'ثابت' } }), prev, prev.updatedAt, now, { 'note:5': 700, 'bm:1': 800, 'note:6': 900 },
    );
    expect(stamps['note:5']).toBe(700);
    expect(stamps['bm:1']).toBe(800);
    expect(stamps['note:6']).toBe(10);
  });
});
