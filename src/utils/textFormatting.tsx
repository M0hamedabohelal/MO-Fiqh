import React from 'react';
import type { ReactNode } from 'react';
import { FiLink } from 'react-icons/fi';

// كلمات دالة على النص الحديثي داخل الأقواس العادية ( ... )
const HADITH_KEYWORDS = /(ﷺ|رسول الله|النبي|قال|طهور|نجس|الطوافين|الطوافات|قلتين|الخبث|إذا بلغ الماء|لا تشربوا|آنية الذهب|آنية الفضة|صحافها|الدنيا ولكم في الآخرة|الذي يشرب|يجرجر|نار جهنم|لا تأكلوا فيها|فاغسلوها|ثم كلوا فيها|قدح رسول الله|سلسلة من فضة|أيما إهاب|دبغ فقد|هلا أخذوا إهابها|فدبغوه|فانتفعوا به|إنما حرم أكلها|إنما حُرِّم أكلها|بني الإسلام|العمرة إلى العمرة|الحج المبرور|من حج لله|لم يرفث|قد فرض الله عليكم الحج|لو قلت|تعجلوا إلى الحج|من استطاع الحج|فليمت إن شاء|رفع القلم|نعم ولك أجر|أيما صبي حج|أيما عبد حج|لا يحل لامرأة|انطلق فحج|حج عن نفسك|حج عن شبرمة|عليهن جهاد|الحج والعمرة|حج عن أبيك|واعتمر|وقّت رسول الله|ذا الحليفة|الجحفة|قرن المنازل|يلملم|هن لهن|من حيث أنشأ)/;

// كاشف النص الحديثي: يبدأ بـ « أو قوس يحوي كلمة دالة
export const isHadithText = (part: string): boolean => {
  const trimmed = part.trim();
  if (trimmed.startsWith('«')) return true;
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return HADITH_KEYWORDS.test(trimmed);
  }
  return false;
};

/**
 * توحيد صياغة اسم الباب: إزالة المسافات الشاذة قبل علامات الترقيم (مثل " ، " أو " : ") وضبط المسافات البينية
 */
export const normalizeChapterName = (name: string | undefined | null): string => {
  if (!name) return '';
  return String(name)
    .replace(/\s+([،,.:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

// تظليل كلمة البحث بخلفية ذهبية
const highlightSearch = (plainText: string, searchQuery: string, baseKey: string | number): ReactNode => {
  if (!searchQuery || !searchQuery.trim()) {
    return <span key={baseKey}>{plainText}</span>;
  }
  const escapedQuery = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = plainText.split(new RegExp(`(${escapedQuery})`, 'gi'));
  return parts.map((part, i) =>
    part.toLowerCase() === searchQuery.toLowerCase()
      ? (
        <mark
          key={`${baseKey}-hl-${i}`}
          style={{
            backgroundColor: 'rgba(251, 220, 153, 0.75)',
            color: 'inherit',
            borderRadius: '3px',
            padding: '0 2px',
          }}
        >
          {part}
        </mark>
      )
      : <span key={`${baseKey}-s-${i}`}>{part}</span>
  );
};

// تقسيم النص إلى آيات { } / ﴿ ﴾ وأحاديث « » وأقواس ( ) وروابط إحالات وتظليل فسفوري
export const formatBrackets = (
  textChunk: string,
  searchQuery: string,
  renderPlainText?: (text: string, key: string | number) => ReactNode,
): ReactNode => {
  // تقسيم النص إلى آيات، أحاديث، عريض ** **، تنبيه !! !!، تظليل فسفوري * *، روابط [text](lesson:id)، وأقواس عادية
  // ملاحظة: ** قبل * حتى لا يلتبس العريض مع الفسفوري
  const parts = textChunk.split(/(\{[^}]+\}|﴿[^﴾]+﴾|«[^»]*(?:»|$)|\[[^\]]+\]\(lesson:[\w-]+\)|\([^)]*\)|\*\*[^*]+\*\*|\*[^*]+\*|!![^!]+!!)/g);
  
  return parts.map((part, index) => {
    // 1. الآيات القرآنية ({...} أو ﴿...﴾)
    if ((part.startsWith('﴿') && part.endsWith('﴾')) || (part.startsWith('{') && part.endsWith('}'))) {
      const cleanVerse = part.slice(1, -1).trim();
      return (
        <span key={index} className="quran-text" title="آية قرآنية كريمة">
          <span className="quran-bracket">﴿</span>
          <span className="quran-ayah">{cleanVerse}</span>
          <span className="quran-bracket">﴾</span>
        </span>
      );
    }
    
    // 2. العريض المميز ** **
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={index} className="bold-accent">{part.slice(2, -2)}</strong>;
    }

    // 2ب. التنبيه التحذيري !! !!
    if (part.startsWith('!!') && part.endsWith('!!') && part.length > 4) {
      return <span key={index} className="alert-inline">⚠ {part.slice(2, -2)}</span>;
    }

    // 2ج. الماركر الفسفوري
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <mark key={index} className="highlighter-marker">{part.slice(1, -1)}</mark>;
    }

    // 3. الإحالات الذكية
    const linkMatch = part.match(/^\[([^\]]+)\]\(lesson:([\w-]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={index}
          href={`#/lesson/${linkMatch[2]}`}
          className="cross-link"
          title="انتقل إلى هذه المسألة"
        >
          <FiLink className="cross-link-icon" /> {linkMatch[1]}
        </a>
      );
    }

    // 4. الأحاديث النبوية
    if (isHadithText(part)) {
      const trimmed = part.trim();
      let hadithContent = trimmed;
      if (trimmed.startsWith('«') && trimmed.endsWith('»')) {
        hadithContent = trimmed.slice(1, -1).trim();
      } else if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
        hadithContent = trimmed.slice(1, -1).trim();
      }
      return (
        <span key={index} className="hadith-text" title="حديث نبوي شريف">
          <span className="hadith-quote">«</span>
          <span className="hadith-body">{hadithContent}</span>
          <span className="hadith-quote">»</span>
        </span>
      );
    }
    
    // 4. النص العادي أو المصطلحات الفقهية
    if (renderPlainText) {
      return <span key={index}>{renderPlainText(part, index)}</span>;
    }
    return <React.Fragment key={index}>{highlightSearch(part, searchQuery, index)}</React.Fragment>;
  });
};
