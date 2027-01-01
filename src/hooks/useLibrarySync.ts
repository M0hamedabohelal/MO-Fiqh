import { useEffect, useRef, useCallback, useSyncExternalStore, useState } from 'react';
import { useOnlineStatus } from './useOnlineStatus';
import { useAuth } from '../Components/Auth/AuthContext';
import { isFirebaseConfigured } from '../firebase/config';
import { logError } from '../utils/logError';
import { safeSet } from '../utils/safeStorage';
import {
  emptyLibrary,
  libraryDocPath,
  librarySignature,
  mergeLibraries,
  isSyncDisabled,
  toSyncable,
  computePushStamps,
  FAST_SYNC_DEBOUNCE_MS,
  NOTE_SYNC_DEBOUNCE_MS,
  APPLYING_WINDOW_MS,
  type SyncableLibrary,
  type LibrarySyncInput,
} from '../features/library';
import {
  cloudEnabled,
  pruneTombstones,
  setSyncDisabled,
  subscribeSyncDisabled,
  consumeLibraryResync,
  stampsStorageKey,
  readLocalStamps,
  hasSyncedBefore,
  takeGuestNotes,
  reconcileGuestNotes,
  getSyncEpoch,
  KEYS,
} from '../utils/librarySync';
import { registerBackgroundSync, onConnectivityRestored } from '../utils/backgroundSync';
import type { HighlightItem } from '../types';
import type { StopMarkMap } from '../features/stopMarks';

// ─── مزامنة مكتبة المستخدم مع السحابة (حيّة بين الأجهزة) ───
//
// التصميم:
//   1) مستمع `onSnapshot` دائم على مستند المكتبة — يصل التعديل من أي جهاز فورًا.
//      (النسخة الأولى سحبت مرة واحدة عند الإقلاع فقط، فلم يرَ اللابتوب ما أُضيف من
//      الفون بعد فتحه — وهو سبب «مش حاسس بالمزامنة».)
//   2) دمج (mergeLibraries) لا استبدال، مع طابع زمني لكل مفتاح يحسم التعارض.
//   3) كتابة debounced عند تغيّر التوقيع فقط.
//
// ⚠️ حلقة الكتابة: المستمع يشتعل بعد كل كتابة نكتبها نحن. الحارس هنا ثلاثي:
//   - `lastPushedRef`: إن كان توقيع اللقطة السحابية هو آخر ما كتبناه، لا دمج ولا كتابة.
//   - `pendingPushSignatureRef`: توقيع الدفعة الجاري رفعها يبتلع صدى كتابتنا فور صدوره بدقة متناهية.
//   - `applyingRef`: أثناء تطبيق دمج على الحالة المحلية نمنع إطلاق دفعة جديدة، ونؤجل اللقطات الواردة.
// بدون هذه الحمايات تتحول المزامنة إلى كتابة/لقطة لا نهائية.
//
// الثوابت (`FAST_/NOTE_SYNC_DEBOUNCE_MS`, `APPLYING_WINDOW_MS`) والتحويل (`toSyncable`)
// وحساب الأختام (`computePushStamps`) مقيمة في features/library كي تُختبر منفصلة عن الخطاف.

interface UseLibrarySyncArgs {
  /** هل انتهى تحميل البيانات المحلية؟ لا مزامنة قبلها */
  ready: boolean;
  data: LibrarySyncInput;
  /** تطبيق نتيجة الدمج على الحالة المحلية */
  onMerged: (merged: LibrarySyncInput) => void;
}

export interface LibrarySyncStatus {
  state: 'local' | 'paused' | 'waiting' | 'syncing' | 'synced' | 'offline' | 'error';
  lastSuccessAt: number | null;
}

