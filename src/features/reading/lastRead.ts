// آخر موضع قراءة: المسألة ورقم الفقرة داخل المتن. على الجهاز فقط، بلا أي كتابة سحابية.
import { safeGet, safeParse, safeRemove, safeSet } from '../../utils/safeStorage';

export interface LastRead {
  lessonId: string;
  /** يُحفظ مع الموضع لأن الصفحة الرئيسية تُعرض قبل وصول المسائل */
  title: string;
  paragraph: number;
  at: number;
}

type Owner = string | null;

// مفتاح الحساب يحمل معرّفه: لا يراه حساب آخر، ويمسحه حذف الحساب (clearLocalAccount)
const storageKey = (owner: Owner): string => `last_read_v1_${owner ?? 'guest'}`;

function read(owner: Owner): LastRead | null {
  const value = safeParse<Partial<LastRead>>(safeGet(storageKey(owner)), {});
  const { lessonId, title, paragraph, at } = value;
  if (typeof lessonId !== 'string' || !/^\d+$/.test(lessonId) || !Number.isInteger(paragraph) || paragraph! < 0) return null;
  return { lessonId, title: String(title ?? ''), paragraph: paragraph!, at: Number(at) || 0 };
}

/** ما قرأه الزائر يرافقه إلى حسابه إن كان الأحدث، كبقية مكتبته */
export function loadLastRead(owner: Owner): LastRead | null {
  const own = read(owner);
  const guest = owner === null ? null : read(null);
  return guest && guest.at > (own?.at ?? 0) ? guest : own;
}

export function saveLastRead(owner: Owner, value: LastRead): void {
  if (safeSet(storageKey(owner), JSON.stringify(value)) && owner !== null) safeRemove(storageKey(null));
}

// طلب «أكمل القراءة» ينتظر هنا حتى تُفتح شاشة المسألة، فلا يمر عبر الموجّه ولا الرابط
let pendingResume: { lessonId: string; paragraph: number } | null = null;

export function requestResume(lessonId: string, paragraph: number): void {
  pendingResume = { lessonId, paragraph };
}

/** رقم الفقرة المطلوبة لهذه المسألة، مرة واحدة. فتح مسألة أخرى يلغي الطلب */
export function takeResume(lessonId: string): number | null {
  const request = pendingResume;
  pendingResume = null;
  return request?.lessonId === lessonId ? request.paragraph : null;
}
