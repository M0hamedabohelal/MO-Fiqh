// ReadingProgressBar — شريط تقدم القراءة
// يتتبع موضع التمرير في صفحة القراءة ويعرض نسبة مئوية
// يعمل بشكل موحد على كل الشاشات (ديسكتوب/تابلت/موبايل): يحسب على عنصر التمرير الفعلي
// ويعيد الحساب عند أي تغيّر في حجم المحتوى (فتح "قراءة المزيد"، تحميل النصوص، تغيّر الشاشة)
import { useState, useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../utils/motion';

/**
 * يربط امتلاء الشريط بموضع التمرير داخل المتصفح نفسه (scroll-driven animation):
 * لا مستمع تمرير ولا إعادة رسم React مع كل إطار. يرجع null إن لم يدعمه المتصفح.
 * إن كان المحتوى أقصر من الشاشة يبقى الخط الزمني خاملًا فيظهر الشريط ممتلئًا، كالطريقة الاحتياطية.
 */
function bindToScroll(bar: HTMLElement | null): (() => void) | null {
  // غير معرّفة في أنواع TypeScript بعد
  const { ScrollTimeline } = window as unknown as {
    ScrollTimeline?: new (options: { source: Element | null; axis: 'block' }) => AnimationTimeline;
  };
  if (!ScrollTimeline || !bar?.animate) return null;
  const animation = bar.animate(
    { transform: ['scaleX(0)', 'scaleX(1)'] },
    { fill: 'both', timeline: new ScrollTimeline({ source: document.scrollingElement, axis: 'block' }) },
  );
  return () => animation.cancel();
}

const ReadingProgressBar = () => {
  // null = الشريط مربوط بالتمرير مباشرة ولا يحتاج قيمة محسوبة
  const [progress, setProgress] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const unbind = bindToScroll(barRef.current);
    if (unbind) return unbind;

    // نحدد عنصر التمرير الفعلي: document أو body أو أول حاوية قابلة للتمرير كبيرة
    const compute = () => {
      const sc = document.scrollingElement || document.documentElement;
      const scrollTop = window.scrollY || sc.scrollTop || 0;
      const scrollHeight = sc.scrollHeight - sc.clientHeight;
      let pct;
      if (scrollHeight <= 0) {
        // لا يوجد تمرير (محتوى أقصر من الشاشة) — تمت قراءة كل شيء
        pct = 100;
      } else {
        pct = Math.min(100, (scrollTop / scrollHeight) * 100);
      }
      setProgress(pct);
    };

    compute();
    // خنق تحديثات السكرول بإطار الرسم (حدث السكرول يطلق عشرات المرات للفريم الواحد)
    let raf = 0;
    const onScroll = (): void => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        compute();
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', compute);
    window.addEventListener('load', compute);

    // إعادة الحساب عند أي تغيّر في حجم المحتوى (توسيع/تحميل/خطوط) حتى لا يقف الشريط مبكرًا
    let ro: ResizeObserver | null = null;
    try {
      const target = document.body;
      ro = new ResizeObserver(() => compute());
      ro.observe(target);
    } catch {
      ro = null;
    }

    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', compute);
      window.removeEventListener('load', compute);
      if (ro) ro.disconnect();
    };
  }, []);

  return (
    <div
      style={{
        position: 'fixed',
        top: 0, left: 0, right: 0,
        height: '3px',
        zIndex: 'var(--z-progress)',
        backgroundColor: 'rgba(0,0,0,0.08)',
        pointerEvents: 'none',
      }}
    >
      <div
        ref={barRef}
        data-testid="reading-progress"
        style={{
          height: '100%',
          width: `${progress ?? 100}%`,
          transformOrigin: 'right', // الصفحة من اليمين لليسار
          background: 'linear-gradient(90deg, var(--primary-color) 0%, var(--accent-color) 100%)',
          transition: prefersReducedMotion() ? 'none' : 'width 0.1s linear',
          boxShadow: '0 0 8px rgba(251,220,153,0.6)',
          borderRadius: '0 2px 2px 0',
        }}
      />
    </div>
  );
};

export default ReadingProgressBar;