export function useLibrarySync({ ready, data, onMerged }: UseLibrarySyncArgs): LibrarySyncStatus {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const offline = useOnlineStatus();
  const [evidence, setEvidence] = useState({ uid: '', epoch: -1, signature: '', at: 0, error: false });
  const confirmCloud = useCallback((signature: string) => {
    if (!uid || !cloudEnabled(uid)) return;
    setEvidence({ uid, epoch: getSyncEpoch(uid), signature, at: Date.now(), error: false });
  }, [uid]);
  const reportFailure = useCallback(() => {
    if (!uid || !cloudEnabled(uid)) return;
    setEvidence((previous) => ({
      ...previous, uid, epoch: getSyncEpoch(uid), signature: '', error: true,
      at: previous.uid === uid ? previous.at : 0,
    }));
  }, [uid]);

  const stampsRef = useRef<Record<string, number>>({});
  const currentUidRef = useRef<string | null>(uid);

  const syncDisabled = useSyncExternalStore(
    subscribeSyncDisabled,
    () => isSyncDisabled(uid),
    () => false,
  );

  // تحميل الأختام الزمنية المحلية عند معرفة المستخدم
  useEffect(() => {
    if (uid) {
      stampsRef.current = readLocalStamps(uid);
    } else {
      stampsRef.current = {};
    }
  }, [uid]);

  // آخر توقيع كتبناه — يقطع حلقة الكتابة ويوفّر كتابات زائدة
  const lastPushedRef = useRef<string>('');
  // توقيع الدفعة الجاري رفعها حاليًا — لابتلاع الصدى اللحظي قبل اكتمال تأكيد الخادم
  const pendingPushSignatureRef = useRef<string>('');
  // لقطة سحابية وردت أثناء تطبيق دمج محلي — تُحفظ لتُطبّق فور انتهاء نافذة التطبيق بدلاً من إسقاطها
  // (مع علم الكاش: لقطة كاش «لا مستند» ليست دليل حذف، فلا بد من نقله مع اللقطة)
  const pendingSnapshotRef = useRef<{ raw: Partial<SyncableLibrary> | null; fromCache: boolean } | undefined>(undefined);
  // هل عرفنا الحالة السحابية الحقيقية؟ لقطة الكاش قد تقول «لا مستند» وهي ليست دليلًا.
  // الدفع استبدال كامل للمستند، فالدفع قبل معرفة الحالة يمحو مكتبة السحابة بالكامل.
  const serverStateKnownRef = useRef<boolean>(false);
  // آخر ما رأيناه في الكاش كان «لا مستند» ولم يؤكده الخادم بعد
  const cacheMissingRef = useRef<boolean>(false);
  // جيل مسح البيانات: يزيد عند إيقاف المزامنة فتُلغى أي دفعة بدأت قبل المسح
  const clearEpochRef = useRef<number>(0);
  // هل نطبّق دمجًا الآن؟ (منع إطلاق دفعة أثناء التطبيق)
  const applyingRef = useRef<boolean>(false);
  // هل توجد عملية دفع جارية الآن؟
  const pushingRef = useRef<boolean>(false);
  // عداد محاولات إعادة الدفع عند الفشل (لتطبيق التراجع الأسي والتوقف بعد سقف محدد)
  const retryCountRef = useRef<number>(0);
  // جيل المزامنة: يتغيّر عند تبديل الحساب، فيمنع دفعًا قديمًا من تلويث مراجع الجلسة الجديدة
  const generationRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onMergedRef = useRef(onMerged);
  const dataRef = useRef(data);
  const mergeAndApplyRef = useRef<(raw: Partial<SyncableLibrary> | null, fromCache?: boolean) => void>(() => {});
  const schedulePushRef = useRef<() => void>(() => {});
  // إبقاء المراجع محدثة بدون إعادة تشغيل الآثار
  useEffect(() => { onMergedRef.current = onMerged; }, [onMerged]);
  useEffect(() => { dataRef.current = data; }, [data]);

  const previousDataRef = useRef<SyncableLibrary>(toSyncable(data, {}));

  // عزل الحسابات عند تبديل المستخدم في نفس التبويب: تصفير المراجع السابقة لمنع تلوث شواهد الحذف
  useEffect(() => {
    if (currentUidRef.current !== uid) {
      currentUidRef.current = uid;
      generationRef.current += 1;
      lastPushedRef.current = '';
      pendingPushSignatureRef.current = '';
      pendingSnapshotRef.current = undefined;
      previousDataRef.current = emptyLibrary();
      retryCountRef.current = 0;
      pushingRef.current = false;
      applyingRef.current = false;
      serverStateKnownRef.current = false;
      cacheMissingRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }
  }, [uid]);

  // إيقاف المزامنة (مسح البيانات السحابية) يُبطل كل دفعة بدأت قبله: بدون ذلك تكتمل
  // الكتابة بعد الحذف فتُعيد إنشاء المستند الذي طلب المستخدم مسحه.
  useEffect(() => {
    if (syncDisabled) clearEpochRef.current += 1;
  }, [syncDisabled]);

  const mergeAndApply = useCallback((cloudRaw: Partial<SyncableLibrary> | null, fromCache = false): void => {
    // نتيجة قادمة من حساب سابق بعد تبديل الحساب: لا تلمس الحالة الحالية
    if (currentUidRef.current !== uid) return;
    // لقطة كاش تقول «لا مستند» ليست حذفًا: قد يكون المستند موجودًا ولم يُقرأ بعد.
    // اعتبارها حذفًا كان يعطّل المزامنة أو يستبدل السحابة بمكتبة محلية ناقصة.
    if (cloudRaw === null && fromCache) return;

    // أختام كتبها مسار آخر (تعديل المستخدم/ترحيل الضيف/الاستعادة) بعد تحميل هذا الخطاف:
    // ندمجها قبل الحسم حتى لا تفوز نسخة السحابة القديمة أو شاهد حذفها على تعديل أحدث.
    if (uid) {
      for (const [key, stamp] of Object.entries(readLocalStamps(uid))) {
        if (typeof stamp === 'number' && stamp > (stampsRef.current[key] ?? 0)) {
          stampsRef.current[key] = stamp;
        }
      }
    }

    const local = toSyncable(dataRef.current, stampsRef.current);
    // لقطة الخادم تحسم ملاحظات الزائر المستوردة؛ لقطة الكاش قد تكون أقدم من السحابة
    const guestNotes = uid && !fromCache ? takeGuestNotes(uid) : {};
    if (!cloudRaw) {
      if (isSyncDisabled(uid)) {
        lastPushedRef.current = '';
        return;
      }
      // استئناف صريح بعد حذف: المستخدم وافق على إعادة إنشاء المستند، فلا نعطّل المزامنة.
      // نصفّر السابق حتى تُختم كل العناصر الحالية بطابع جديد عند الرفع.
      if (consumeLibraryResync(uid)) {
        previousDataRef.current = emptyLibrary();
        lastPushedRef.current = '';
        schedulePushRef.current();
        return;
      }
      // مزامنة سابقة على هذا الجهاز تعني أن المستند كان موجودًا ثم حُذف — حتى لو لم ندفع في هذه الجلسة.
      // الاعتماد على lastPushedRef وحده كان يسمح لإعادة التشغيل أو جهاز آخر بإحياء المحذوف.
      if (uid && hasSyncedBefore(readLocalStamps(uid))) {
        setSyncDisabled(uid, true);
        lastPushedRef.current = '';
        return;
      }
      // لا شيء سحابيًا بعد (حساب جديد لم يسبق له المزامنة): ارفع المحلي كأساس أول.
      // ندعو الدفع صراحةً لأن مؤقت التغيّر الأولي سبق معرفة الحالة السحابية وتوقّف.
      lastPushedRef.current = '';
      schedulePushRef.current();
      return;
    }

    // مستند موجود = لا حاجة لعلامة إعادة إنشاء قديمة (استئناف عادي بلا حذف)
    if (uid) consumeLibraryResync(uid);

    // صدى كتابتنا نحن: التوقيع السحابي = آخر ما كتبناه أو ما ندفعه حاليًا → لا شيء نفعله
    const cloud = toSyncable(
      {
        bookmarks: (cloudRaw.bookmarks ?? []) as string[],
        highlights: (cloudRaw.highlights ?? []) as HighlightItem[],
        notes: (cloudRaw.notes ?? {}) as Record<string, string>,
        readLessons: (cloudRaw.readLessons ?? []) as string[],
        stopMarks: (cloudRaw.stopMarks ?? {}) as StopMarkMap,
        theme: typeof cloudRaw.theme === 'string' ? cloudRaw.theme : local.theme ?? 'dark',
      },
      cloudRaw.updatedAt ?? {},
    );

    const cloudSignature = librarySignature(cloud);
    if (!fromCache && cloudSignature === librarySignature(local)) confirmCloud(cloudSignature);
    if (cloudSignature === lastPushedRef.current || cloudSignature === pendingPushSignatureRef.current) {
      return;
    }

    const merged: SyncableLibrary = mergeLibraries(cloud, reconcileGuestNotes(local, cloud, guestNotes));
    const localSignature = librarySignature(local);
    const mergedSignature = librarySignature(merged);
    if (!fromCache && mergedSignature === cloudSignature) confirmCloud(cloudSignature);

    // حفظ وتحديث الأختام المدمجة محليًا مع تقليم الشواهد القديمة
    const cleanStamps = pruneTombstones(merged.updatedAt ?? {}, merged);
    stampsRef.current = cleanStamps;
    previousDataRef.current = merged;
    if (uid) safeSet(stampsStorageKey(uid), JSON.stringify(cleanStamps));

    if (mergedSignature !== localSignature) {
      applyingRef.current = true;
      // إن بقي في الدمج تعديل محلي لا تعرفه السحابة فلا نعدّه «مرفوعًا»، وإلا أُسقط رفعه
      lastPushedRef.current = mergedSignature === cloudSignature ? mergedSignature : '';
      onMergedRef.current({
        bookmarks: merged.bookmarks,
        highlights: merged.highlights,
        notes: merged.notes,
        readLessons: merged.readLessons,
        stopMarks: (merged.stopMarks ?? {}) as StopMarkMap,
        theme: merged.theme ?? (local.theme as string) ?? 'dark',
      });
      // نترك التطبيق يكتمل في React (250ms كافية جدًا) ثم نستهلك أي لقطة وردت أثناء المعالجة
      setTimeout(() => {
        applyingRef.current = false;
        if (pendingSnapshotRef.current !== undefined) {
          const queued = pendingSnapshotRef.current;
          pendingSnapshotRef.current = undefined;
          mergeAndApplyRef.current(queued.raw, queued.fromCache);
        }
      }, APPLYING_WINDOW_MS);
    } else {
      applyingRef.current = false;
      // الدمج لم يغيّر المحلي، لكن السحابة ليست مطابقة له (عناصر محلية فقط).
      // وسمُها كـ«آخر ما رُفع» كان يُسقط الرفع نهائيًا حتى يطرأ تعديل لاحق.
      if (cloudSignature !== localSignature) {
        lastPushedRef.current = '';
        schedulePushRef.current();
      } else {
        lastPushedRef.current = mergedSignature;
      }
    }
  }, [uid, confirmCloud]);
  useEffect(() => { mergeAndApplyRef.current = mergeAndApply; }, [mergeAndApply]);

  // 1) مستمع حيّ على مستند المكتبة — يصل تعديل كل الأجهزة فورًا
  useEffect(() => {
    if (!ready || !cloudEnabled(uid) || syncDisabled || !isFirebaseConfigured) return undefined;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    const epoch = getSyncEpoch(uid);

    void (async () => {
      try {
        const [{ getFirestore }, fs] = await Promise.all([
          import('../firebase/config'),
          import('firebase/firestore'),
        ]);
        const { db } = await getFirestore();
        if (cancelled || !cloudEnabled(uid) || getSyncEpoch(uid) !== epoch) return;
        const ref = fs.doc(db, libraryDocPath(uid));
        unsubscribe = fs.onSnapshot(
          ref,
          // بدونها لا يُبلَّغ تأكيد الخادم حين يطابق الكاش، فتبقى الحالة السحابية «مجهولة»
          // ولا يُرفع ما عُدّل بلا اتصال بعد عودته.
          { includeMetadataChanges: true },
          (snap) => {
            if (cancelled || !cloudEnabled(uid) || getSyncEpoch(uid) !== epoch) return;
            const fromCache = snap.metadata?.fromCache === true || snap.metadata?.hasPendingWrites === true;
            const exists = snap.exists();
            // الخادم هو المرجع الوحيد لحالة المستند. الكاش يفيد بالبيانات، لا بالغياب.
            if (!fromCache) {
              serverStateKnownRef.current = true;
              cacheMissingRef.current = false;
            } else if (!exists) {
              cacheMissingRef.current = true;
            }
            const raw = exists ? (snap.data() as Partial<SyncableLibrary>) : null;
            if (applyingRef.current) {
              pendingSnapshotRef.current = { raw, fromCache };
              return;
            }
            mergeAndApply(raw, fromCache);
          },
          (error) => {
            // رفض الصلاحيات ليس عطلًا: التطبيق يعمل محليًا بالكامل
            if (!cancelled && getSyncEpoch(uid) === epoch) {
              logError('library.sync.listen', error);
              reportFailure();
            }
          },
        );
      } catch (error) {
        if (!cancelled && getSyncEpoch(uid) === epoch) {
          logError('library.sync.listen', error);
          reportFailure();
        }
      }
    })();

    return () => {
      cancelled = true;
      try { unsubscribe?.(); } catch { /* ignore */ }
    };
  }, [ready, uid, syncDisabled, mergeAndApply, reportFailure]);

  // 2) الدفع عند تغيّر المحتوى — ذكي ومتكيف (300ms للمهام السريعة، 1000ms للملاحظات)
  const schedulePush = useCallback(() => {
    if (!cloudEnabled(uid)) return;
    // مؤقت قديم قد ينطلق بعد تبديل الحساب: لا تدفع بيانات الحساب الجديد إلى وثيقة القديم
    if (currentUidRef.current !== uid) return;
    // لا دفع قبل معرفة الحالة السحابية (لقطة خادمية): الكتابة استبدال كامل، والدفع
    // بلا معرفة يمحو مكتبة السحابة على جهاز جديد أو بعد فقد كاش المتصفح.
    if (!serverStateKnownRef.current || cacheMissingRef.current) return;

    // أثناء تطبيق دمج أو دفع جارٍ لا نُسقط الدفعة بل نُعيد جدولتها سريعًا (200ms)
    if (applyingRef.current || pushingRef.current) {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => schedulePushRef.current(), 200);
      return;
    }

    const payload = toSyncable(dataRef.current, {});
    const signature = librarySignature(payload);
    if (signature === lastPushedRef.current) return;
    // تُلتقط مع الحمولة في اللحظة نفسها: تعديل يقع أثناء الرفع لا يُنسب ختمه لنصّ أقدم
    const edits = readLocalStamps(uid);

    pushingRef.current = true;
    pendingPushSignatureRef.current = signature;
    const runUid = uid;
    const generation = generationRef.current;
    const clearEpoch = clearEpochRef.current;
    const policyEpoch = getSyncEpoch(runUid);

    void (async () => {
      try {
        const [{ getFirestore }, fs] = await Promise.all([
          import('../firebase/config'),
          import('firebase/firestore'),
        ]);
        const { db } = await getFirestore();
        // updatedAt: طابع زمني لكل مفتاح قابل للاستبدال أو الحذف — أساس حلّ التعارض
        const now = Date.now();
        if (generationRef.current !== generation || currentUidRef.current !== runUid
          || getSyncEpoch(runUid) !== policyEpoch || !cloudEnabled(runUid)) return;
        const prev = previousDataRef.current;
        const stamps = computePushStamps(payload, prev, stampsRef.current, now, edits);

        const cleanStamps = pruneTombstones(stamps, payload, now);

        // كتابة الشواهد قبل الدفع (write-ahead): لو فشل الدفع أو أُغلق التطبيق فقدنا
        // شاهد الحذف وعاد العنصر المحذوف من السحابة. الشاهد يُحفظ أولًا ويُصحّح بعد النجاح.
        stampsRef.current = cleanStamps;
        // أختام أحدث من هذه الدفعة تخص تعديلات لم تدخلها بعد: تبقى محفوظة ولا تُرفع معها
        const newerEdits = Object.entries(readLocalStamps(runUid)).filter(([key, stamp]) => stamp > (stamps[key] ?? 0));
        const writeAhead = { ...cleanStamps, ...Object.fromEntries(newerEdits) };
        // أول رفع للحساب لم يؤكَّد بعد: بلا ختم الثيم، وإلا بدا انقطاعه لاحقًا كأنه مسح متعمد
        if (!hasSyncedBefore(edits)) delete writeAhead[KEYS.theme];
        safeSet(stampsStorageKey(runUid), JSON.stringify(writeAhead));

        // مسح البيانات بدأ أثناء تجهيز الدفعة: لا تكتب شيئًا أصلًا
        if (generationRef.current !== generation || currentUidRef.current !== runUid) return;
        if (clearEpochRef.current !== clearEpoch || getSyncEpoch(runUid) !== policyEpoch || isSyncDisabled(runUid)) return;

        await fs.setDoc(
          fs.doc(db, libraryDocPath(runUid)),
          {
            bookmarks: payload.bookmarks,
            highlights: payload.highlights,
            notes: payload.notes,
            readLessons: payload.readLessons,
            stopMarks: payload.stopMarks ?? {},
            theme: payload.theme,
            updatedAt: cleanStamps,
          },
        );

        // مسح البيانات اكتمل والكتابة وصلت بعده: احذف ما كتبناه بدل إحياء المستند
        if (clearEpochRef.current !== clearEpoch || getSyncEpoch(runUid) !== policyEpoch || isSyncDisabled(runUid)) {
          try { await fs.deleteDoc(fs.doc(db, libraryDocPath(runUid))); } catch { /* الحذف القادم سيكرره */ }
          return;
        }

        // المستند موجود الآن في السحابة: غيابه بعد هذه اللحظة يعني مسحًا متعمدًا
        safeSet(stampsStorageKey(runUid), JSON.stringify({
          ...readLocalStamps(runUid), [KEYS.theme]: cleanStamps[KEYS.theme],
        }));

        // تبديل الحساب أثناء الكتابة: لا تلمس مراجع الجلسة الجديدة ولا تختم نجاحًا لحساب آخر
        if (generationRef.current !== generation || currentUidRef.current !== runUid) return;

        // نجحت الكتابة: الآن فقط نعتمد الحالة السابقة وآخر توقيع
        previousDataRef.current = { ...payload, updatedAt: cleanStamps };
        lastPushedRef.current = signature;
        pendingPushSignatureRef.current = '';
        retryCountRef.current = 0;
        confirmCloud(signature);
      } catch (error) {
        // فشل دفعة حساب سابق بعد تبديل الحساب: لا تلمس مراجع الحساب الجديد ولا تعِد الجدولة
        if (generationRef.current !== generation || currentUidRef.current !== runUid) return;
        logError('library.sync.push', error);
        if (getSyncEpoch(runUid) === policyEpoch) reportFailure();
        // في حال فشل الكتابة (أوفلاين/حصة): لا نقدّم previousDataRef حتى تظل المحذوفات محفوظة
        lastPushedRef.current = '';
        pendingPushSignatureRef.current = '';

        // تسجيل طلب مزامنة خلفية عند انقطاع الاتصال (Background Sync API)
        void registerBackgroundSync('sync-library');

        // تراجع أسي بسقف محدد (4s -> 8s -> 16s -> 32s -> 60s) مع توقف بعد 5 محاولات
        // (ولا إعادة محاولة بعد مسح البيانات: المطلوب أن يبقى المستند محذوفًا)
        if (retryCountRef.current < 5 && !isSyncDisabled(runUid)) {
          const delay = Math.min(4000 * Math.pow(2, retryCountRef.current), 60000);
          retryCountRef.current += 1;
          timerRef.current = setTimeout(() => schedulePushRef.current(), delay);
        } else {
          // التوقف بعد 5 محاولات متتالية لمنع استهلاك البطارية حتى يطرأ تعديل جديد
          retryCountRef.current = 0;
        }
      } finally {
        // لا تُطفئ علم الدفع إلا إن كانت هذه الدفعة تخص الجيل الحالي؛
        // وإلا أطفأت علم دفعة الحساب الجديد التي قد تكون جارية.
        if (generationRef.current === generation && currentUidRef.current === runUid) {
          pushingRef.current = false;
        }
      }
    })();
  }, [uid, confirmCloud, reportFailure]);
  useEffect(() => { schedulePushRef.current = schedulePush; }, [schedulePush]);

  // استعادة الاتصال: إعادة محاولة الدفع فور عودة الشبكة دون انتظار انقضاء مدة التراجع الأسي
  useEffect(() => {
    return onConnectivityRestored(() => {
      if (serverStateKnownRef.current && !cacheMissingRef.current) {
        schedulePushRef.current();
      }
    });
  }, []);

  useEffect(() => {
    if (!ready || !cloudEnabled(uid) || syncDisabled || !isFirebaseConfigured) return undefined;

    const prevNotes = previousDataRef.current.notes;
    const currentNotes = data.notes;
    const isNotesEdit = JSON.stringify(prevNotes) !== JSON.stringify(currentNotes);
    const delay = isNotesEdit ? NOTE_SYNC_DEBOUNCE_MS : FAST_SYNC_DEBOUNCE_MS;

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(schedulePush, delay);

    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [ready, uid, data.bookmarks, data.highlights, data.notes, data.readLessons, data.stopMarks, data.theme, syncDisabled, schedulePush]);

  // 3) دفع فوري عند مغادرة التبويب أو قفل الشاشة (visibilitychange = hidden / pagehide)
  // يضمن عدم تعليق التعديلات في مؤقت المتصفح عند غلق الهاتف أو التبديل لتطبيق آخر
  useEffect(() => {
    if (!ready || !cloudEnabled(uid) || syncDisabled || !isFirebaseConfigured) return undefined;

    const onHide = (): void => {
      if (document.visibilityState === 'hidden') {
        const payload = toSyncable(dataRef.current, {});
        const signature = librarySignature(payload);
        if (signature !== lastPushedRef.current) {
          if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          schedulePush();
        }
      }
    };

    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [ready, uid, syncDisabled, schedulePush]);

  // 4) سحب فوري عند عودة التبويب للمقدمة — يُغطّي حالة «سِبت اللابتوب وشغّلت الفون»
  useEffect(() => {
    if (!ready || !cloudEnabled(uid) || syncDisabled || !isFirebaseConfigured) return undefined;
    const generation = generationRef.current;
    let cancelled = false;
    const onVisible = (): void => {
      if (document.visibilityState !== 'visible') return;
      if (applyingRef.current) return;
      void (async () => {
        try {
          const [{ getFirestore }, fs] = await Promise.all([
            import('../firebase/config'),
            import('firebase/firestore'),
          ]);
          const { db } = await getFirestore();
          const snap = await fs.getDoc(fs.doc(db, libraryDocPath(uid)));
          // طلب بدأ لحساب سابق ثم تبدّل الحساب/أُغلق الأثر: نتيجته تخص حسابًا آخر،
          // وتطبيقها هنا يسرب مكتبة المستخدم السابق إلى الحساب الحالي.
          if (cancelled || generationRef.current !== generation || currentUidRef.current !== uid) return;
          const fromCache = snap.metadata?.fromCache === true || snap.metadata?.hasPendingWrites === true;
          if (!fromCache) {
            serverStateKnownRef.current = true;
            cacheMissingRef.current = false;
          } else if (!snap.exists()) {
            cacheMissingRef.current = true;
          }
          mergeAndApply(snap.exists() ? (snap.data() as Partial<SyncableLibrary>) : null, fromCache);
        } catch { /* المستمع الحيّ سيغطي عند وصول اتصال */ }
      })();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [ready, uid, syncDisabled, mergeAndApply]);

  const currentEvidence = uid !== null && evidence.uid === uid && evidence.epoch === getSyncEpoch(uid);
  const signature = librarySignature(toSyncable(data, {}));
  const state: LibrarySyncStatus['state'] = !uid ? 'local'
    : syncDisabled ? 'paused'
    : offline ? 'offline'
    : !isFirebaseConfigured ? 'error'
    : !ready ? 'waiting'
    : currentEvidence && evidence.error ? 'error'
    : currentEvidence && evidence.signature === signature ? 'synced'
    : currentEvidence ? 'syncing' : 'waiting';
  return { state, lastSuccessAt: currentEvidence && evidence.at ? evidence.at : null };
}
