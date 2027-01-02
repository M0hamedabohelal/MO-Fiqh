import { useEffect } from 'react';
import { prefersReducedMotion } from '../../utils/motion';
import { loadLastRead, saveLastRead, takeResume } from './lastRead';

const SAVE_DELAY_MS = 400;
const GAP = 16; // بين الشريط المثبت والفقرة

const toolbarBottom = (): number => (document.querySelector<HTMLElement>('.reading-header-toolbar')?.offsetHeight ?? 0) + GAP;
const paragraphs = (): HTMLElement[] => [...(document.querySelector('[data-reading-text]')?.children ?? [])] as HTMLElement[];

/** أول فقرة ظاهرة تحت الشريط المثبت. من تجاوز المتن إلى الشرح يُحسب عند آخر فقرة */
function visibleParagraph(): number | null {
  const list = paragraphs();
  if (list.length === 0) return null;
  const index = list.findIndex((el) => el.getBoundingClientRect().bottom > toolbarBottom() + GAP);
  return index === -1 ? list.length - 1 : index;
}

/** يمرّر إلى الفقرة، أو أقرب فقرة موجودة إن قصر النص، ويدل العين عليها مرة واحدة */
function goToParagraph(index: number): void {
  const list = paragraphs();
  const target = list[Math.min(index, list.length - 1)];
  if (!target || index === 0) return;

  // الموضع من التخطيط لا من الرسم: البطاقة تدخل بتصغير خفيف يزحزح getBoundingClientRect
  let top = 0;
  for (let el: HTMLElement | null = target; el; el = el.offsetParent as HTMLElement | null) top += el.offsetTop;
  window.scrollTo({ top: top - toolbarBottom(), behavior: 'instant' });

  if (prefersReducedMotion() || !target.animate) {
    target.style.boxShadow = '6px 0 0 var(--card-bg), 9px 0 0 var(--accent-color)';
    return;
  }
  const glow = 'color-mix(in srgb, var(--accent-color) 24%, transparent)';
  target.animate(
    [{ backgroundColor: glow }, { backgroundColor: glow, offset: 0.5 }, { backgroundColor: 'transparent' }],
    { duration: 1800, easing: 'ease-out' },
  );
}

interface UseLastReadOptions {
  owner: string | null;
  lessonId: string;
  title: string;
  /** false أثناء حركة الخروج: الصفحة تعود إلى أعلاها، وليس هذا موضع القارئ */
  isActive: boolean;
}

/** يسجل موضع القارئ أثناء القراءة، وينفذ «أكمل القراءة» إن طُلبت لهذه المسألة. */
export function useLastRead({ owner, lessonId, title, isActive }: UseLastReadOptions): void {
  useEffect(() => {
    if (!lessonId || !isActive) return undefined;
    const save = (paragraph: number): void => saveLastRead(owner, { lessonId, title, paragraph, at: Date.now() });
    const saved = loadLastRead(owner);
    save(saved?.lessonId === lessonId ? saved.paragraph : 0);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const saveVisible = (): void => {
      clearTimeout(timer);
      const paragraph = visibleParagraph();
      if (paragraph !== null) save(paragraph);
    };
    const onScroll = (): void => {
      clearTimeout(timer);
      timer = setTimeout(saveVisible, SAVE_DELAY_MS);
    };
    const onHide = (): void => { if (document.visibilityState === 'hidden') saveVisible(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [owner, lessonId, title, isActive]);

  // بعد الإطار الأول: التطبيق يعيد الصفحة إلى أعلاها عند فتح كل مسألة
  useEffect(() => {
    if (!lessonId || !isActive) return undefined;
    const frame = requestAnimationFrame(() => {
      const paragraph = takeResume(lessonId);
      if (paragraph !== null) goToParagraph(paragraph);
    });
    return () => cancelAnimationFrame(frame);
  }, [lessonId, isActive]);
}
