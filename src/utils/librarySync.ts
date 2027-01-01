import type { HighlightItem } from '../types';
import { mergeStopMarkMaps } from '../features/stopMarks/model';
import type { StopMarkMap } from '../features/stopMarks/model';
import { safeGet, safeSet, safeRemove, safeParse } from './safeStorage';

// ─── مزامنة مكتبة المستخدم بين الأجهزة ───
//
// البيانات المتزامنة: المفضلة · الفوائد (highlights) · الملاحظات · الثيم · علامات الوقف.
// (المسائل المقروءة تُزامَن كذلك لأنها لا تكلّف شيئًا وتفيد شريط التقدم بين الأجهزة.)
//
// مبادئ التصميم — كل واحدة منها عالجت عطلًا فعليًا أو خطرًا حقيقيًا:
//
// 1) الدمج لا الاستبدال: جهاز بلا تعديلات يجب ألا يمحو عمل جهاز آخر. الاتحاد هو
//    السلوك الافتراضي للمجموعات (مفضلة/فوائد/مقروءة).
// 2) آخر تعديل يفوز للقيم القابلة للاستبدال (نص الملاحظة، الثيم): كل مفتاح يحمل
//    طابعه الزمني في `updatedAt`، فيُحسم التعارض بالمقارنة لا بالوصول المتأخر.
// 3) حذف قابل للنشر: حذف عنصر يترك طابعه الزمني في `updatedAt`، فلو أعاد جهاز قديم
//    إرسال العنصر «يُعاد» حيًا. الطابع هو الذي يحمي الحذف، لا غياب العنصر.
// 4) التوقيع يمنع حلقة الكتابة: المستمع يشتعل بعد كل كتابة، فالمقارنة بالتوقيع ضرورية
//    حتى لا ندخل دورة كتابة/لقطة لا نهائية (وهو عطل وقع فعلًا في مزامنة الإشعارات).

export interface SyncableLibrary {
  bookmarks: string[];
  highlights: HighlightItem[];
  notes: Record<string, string>;
  readLessons: string[];
  /** علامات الوقف — خريطة كتاب → سجل (شكل StopMarkMap) */
  stopMarks?: StopMarkMap;
  /** الثيم المختار — قيمة واحدة يفوز فيها الأحدث */
  theme?: string;
  /** خريطة «مفتاح العنصر → طابعه الزمني» — أساس حلّ التعارض */
  updatedAt: Record<string, number>;
}

export const emptyLibrary = (): SyncableLibrary => ({
  bookmarks: [],
  highlights: [],
  notes: {},
  readLessons: [],
  stopMarks: {},
  updatedAt: {},
});

/** مسار مستند المكتبة — محصور بالمستخدم صاحبه */
export const libraryDocPath = (uid: string): string => `users/${uid}/data/library`;

export const syncDisabledKey = (uid: string): string => 'library_sync_disabled_' + uid;

const syncEpochs = new Map<string, number>();
const failedPauseWrites = new Set<string>();
export const getSyncEpoch = (uid: string): number => syncEpochs.get(uid) ?? 0;

/** هل المزامنة معطلة لهذا المستخدم؟ (مثلاً بعد مسح البيانات السحابية لحق النسيان) */
export const isSyncDisabled = (uid: string | null | undefined): boolean => {
  if (!uid) return false;
  return failedPauseWrites.has(uid) || safeGet(syncDisabledKey(uid)) === 'true';
};

/** تفعيل أو تعطيل المزامنة السحابية للمستخدم مع إشعار الأحداث للتبويبات الحالية */
export const setSyncDisabled = (uid: string, disabled: boolean): void => {
  if (!uid) return;
  if (disabled) {
    syncEpochs.set(uid, getSyncEpoch(uid) + 1);
    if (!safeSet(syncDisabledKey(uid), 'true')) failedPauseWrites.add(uid);
  } else {
    failedPauseWrites.delete(uid);
    safeRemove(syncDisabledKey(uid));
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('library_sync_disabled_change', { detail: { uid, disabled } }));
    } catch {
      // بيئات لا تدعم CustomEvent
    }
  }
};

