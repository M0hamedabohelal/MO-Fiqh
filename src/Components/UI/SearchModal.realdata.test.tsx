// @vitest-environment jsdom
// البحث على المسائل الحقيقية (data/content/lessons.json) عبر النافذة نفسها لا عبر دالة معزولة:
// الأرقام العربية-الهندية، وترتيب الأسئلة المكتوبة بلغة الناس.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react';
import SearchModal from './SearchModal';
import { lessonsData } from '../../data/lessons';

const titleToId = new Map(lessonsData.map((l) => [l.title, Number(l.id)]));

function search(query: string): number[] {
  cleanup();
  render(<SearchModal isOpen onClose={vi.fn()} data={lessonsData} onSelect={vi.fn()} />);
  fireEvent.change(screen.getByPlaceholderText(/عنوان، نص، رقم المسألة/), { target: { value: query } });
  act(() => { vi.advanceTimersByTime(200); });
  return [...document.querySelectorAll('button.list-btn h6')].map((h) => titleToId.get(h.textContent ?? '') ?? -1);
}

const idsOnPage = (page: string) => lessonsData.filter((l) => String(l.pageNumber).trim() === page).map((l) => Number(l.id));

describe('البحث على البيانات الحقيقية', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('العناوين فريدة حتى يكون التحقق بالمعرّف صادقًا', () => {
    expect(titleToId.size).toBe(lessonsData.length);
  });

  describe('الأرقام', () => {
    it.each([['٢٠', '20'], ['۲۰', '20'], ['٦٢', '62'], ['٥', '5'], ['ص ٦٢', 'ص 62'], ['صفحة ٢٠', 'صفحة 20']])(
      '«%s» تعطي نتائج «%s» نفسها وبالترتيب نفسه',
      (arabicIndic, latin) => {
        const expected = search(latin);
        expect(expected.length).toBeGreaterThan(0);
        expect(search(arabicIndic)).toEqual(expected);
      },
    );

    it('«٢٠» تجد مسألة صفحة 20 ومسألة رقم 20 في المقدمة', () => {
      expect(idsOnPage('20')).toEqual([1]);
      expect(search('٢٠').slice(0, 2)).toEqual([20, 1]);
    });

    it('«ص ٦٢» تبدأ بكل مسائل صفحة 62', () => {
      const onPage = idsOnPage('62');
      expect(onPage).toEqual([54, 55, 56]);
      expect(search('ص ٦٢').slice(0, 3)).toEqual(onPage);
    });
  });

  describe('الأسئلة الطبيعية', () => {
    it.each([
      ['متى يبدأ وقت العصر', 63],
      ['متى يبدأ وقت العصر؟', 63],
      ['متى يبدأ وقت الظهر', 62],
      ['متى يبدأ وقت المغرب', 64],
      ['متى ينتهي وقت العشاء', 65],
      ['متى ينتهي وقت الفجر', 66],
      ['ما حكم تارك الصلاة', 79],
      ['ما هي نواقض الوضوء', 26],
      ['ما هي سنن الوضوء', 25],
      ['كيفية التيمم', 43],
      ['ما هي شروط الصلاة', 69],
      ['ما هي أركان الصلاة', 70],
      ['ما هي مبطلات الصلاة', 75],
      ['متى يجب سجود السهو', 87],
    ])('«%s» تضع المسألة %i أولًا', (question, lessonId) => {
      expect(search(question)[0]).toBe(lessonId);
    });
  });

  // مسألتان تحملان الجواب: «مدته» (32) و«ابتداء مدة المسح» (34)
  it('«كم مدة المسح على الخفين» تبدأ بمسألتي المدة', () => {
    expect(search('كم مدة المسح على الخفين').slice(0, 2).sort()).toEqual([32, 34]);
  });

  // سلوك قائم لا يتغير: الكلمة الواحدة والخطأ الإملائي الشائع
  it.each([
    ['الطهارة', [1, 2, 5]],
    ['الطهاره', [1, 2, 5]],
    ['القبلة', [12, 69, 76]],
    ['التيمم', [40, 41, 43]],
    ['الوضو', [28, 27, 24]],
  ])('البحث بكلمة واحدة «%s» يحافظ على ترتيبه', (word, top) => {
    expect(search(word).slice(0, 3)).toEqual(top);
  });
});
