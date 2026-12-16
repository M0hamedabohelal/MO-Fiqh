import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { fetchLessons, fetchGlossary, subscribeToLessons } from '../firebase/services';
import { isFirebaseConfigured, enableFirestoreNetwork, disableFirestoreNetwork } from '../firebase/config';
import { logError } from '../utils/logError';
import { readCachedLessons, writeCachedLessons } from '../utils/contentCache';
import { resolveContentSource } from '../utils/contentSource';
import { BOOKS_LIST } from '../data/books';
import { normalizeChapterName } from '../utils/textFormatting';
import type { Lesson, GlossaryMap } from '../types';

const CLOUD_LESSONS_TIMEOUT_MS = 15_000;
// مهلة التحديث اليدوي: 5 ثوانٍ كحد أقصى لمنع تعليق زر التحديث في حالة "لود" عند بطء الشبكة
const MANUAL_LESSONS_TIMEOUT_MS = 5_000;
// مهلة السماح: أقصى انتظار للخادم قبل عرض النسخة المحلية مع متابعة الجلب في الخلفية.
const CLOUD_GRACE_MS = 6_000;
// إعادة المحاولة التلقائية عند فشل الجلب السحابي الأولي (شبكة بطيئة أو تهيئة Firestore باردة).
// تُنهي رسالة "تعذر تحديث المسائل" التي كانت تبقى حتى التحديث اليدوي رغم أن الشبكة سليمة.
const CLOUD_RETRY_BASE_MS = 3_000;
const CLOUD_RETRY_MAX_MS = 30_000;

/**
 * hook مسؤول عن تحميل بيانات المحتوى (المسائل والمسرد)
 * من الداتا المحلية أولاً، ثم دمج بيانات السحابة عند توفرها
 */