export const resyncRequestedKey = (uid: string): string => 'library_resync_requested_' + uid;

/**
 * طلب صريح من المستخدم بإعادة إنشاء المستند السحابي بعد حذفه (زر «استئناف المزامنة»).
 * لا تُستهلك العلامة إلا عند رؤية مستند غائب، وتُمسح عند رؤية مستند موجود
 * حتى لا يتحول طلب قديم إلى تجاوز لحذف لاحق من جهاز آخر.
 */
export const requestLibraryResync = (uid: string): void => {
  if (!uid) return;
  safeSet(resyncRequestedKey(uid), String(Date.now()));
};

/** استهلاك طلب إعادة الإنشاء مرة واحدة فقط، وصلاحية الطلب 10 دقائق */
export const consumeLibraryResync = (uid: string | null | undefined): boolean => {
  if (!uid) return false;
  const raw = safeGet(resyncRequestedKey(uid));
  if (!raw) return false;
  safeRemove(resyncRequestedKey(uid));
  const at = Number(raw);
  return Number.isFinite(at) && Date.now() - at < 10 * 60 * 1000;
};

/** اشتراك في تغييرات حالة تعطيل المزامنة (للاستخدام مع useSyncExternalStore) */
export const subscribeSyncDisabled = (callback: () => void): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('library_sync_disabled_change', callback);
  const onStorage = (event: StorageEvent): void => {
    if (event.key?.startsWith('library_sync_disabled_')) {
      const uid = event.key.slice('library_sync_disabled_'.length);
      if (event.newValue === 'true') {
        syncEpochs.set(uid, getSyncEpoch(uid) + 1);
      }
      callback();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('library_sync_disabled_change', callback);
    window.removeEventListener('storage', onStorage);
  };
};

/** هل المزامنة ممكنة؟ بلا معرف مستخدم أو إن كانت معطلة صراحة لا مساس بالسحابة */
export const cloudEnabled = (uid: string | null | undefined): uid is string =>
  typeof uid === 'string' && uid.length > 0 && !isSyncDisabled(uid);

export const KEYS = {
  note: (id: string) => `note:${id}`,
  highlight: (id: string) => `hl:${id}`,
  bookmark: (id: string) => `bm:${id}`,
  read: (id: string) => `read:${id}`,
  theme: 'theme',
} as const;

export const ts = (lib: SyncableLibrary, key: string): number => {
  const v = lib.updatedAt?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

export const byId = (h: HighlightItem): string => String(h?.id ?? h?.text ?? '');

export const highlightSignature = (h: HighlightItem): string => JSON.stringify([
  byId(h), String(h.lessonId), h.text, h.color ?? '',
  h.bookName ?? '', h.chapterName ?? '', h.title ?? '',
]);

/** مفتاح أختام الحساب المحلية — مصدر واحد يمنع انفصال المزامنة عن الترحيل */
export const stampsStorageKey = (uid: string): string => `library_stamps_v1_${uid}`;

/**
 * يختم عناصر مستوردة (بيانات ضيف أو نسخة احتياطية) بطابع «الآن».
 * بدون الختم يكون طابعها صفرًا، فيفوز عليها شاهد حذف سحابي قديم وتبتلع العنصر
 * عند أول دمج — وهو فقدان صامت لبيانات أضافها المستخدم قبل تسجيل الدخول.
 */
export const stampImportedItems = (
  uid: string | null | undefined,
  lib: {
    bookmarks?: Array<string | number>;
    readLessons?: Array<string | number>;
    notes?: Record<string, string>;
    highlights?: HighlightItem[];
  },
  at = Date.now(),
): void => {
  if (!uid) return;
  const stamps = safeParse<Record<string, number>>(safeGet(stampsStorageKey(uid)), {});
  const bump = (key: string): void => {
    const prev = stamps[key];
    stamps[key] = Math.max(typeof prev === 'number' && Number.isFinite(prev) ? prev : 0, at);
  };
  (lib.bookmarks ?? []).forEach((id) => bump(KEYS.bookmark(String(id))));
  (lib.readLessons ?? []).forEach((id) => bump(KEYS.read(String(id))));
  Object.keys(lib.notes ?? {}).forEach((id) => bump(KEYS.note(id)));
  (lib.highlights ?? []).forEach((h) => bump(KEYS.highlight(byId(h))));
  safeSet(stampsStorageKey(uid), JSON.stringify(stamps));
};

/** أختام الحساب المحفوظة على هذا الجهاز */
export const readLocalStamps = (uid: string): Record<string, number> =>
  safeParse<Record<string, number>>(safeGet(stampsStorageKey(uid)), {});

/**
 * هل سبق أن كان لهذا الحساب مستند سحابي يعرفه هذا الجهاز؟ عندها فقط يعني غيابه «مُسح عمدًا».
 * كل دمج مع السحابة ورفع ناجح يحفظ ختم الثيم، في كل الإصدارات منذ بدء حفظ الأختام. أما
 * استيراد بيانات الزائر وتعديلات ما قبل أول مزامنة فأختام بلا ختم ثيم. الاكتفاء بوجود أي ختم
 * كان يوقف مزامنة كل حساب جديد لزائر جمع بيانات قبله.
 */
export const hasSyncedBefore = (stamps: Record<string, number>): boolean => KEYS.theme in stamps;

/**
 * يختم تعديل المستخدم أو حذفه لحظة وقوعه، قبل أي اعتماد على الشبكة.
 * الختم عند الدفع وحده كان يترك تعديل «بلا اتصال» بطابع النسخة القديمة، فيتساوى مع
 * السحابة ويخسر عند أول لقطة. ويتجاوز الختم دائمًا النسخة التي بُني عليها التعديل
 * حتى لو كانت ساعة الجهاز متأخرة.
 */
export const stampLocalEdit = (uid: string | null | undefined, key: string, now = Date.now()): void => {
  if (!uid) return;
  const stamps = readLocalStamps(uid);
  stamps[key] = Math.max(now, (stamps[key] ?? 0) + 1);
  safeSet(stampsStorageKey(uid), JSON.stringify(stamps));
};

// ─── ملاحظات الزائر عند دخول حساب له بيانات سحابية ───
const GUEST_NOTE_MARK = '\n\n[ملاحظة سابقة]: ';
const guestNotesKey = (uid: string): string => `library_guest_notes_v1_${uid}`;

/** يجمع نص الحساب ونص الزائر للمسألة نفسها بلا فقد ولا تكرار */
export const combineNotes = (account: string, guest: string): string => {
  const [a, g] = [account.trim(), guest.trim()];
  if (!a || g.includes(a)) return g || a;
  return !g || a.includes(g) ? a : `${a}${GUEST_NOTE_MARK}${g}`;
};

/**
 * يتذكر ملاحظات الزائر المستوردة حتى أول لقطة من الخادم. الاستيراد يختمها «الآن»، فلولا ذلك
 * لفازت على نص الحساب السحابي للمسألة نفسها ومحته، والزائر لم يره أصلًا.
 */
export const rememberGuestNotes = (uid: string, notes: Record<string, string>): boolean => {
  if (Object.keys(notes).length === 0) return true;
  const pending = safeParse<Record<string, string>>(safeGet(guestNotesKey(uid)), {});
  return safeSet(guestNotesKey(uid), JSON.stringify({ ...pending, ...notes }));
};

/** يسلّم ملاحظات الزائر المعلقة مرة واحدة */
export const takeGuestNotes = (uid: string): Record<string, string> => {
  const pending = safeParse<Record<string, string>>(safeGet(guestNotesKey(uid)), {});
  safeRemove(guestNotesKey(uid));
  return pending;
};

/** نسخة محلية تجمع فيها كل ملاحظة استوردها الزائر مع النص السحابي الحالي للمسألة نفسها */
export function reconcileGuestNotes(
  local: SyncableLibrary,
  cloud: SyncableLibrary,
  guestNotes: Record<string, string>,
  now = Date.now(),
): SyncableLibrary {
  const notes = { ...local.notes };
  const updatedAt = { ...local.updatedAt };
  for (const [id, guestText] of Object.entries(guestNotes)) {
    const [current, cloudText] = [notes[id], cloud.notes[id]];
    if (!current || !cloudText?.trim()) continue;
    // نص لم يُلمس منذ الاستيراد: نأخذ نص الزائر وحده، لأن ما قبله نسخة محلية قد تكون أقدم من السحابة
    const untouched = current.endsWith(`${GUEST_NOTE_MARK}${guestText.trim()}`);
    const combined = combineNotes(cloudText, untouched ? guestText : current);
    if (combined === current) continue;
    notes[id] = combined;
    const key = KEYS.note(id);
    updatedAt[key] = Math.max(now, ts(cloud, key) + 1, ts(local, key) + 1);
  }
  return { ...local, notes, updatedAt };
}

export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const MAX_TOMBSTONES = 500;

/**
 * تقليم شواهد القبور القديمة لمنع تضخم مستند updatedAt مع مرور الوقت.
 * - الأختام النشطة (العناصر الموجودة حاليًا في المكتبة) تُحفظ دومًا.
 * - شواهد القبور (عناصر محذوفة) الأقدم من 30 يومًا تُحذف.
 * - إذا تجاوز عدد الشواهد 500، يُحتفظ بالأحدث فقط.
 */
export function pruneTombstones(
  updatedAt: Record<string, number>,
  activeLib: {
    bookmarks?: string[];
    readLessons?: string[];
    notes?: Record<string, string>;
    highlights?: HighlightItem[];
  },
  now = Date.now(),
): Record<string, number> {
  const activeKeys = new Set<string>([
    KEYS.theme,
    ...(activeLib.bookmarks ?? []).map((id) => KEYS.bookmark(String(id))),
    ...(activeLib.readLessons ?? []).map((id) => KEYS.read(String(id))),
    ...Object.keys(activeLib.notes ?? {}).map((id) => KEYS.note(id)),
    ...(activeLib.highlights ?? []).map((h) => KEYS.highlight(byId(h))),
  ]);

  const out: Record<string, number> = {};
  const tombstones: Array<{ key: string; stamp: number }> = [];

  for (const [key, stamp] of Object.entries(updatedAt ?? {})) {
    if (activeKeys.has(key)) {
      out[key] = stamp;
    } else {
      if (typeof stamp === 'number' && Number.isFinite(stamp) && now - stamp < TOMBSTONE_TTL_MS) {
        tombstones.push({ key, stamp });
      }
    }
  }

  if (tombstones.length > MAX_TOMBSTONES) {
    tombstones.sort((x, y) => y.stamp - x.stamp);
    tombstones.length = MAX_TOMBSTONES;
  }

  for (const t of tombstones) {
    out[t.key] = t.stamp;
  }

  return out;
}

/**
 * دمج مكتبتين بلا فقدان بيانات.
 * - مفضلة/مقروءة: اتحاد.
 * - ملاحظات/فوائد: الأحدث طابعًا يفوز؛ ومفتاح حُذف في الأحدث يُحذف.
 * - `updatedAt` الناتج = الأكبر لكل مفتاح (فلا ترجع ساعة جهاز قديم بالزمن).
 */
export function mergeLibraries(a: SyncableLibrary, b: SyncableLibrary): SyncableLibrary {
  const out = emptyLibrary();

  // ── المفضلة (طابع الأحدث يفوز للإضافة والحذف، مع اتحاد احتياطي للبيانات دون طابع) ──
  const bmIds = new Set([
    ...(a.bookmarks ?? []).map(String),
    ...(b.bookmarks ?? []).map(String),
    ...Object.keys(a.updatedAt ?? {})
      .filter((k) => k.startsWith('bm:'))
      .map((k) => k.slice(3)),
    ...Object.keys(b.updatedAt ?? {})
      .filter((k) => k.startsWith('bm:'))
      .map((k) => k.slice(3)),
  ]);

  const mergedBookmarks: string[] = [];
  for (const id of bmIds) {
    const key = KEYS.bookmark(id);
    const ta = ts(a, key);
    const tb = ts(b, key);
    const inA = (a.bookmarks ?? []).map(String).includes(id);
    const inB = (b.bookmarks ?? []).map(String).includes(id);

    // إن لم يكن لأي منهما طابع زمني (بيانات قديمة): الاتحاد الافتراضي
    if (ta === 0 && tb === 0) {
      if (inA || inB) mergedBookmarks.push(id);
      continue;
    }

    const winner = ta === tb ? (inA ? 'a' : inB ? 'b' : 'none') : ta > tb ? 'a' : 'b';
    if (winner === 'a' && inA) mergedBookmarks.push(id);
    else if (winner === 'b' && inB) mergedBookmarks.push(id);

    const stamp = Math.max(ta, tb);
    if (stamp > 0) out.updatedAt[key] = stamp;
  }
  out.bookmarks = mergedBookmarks;

  // ── المسائل المقروءة (طابع الأحدث يفوز للتعليم والإلغاء) ──
  const readIds = new Set([
    ...(a.readLessons ?? []).map(String),
    ...(b.readLessons ?? []).map(String),
    ...Object.keys(a.updatedAt ?? {})
      .filter((k) => k.startsWith('read:'))
      .map((k) => k.slice(5)),
    ...Object.keys(b.updatedAt ?? {})
      .filter((k) => k.startsWith('read:'))
      .map((k) => k.slice(5)),
  ]);

  const mergedRead: string[] = [];
  for (const id of readIds) {
    const key = KEYS.read(id);
    const ta = ts(a, key);
    const tb = ts(b, key);
    const inA = (a.readLessons ?? []).map(String).includes(id);
    const inB = (b.readLessons ?? []).map(String).includes(id);

    if (ta === 0 && tb === 0) {
      if (inA || inB) mergedRead.push(id);
      continue;
    }

    const winner = ta === tb ? (inA ? 'a' : inB ? 'b' : 'none') : ta > tb ? 'a' : 'b';
    if (winner === 'a' && inA) mergedRead.push(id);
    else if (winner === 'b' && inB) mergedRead.push(id);

    const stamp = Math.max(ta, tb);
    if (stamp > 0) out.updatedAt[key] = stamp;
  }
  out.readLessons = mergedRead;

  // ── الملاحظات (الأحدث يفوز، وحذف الملاحظة ينتشر كشاهد قبر) ──
  const noteIds = new Set([
    ...Object.keys(a.notes ?? {}),
    ...Object.keys(b.notes ?? {}),
    ...Object.keys(a.updatedAt ?? {})
      .filter((k) => k.startsWith('note:'))
      .map((k) => k.slice(5)),
    ...Object.keys(b.updatedAt ?? {})
      .filter((k) => k.startsWith('note:'))
      .map((k) => k.slice(5)),
  ]);
  for (const id of noteIds) {
    const key = KEYS.note(id);
    const ta = ts(a, key);
    const tb = ts(b, key);
    const inA = Object.prototype.hasOwnProperty.call(a.notes ?? {}, id);
    const inB = Object.prototype.hasOwnProperty.call(b.notes ?? {}, id);
    // الأحدث يحكم: إن كان أحدث مصدر لا يحمل المفتاح، فمعناه أنه حُذف هناك.
    const winner =
      ta === tb ? (inA ? 'a' : inB ? 'b' : 'none') : ta > tb ? 'a' : 'b';
    if (winner === 'a' && inA) out.notes[id] = a.notes[id];
    else if (winner === 'b' && inB) out.notes[id] = b.notes[id];
    else if (winner === 'none') { /* لا شيء */ }
    // winner='a' لكن inA=false → حُذف في الأحدث ⇒ لا نضيفه (حذف ينفذ)
    const stamp = Math.max(ta, tb);
    if (stamp > 0) out.updatedAt[key] = stamp;
  }

  // ── الفوائد (الأحدث يفوز، وحذف الفائدة ينتشر كشاهد قبر) ──
  const hlA = new Map<string, HighlightItem>();
  (a.highlights ?? []).forEach((h) => { if (h) hlA.set(byId(h), h); });
  const hlB = new Map<string, HighlightItem>();
  (b.highlights ?? []).forEach((h) => { if (h) hlB.set(byId(h), h); });
  const hlKeys = new Set([
    ...hlA.keys(),
    ...hlB.keys(),
    ...Object.keys(a.updatedAt ?? {})
      .filter((k) => k.startsWith('hl:'))
      .map((k) => k.slice(3)),
    ...Object.keys(b.updatedAt ?? {})
      .filter((k) => k.startsWith('hl:'))
      .map((k) => k.slice(3)),
  ]);
  for (const id of hlKeys) {
    if (!id) continue;
    const key = KEYS.highlight(id);
    const ta = ts(a, key);
    const tb = ts(b, key);
    const winner = ta === tb ? (hlA.has(id) ? hlA.get(id)! : hlB.get(id)!) : ta > tb ? hlA.get(id) : hlB.get(id);
    if (winner) out.highlights.push(winner);
    const stamp = Math.max(ta, tb);
    if (stamp > 0) out.updatedAt[key] = stamp;
  }

  // ── الثيم (قيمة واحدة، آخر تعديل يفوز) ──
  const ta = ts(a, KEYS.theme);
  const tb = ts(b, KEYS.theme);
  const themeSource = ta >= tb ? a : b;
  const themeValue = (themeSource as SyncableLibrary & { theme?: string }).theme;
  if (typeof themeValue === 'string' && themeValue) {
    (out as SyncableLibrary & { theme?: string }).theme = themeValue;
    out.updatedAt[KEYS.theme] = Math.max(ta, tb);
  }

  // ── علامات الوقف (خريطة كتاب → سجل، الأحدث طابعًا لكل كتاب يفوز) ──
  out.stopMarks = mergeStopMarkMaps(a.stopMarks, b.stopMarks);

  return out;
}

/**
 * توقيع مستقر للمحتوى — يُستخدم لكشف «هل تغيّر شيء فعلًا؟».
 * الترتيب مُطبَّع لأن المصفوفة نفسها قد تصل بترتيب مختلف بين الأجهزة.
 */
export function librarySignature(lib: SyncableLibrary): string {
  const stopMarksParts = Object.entries((lib.stopMarks ?? {}) as Record<string, { lessonId?: string | null; updatedAt?: number }>)
    .sort(([k1], [k2]) => k1.localeCompare(k2))
    .map(([k, v]) => `${k}:${v?.lessonId ?? ''}:${v?.updatedAt ?? 0}`)
    .join(';');

  const parts = [
    `b:${[...(lib.bookmarks ?? [])].map(String).sort().join(',')}`,
    `r:${[...(lib.readLessons ?? [])].map(String).sort().join(',')}`,
    `n:${Object.entries(lib.notes ?? {}).sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => `${k}=${v}`).join('|')}`,
    `h:${JSON.stringify((lib.highlights ?? []).map(highlightSignature).sort())}`,
    `t:${(lib as SyncableLibrary & { theme?: string }).theme ?? ''}`,
    `s:${stopMarksParts}`,
  ];
  return parts.join('§');
}