export function useAppData({ isOffline, deferCloud = false }: { isOffline: boolean; deferCloud?: boolean }) {
  // آخر نسخة نزلت من السحابة (تُقرأ مرة واحدة عند الإقلاع قبل أي رسم) —
  // هي الأحدث من اللقطة المضمّنة في البناء، خصوصًا بعد إضافة مسائل جديدة.
  const [cachedAtBoot] = useState<Lesson[]>(() => readCachedLessons() ?? []);
  const [rawLessons, setRawLessons] = useState<Lesson[]>(cachedAtBoot);
  // مرجع لأحدث مجموعة معروضة — يمنع استبدال نسخة أحدث (من السحابة) بنسخة كاش أقدم.
  const rawLessonsRef = useRef<Lesson[]>(cachedAtBoot);
  useEffect(() => { rawLessonsRef.current = rawLessons; }, [rawLessons]);
  const [glossary, setGlossary] = useState<GlossaryMap>({});
  const [cloudStatus, setCloudStatus] = useState(isFirebaseConfigured ? 'syncing' : 'local');
  // على الإنترنت ننتظر جواب الخادم (نجاحًا أو فشلًا) ثم نستخدم المحلي عند الحاجة.
  // دون اتصال نفتح فور اكتمال النسخة المحلية من المسائل.
  const [cloudLessonsLoaded, setCloudLessonsLoaded] = useState(false);
  const [cloudAttemptDone, setCloudAttemptDone] = useState(!isFirebaseConfigured);
  // عدّاد إعادة المحاولة التلقائية — يزيد عند فشل الجلب فيُعيد الأثر المحاولة بتراجع أسّي.
  const [cloudRetryNonce, setCloudRetryNonce] = useState(0);
  // انقضت مهلة السماح لانتظار الخادم — بعدها نفتح بالنسخة المحلية ولا نُبقي المستخدم
  // عالقًا على شاشة البداية حتى تنتهي مهلة الخادم الطويلة (تهيئة Firestore باردة على الفون).
  const [cloudGraceElapsed, setCloudGraceElapsed] = useState(false);
  const cloudRetryRef = useRef(0);
  // لرصد لحظة عودة الاتصال: عندها نحاول فورًا بلا انتظار تراجع أسّي قد يبلغ 30 ثانية.
  const wasOfflineRef = useRef(isOffline);
  // إعادة التحميل = إعادة فتح مستمع المسائل. العدّاد يُغيّر هوية الأثر فيُعاد الاشتراك،
  // والوعد المعلّق يُحسم بأول لقطة خادمية مؤكدة (أو بمهلة) بدل قراءة لقطية منفصلة.
  const [listenerRevision, setListenerRevision] = useState(0);
  const pendingReloadRef = useRef<{
    resolve: (ok: boolean) => void;
    timer: ReturnType<typeof setTimeout>;
    promise: Promise<boolean>;
    manual: boolean;
    /** أُلغي لصالح طلب يدوي أحدث: لا يُنفّذ آثار فشل عند حسمه */
    superseded: boolean;
  } | null>(null);
  const settlePendingReload = (ok: boolean): void => {
    const pending = pendingReloadRef.current;
    if (!pending) return;
    pendingReloadRef.current = null;
    clearTimeout(pending.timer);
    pending.resolve(ok);
  };
  // تنظيف الوعد المعلّق عند إزالة المكوّن حتى لا يبقى مؤقت يعمل بلا مستهلك
  useEffect(() => () => { if (pendingReloadRef.current) settlePendingReload(false); }, []);
  // البوابة تُفتح عند: وصول محتوى (سحابة/كاش)، أو انتهاء محاولة السحابة، أو انقضاء مهلة
  // السماح، أو انقطاع الاتصال. لا يوجد ما يُنتظر من حزمة مضمّنة، فلا داعي لتعليق الشاشة.
  const hasLocalContent = rawLessons.length > 0;
  // ⚠️ deferCloud (صفحة الهيرو): لا محتوى مطلوبًا قبل مغادرتها، فلا يجوز أن يبقى المحتوى
  // «غير جاهز» وإلا بقيت شاشة البداية ظاهرة إلى الأبد فوق الهيرو — طبقة z-index عالية
  // تحجب كل النقرات (حتى زر «تصفّح أبواب الفقه»). تأجيل الاشتراك لا يعني تعليق الواجهة.
  const contentReady = deferCloud || cloudLessonsLoaded || hasLocalContent || cloudAttemptDone || cloudGraceElapsed || isOffline;

  // ترتيب المسائل حسب الكتاب → الباب → الترتيب الأبجدي
  const lessons = useMemo(() => {
    const ordinals = [
      { w: 'العشرون', v: 20 },
      { w: 'الحادية عشرة', v: 11 }, { w: 'الثانية عشرة', v: 12 }, { w: 'الثالثة عشرة', v: 13 }, { w: 'الرابعة عشرة', v: 14 }, { w: 'الخامسة عشرة', v: 15 },
      { w: 'السادسة عشرة', v: 16 }, { w: 'السابعة عشرة', v: 17 }, { w: 'الثامنة عشرة', v: 18 }, { w: 'التاسعة عشرة', v: 19 },
      { w: 'الحادي عشر', v: 11 }, { w: 'الثاني عشر', v: 12 }, { w: 'الثالث عشر', v: 13 }, { w: 'الرابع عشر', v: 14 }, { w: 'الخامس عشر', v: 15 },
      { w: 'السادس عشر', v: 16 }, { w: 'السابع عشر', v: 17 }, { w: 'الثامن عشر', v: 18 }, { w: 'التاسع عشر', v: 19 },
      { w: 'الأولى', v: 1 }, { w: 'الثانية', v: 2 }, { w: 'الثالثة', v: 3 }, { w: 'الرابعة', v: 4 }, { w: 'الخامسة', v: 5 },
      { w: 'السادسة', v: 6 }, { w: 'السابعة', v: 7 }, { w: 'الثامنة', v: 8 }, { w: 'التاسعة', v: 9 }, { w: 'العاشرة', v: 10 },
      { w: 'الأول', v: 1 }, { w: 'الثاني', v: 2 }, { w: 'الثالث', v: 3 }, { w: 'الرابع', v: 4 }, { w: 'الخامس', v: 5 },
      { w: 'السادس', v: 6 }, { w: 'السابع', v: 7 }, { w: 'الثامن', v: 8 }, { w: 'التاسع', v: 9 }, { w: 'العاشر', v: 10 }
    ];

    const normalizeText = (text: string | undefined): string => {
      if (!text) return '';
      return text.replace(/[أإآا]/g, 'ا').replace(/[يى]/g, 'ي').replace(/ة/g, 'ه');
    };

    const getOrdinalVal = (text: string | undefined): number => {
      if (!text) return 999;
      const normalizedText = normalizeText(text);
      for (const o of ordinals) {
        if (normalizedText.includes(normalizeText(o.w))) return o.v;
      }
      return 999;
    };

    return rawLessons.map((l) => (l.chapterName ? { ...l, chapterName: normalizeChapterName(l.chapterName) } : l)).sort((a, b) => {
      const bNameA = (a.bookName || '').trim();
      const bNameB = (b.bookName || '').trim();
      const bookA = BOOKS_LIST.indexOf(bNameA) === -1 ? 999 : BOOKS_LIST.indexOf(bNameA);
      const bookB = BOOKS_LIST.indexOf(bNameB) === -1 ? 999 : BOOKS_LIST.indexOf(bNameB);
      if (bookA !== bookB) return bookA - bookB;
      const chA = getOrdinalVal(a.chapterName);
      const chB = getOrdinalVal(b.chapterName);
      if (chA !== chB) return chA - chB;
      const issueA = getOrdinalVal(a.title);
      const issueB = getOrdinalVal(b.title);
      if (issueA !== issueB) return issueA - issueB;
      const numA = Number(a.id);
      const numB = Number(b.id);
      if (Number.isFinite(numA) && Number.isFinite(numB)) {
        return numA - numB;
      }
      return String(a.id ?? '').localeCompare(String(b.id ?? ''), undefined, { numeric: true });
    });
  }, [rawLessons]);

  // اعتماد نسخة محلية (كاش) فقط إن كانت لا تقل عن المعروض حاليًا — لا نتراجع لنسخة أقدم.
  const applyCachedLessons = useCallback((cached: Lesson[]): void => {
    if (cached.length === 0 || cached.length < rawLessonsRef.current.length) return;
    rawLessonsRef.current = cached;
    setRawLessons(cached);
    writeCachedLessons(cached);
  }, []);

  // المسرد: قراءة منفصلة (لا مستمع له). تُؤجَّل حتى تصل أول لقطة خادمية من مستمع
  // المسائل — القراءة اللحظية كأول عملية على اتصال بارد تُطلق عطل Firestore الداخلي
  // المعروف (ca9/b815) وتُعطّل العميل كله. مستمع المسائل هو من يُدفّئ الاتصال أولًا.
  const glossaryFetchedRef = useRef(false);
  const reloadGlossary = useCallback(async (): Promise<GlossaryMap | null> => {
    if (!isFirebaseConfigured) return null;
    try {
      const cloudGlossary = await fetchGlossary();
      if (cloudGlossary && Object.keys(cloudGlossary).length > 0) {
        setGlossary(cloudGlossary);
        return cloudGlossary;
      }
    } catch (err) {
      logError('appData.reloadGlossary', err);
    }
    return null;
  }, []);

  const loadGlossaryOnce = useCallback(() => {
    if (glossaryFetchedRef.current) return;
    glossaryFetchedRef.current = true;
    void reloadGlossary();
  }, [reloadGlossary]);

  // شبكة أمان: لو لم تصل أي لقطة خادمية (سحابة محجوبة/بطيئة) نجلب المسرد بعد مدة
  // بدل تركه بلا تحميل للأبد.
  useEffect(() => {
    if (cloudLessonsLoaded) return undefined;
    const t = setTimeout(loadGlossaryOnce, 8_000);
    return () => clearTimeout(t);
  }, [cloudLessonsLoaded, loadGlossaryOnce]);

  // مستمع دائم على المسائل يبدأ قبل أي قراءة لقطية.
  // يُدفئ اتصال Firestore ويمنع عطل ca9/b815 المعروف (قراءة عابرة كأول عملية على اتصال بارد)،
  // ويعطي المحتوى تحديثًا حيًا عند تعديله من الإدارة بلا حاجة لإعادة تحميل.
  //
  // ⚠️ هذا المستمع هو المصدر الوحيد لبيانات المسائل. تعددّه مع قراءة لقطية على نفس
  // الاستعلام (getDocsFromServer) كان يرمي «Target ID already exists» ويُفشل التحديث
  // اليدوي — لذلك «إعادة التحميل» تُعيد فتح هذا المستمع بدل قراءة منفصلة.
  useEffect(() => {
    if (!isFirebaseConfigured || deferCloud) return undefined;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    void subscribeToLessons(
      (cloudLessons, fromCache) => {
        if (cancelled) return;
        if (fromCache) {
          // لقطة كاش فقط: اعرضها إن كانت أحدث، ولا تُعلن نجاح السحابة بعد.
          if (cloudLessons.length > 0) applyCachedLessons(cloudLessons);
          return;
        }
        if (cloudLessons.length > 0) {
          rawLessonsRef.current = cloudLessons;
          setRawLessons(cloudLessons);
          writeCachedLessons(cloudLessons);
        }
        setCloudLessonsLoaded(true);
        setCloudStatus('synced');
        setCloudAttemptDone(true);
        cloudRetryRef.current = 0;
        // إعادة تحميل يدوية/تلقائية معلّقة: لقطة الخادم المؤكدة هي إشارة النجاح
        settlePendingReload(true);
        loadGlossaryOnce();
      },
      (error) => {
        if (cancelled) return;
        logError('appData.lessonsListener', error);
        settlePendingReload(false);
      },
    )
      .then((unsub) => {
        if (cancelled) unsub();
        else unsubscribe = unsub;
      })
      .catch((error) => {
        if (!cancelled) {
          logError('appData.lessonsListener', error);
          settlePendingReload(false);
        }
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
    // settlePendingReload ثابت الهوية (useRef داخلي) فلا يُعاد الاشتراك بسببه
  }, [applyCachedLessons, loadGlossaryOnce, listenerRevision, deferCloud]);

  // جلب/تحديث البيانات من السحابة.
  // لا نقرأ من الخادم قراءةً لقطية منفصلة (getDocsFromServer) لأن المستمع الدائم يملك
  // نفس هدف Firestore؛ اجتماعهما كان يرمي «Target ID already exists» ويُفشل التحديث.
  // بدلًا من ذلك: نُعيد فتح المستمع ونعتبر أول لقطة خادمية مؤكدة = نجاح.
  // فتح المستمع = طلب لقطة خادمية جديدة.
  // لا نستدعي enableNetwork هنا: كان يُستدعى عند كل إعادة تحميل بلا disableNetwork بينها،
  // وهو ما يفسد pendingResponses في SDK (ca9) ثم يقتل الطابور كله (b815) — عطل الإنتاج.
  // نداء واحد مشروع فقط عند العودة من انقطاع حقيقي، تديره enableFirestoreNetwork نفسها.
  const reloadFromCloud = useCallback(async (manual = false): Promise<boolean> => {
    if (!isFirebaseConfigured) return false;
    const existing = pendingReloadRef.current;
    if (existing) {
      // طلبان من نفس النوع (نقرتان أو إعادة اتصال متزامنة): شارك نفس الوعد
      // بدل فتح مستمع جديد أو ترك أحد النداءين معلّقًا للأبد.
      if (!manual || existing.manual) return existing.promise;
      // طلب يدوي أثناء انتظار تلقائي: ألغِ التلقائي بصمت وابدأ بمعنى يدوي
      // (مهلة أقصر وحالة فشل صريحة) دون أن تُنفّذ الدعوة الملغاة آثار فشل.
      existing.superseded = true;
      settlePendingReload(false);
    }
    if (manual) {
      cloudRetryRef.current = 0;
      setCloudStatus('syncing');
      setCloudAttemptDone(false);
      void enableFirestoreNetwork();
    }
    let resolvePending!: (ok: boolean) => void;
    const promise = new Promise<boolean>((resolve) => { resolvePending = resolve; });
    const timeoutMs = manual ? MANUAL_LESSONS_TIMEOUT_MS : CLOUD_LESSONS_TIMEOUT_MS;
    const timer = setTimeout(() => settlePendingReload(false), timeoutMs);
    const request = { resolve: resolvePending, timer, promise, manual, superseded: false };
    pendingReloadRef.current = request;
    // إعادة فتح المستمع = طلب لقطة خادمية جديدة
    setListenerRevision((revision) => revision + 1);
    const succeeded = await promise;
    // الطلب الملغى لصالح طلب يدوي أحدث لا يلمس الحالة ولا يعدّل عدّاد الفشل
    if (request.superseded) return false;

    if (manual) {
      void reloadGlossary();
    }

    setCloudAttemptDone(true);
    cloudRetryRef.current = succeeded ? 0 : cloudRetryRef.current + 1;
    if (!succeeded) {
      let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        const cached = await Promise.race([
          fetchLessons(),
          new Promise<Lesson[]>((resolve) => {
            fallbackTimer = setTimeout(() => resolve([]), MANUAL_LESSONS_TIMEOUT_MS);
          }),
        ]);
        applyCachedLessons(cached);
      } catch { /* إبقاء المحتوى المتاح أو حالة الخطأ القابلة لإعادة المحاولة */ }
      finally { clearTimeout(fallbackTimer); }
      const attempts = cloudRetryRef.current;
      setCloudStatus((prev) => (manual || attempts >= 3 ? 'offline' : (prev === 'synced' ? prev : 'syncing')));
      if (attempts === 1) {
        logError('appData.reloadFromCloud', new Error('لم تصل لقطة خادمية من مستمع المسائل'), { attempt: attempts });
      }
      setCloudRetryNonce((n) => n + 1);
    }
    return succeeded;
  }, [applyCachedLessons, reloadGlossary]);

  // تحميل البيانات من السحابة مؤجّلاً بحيث لا ينافس أول رسم للشاشة
  // (يُجدول بعد ~0.6 ثانية — بعد اكتمال أول رسم عادةً — ويُعاد عند تغيّر حالة الاتصال)
  useEffect(() => {
    if (deferCloud) return undefined;
    const comingOnline = wasOfflineRef.current && !isOffline;
    wasOfflineRef.current = isOffline;
    // عاد الاتصال: صفّر التراجع وحاول فورًا حتى لا يبقى المستخدم على رسالة "تعذر".
    if (comingOnline) {
      cloudRetryRef.current = 0;
      setCloudStatus(isFirebaseConfigured ? 'syncing' : 'local');
      // إعادة تشغيل القنوات مشروعة الآن: مررنا بانقطاع معلن، فـ enableNetwork لن يتكرر
      // بلا disableNetwork قبله (وهو ما كان يقتل طابور العميل).
      void disableFirestoreNetwork().then(() => enableFirestoreNetwork());
    }
    // بلا اتصال: الحالة الأولية 'syncing' كانت تعلق للأبد — نعلنها بصراحة
    // مزامنة مقصودة مع حالة خارجية (الاتصال) لا بديل تفاعلي لها
    if (isOffline) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCloudStatus(isFirebaseConfigured ? 'offline' : 'local');
      // بلا إنترنت: اقرأ كاش Firestore (IndexedDB) مباشرةً — قد يحمل مسائل أُضيفت
      // بعد بناء النسخة المضمّنة، فلا نكتفي باللقطة القديمة.
      let cancelled = false;
      void (async () => {
        try {
          const cached = await fetchLessons();
          if (!cancelled) applyCachedLessons(cached);
        } catch { /* تجاهل — النسخة المحلية المتاحة تكفي */ }
      })();
      return () => { cancelled = true; };
    }
    // إن سبق نجاح الجلب السحابي، لا نعيد جلب المحتوى كاملًا عند كل عودة أونلاين
    // (المحتوى العام نادر التغيّر؛ التحديث اليدوي متاح عبر reloadFromCloud)
    if (cloudLessonsLoaded) {
      // عادت الشبكة، لكن المحتوى محمّل بالفعل؛ لا نزعم تنفيذ تنزيل جديد عند كل عودة اتصال.
      // حالة التحديث اليدوي تظل مستقلة في زر الإعدادات.
      setCloudStatus((previous) => previous === 'synced' ? previous : 'available');
      return;
    }
    // طالما الجهاز online، اجعل البوابة تنتظر نتيجة محاولة الخادم قبل عرض المحلي.
    // في حال فشل الطلب، reloadFromCloud يحسم المحاولة ويُفتح المحلي الكامل.
    // لا نُغلق بوابة المحتوى عند إعادة المحاولة في الخلفية (nonce>0) وإلا عادت شاشة البداية.
    if (cloudRetryNonce === 0) setCloudAttemptDone(false);
    // تراجع أسّي بين المحاولات: 3s ثم 6s ثم 12s ... بحد أقصى 30s — يمنع إغراق الشبكة
    // ويعالج تهيئة Firestore الباردة أو الشبكة البطيئة تلقائيًا بلا تدخل يدوي.
    const delay = comingOnline
      ? 0
      : cloudRetryNonce === 0
        ? 600
        : Math.min(CLOUD_RETRY_BASE_MS * 2 ** (cloudRetryNonce - 1), CLOUD_RETRY_MAX_MS);
    const t = setTimeout(() => { void reloadFromCloud(); }, delay);
    return () => clearTimeout(t);
  }, [isOffline, reloadFromCloud, cloudLessonsLoaded, cloudRetryNonce, applyCachedLessons, deferCloud]);

  // مهلة السماح: بعدها نفتح التطبيق بالنسخة المحلية حتى لو تأخر الخادم (فيتابع في الخلفية).
  // هذا يمنع بقاء المستخدم على شاشة البداية 15 ثانية ثم رؤية رسالة "تعذر" لمجرد بطء البداية.
  useEffect(() => {
    if (isOffline || cloudLessonsLoaded || deferCloud) return undefined;
    const t = setTimeout(() => setCloudGraceElapsed(true), CLOUD_GRACE_MS);
    return () => clearTimeout(t);
  }, [isOffline, cloudLessonsLoaded, deferCloud]);

  // تحميل المسرد المحلي (نسخة احتياطية) ديناميكيًا.
  // ملاحظة مهمة: لقطة المسائل المضمّنة (src/data/lessons.ts) **لا تُحمَّل وقت التشغيل**:
  // كانت نسخة ثابتة (16 مسألة) تُعرض صامتة كأنها الكتاب كله عند فشل السحابة — وهذا خطأ
  // محتوى لا خطأ عرض. المحتوى الآن: السحابة، وإلا الكاش المحلي، وإلا حالة «لا يوجد محتوى»
  // صريحة مع إعادة محاولة. اللقطة تبقى مدخلًا لسكربت SEO ومقارنةً في لوحة الإدارة فقط.
  useEffect(() => {
    let cancelled = false;
    void import('../data/glossary')
      .then((gmod) => {
        if (!cancelled) setGlossary((prev) => ({ ...(gmod.glossaryData || {}), ...prev }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // مصدر المحتوى المعروض — قرار واحد صريح (سحابة / كاش / فارغ)
  const contentSource = useMemo(
    () => resolveContentSource({ cloudLoaded: cloudLessonsLoaded, cachedCount: rawLessons.length }),
    [cloudLessonsLoaded, rawLessons.length],
  );

  // تحديث أو إدراج مسألة محلياً فوراً (Optimistic UI) لمنع أي تأخير في العرض بلوحة الإدارة
  const upsertLessonLocally = useCallback((lesson: Lesson): void => {
    setRawLessons((prev) => {
      const idx = prev.findIndex((l) => String(l.id) === String(lesson.id));
      let next: Lesson[];
      if (idx >= 0) {
        next = [...prev];
        next[idx] = { ...next[idx], ...lesson };
      } else {
        next = [...prev, lesson];
      }
      rawLessonsRef.current = next;
      writeCachedLessons(next);
      return next;
    });
  }, []);

  const deleteLessonLocally = useCallback((lessonId: string | number): void => {
    setRawLessons((prev) => {
      const next = prev.filter((l) => String(l.id) !== String(lessonId) && String(l._docId) !== String(lessonId));
      rawLessonsRef.current = next;
      writeCachedLessons(next);
      return next;
    });
  }, []);

  return { lessons, glossary, cloudStatus, setCloudStatus, reloadFromCloud, reloadGlossary, cloudLessonsLoaded, contentReady, contentSource, upsertLessonLocally, deleteLessonLocally };
}
