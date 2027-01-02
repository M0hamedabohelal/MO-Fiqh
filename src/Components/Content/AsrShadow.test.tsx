// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AsrShadow from './AsrShadow';
import { lessonsData } from '../../data/lessons';

const slider = () => screen.getByRole('slider', { name: 'موضع الشمس' });
const drag = (angle: number) => fireEvent.input(slider(), { target: { value: String(angle) } });
const number = (part: string, attribute: string) => Number(document.querySelector(`[data-part="${part}"]`)!.getAttribute(attribute));
const scene = () => ({ sunX: number('sun', 'cx'), stickX: number('stick', 'x1'), stickLength: number('stick', 'y1') - number('stick', 'y2'), shadow: number('shadow', 'width') });

describe('ظل الشاخص', () => {
  afterEach(cleanup);

  it('يبدأ ساكنًا عند الزوال: الشمس فوق الشاخص وبلا ظل', () => {
    render(<AsrShadow still={false} />);
    const s = scene();
    expect(s.sunX).toBe(s.stickX);
    expect(s.shadow).toBe(0);
    expect(screen.getByRole('status').textContent).toContain('ميلها عن كبد السماء إلى جهة المغرب');
  });

  it('الظل يساوي الشاخص عند 45 درجة تمامًا، ويطول مع ميل الشمس في الجهة المقابلة لها', () => {
    render(<AsrShadow still={false} />);
    const lengths = [10, 30, 45, 60].map((angle) => { drag(angle); return scene(); });
    expect(lengths[2].shadow).toBeCloseTo(lengths[2].stickLength, 5);
    expect(lengths.map((s) => s.shadow)).toEqual([...lengths.map((s) => s.shadow)].sort((a, b) => a - b));
    for (const s of lengths) expect(s.sunX).toBeLessThan(s.stickX);
    expect(number('shadow', 'x')).toBe(scene().stickX);
  });

  it('وقت العصر يبدأ عند المساواة لا قبلها بدرجة', () => {
    render(<AsrShadow still={false} />);
    drag(44);
    expect(slider().getAttribute('aria-valuetext')).toContain('يبدأ وقت الظهر');
    drag(45);
    expect(slider().getAttribute('aria-valuetext')).toContain('يبدأ وقت العصر');
  });

  it('أزرار المراحل الأربع تنقل مباشرة', () => {
    render(<AsrShadow still={false} />);
    const names = ['الزوال', 'ظله مثله', 'الاصفرار', 'الغروب'];
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(names);
    for (const name of names) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(screen.getByRole('button', { name }).getAttribute('aria-pressed')).toBe('true');
    }
    expect(screen.getByRole('status').textContent).toContain('بغروب الشمس');
  });

  it('سحب الشمس لا يصل إلى إيماءة تقليب المسائل', () => {
    const onTouchStart = vi.fn();
    render(<div onTouchStart={onTouchStart}><AsrShadow still={false} /></div>);
    fireEvent.touchStart(slider(), { touches: [{ clientX: 10, clientY: 10 }] });
    expect(onTouchStart).not.toHaveBeenCalled();
  });

  it('مع تقليل الحركة: المراحل الأربع مرسومة ومشروحة كلها بلا شريط', () => {
    render(<AsrShadow still />);
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.getAllByRole('img')).toHaveLength(4);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('ميلها عن كبد السماء إلى جهة المغرب'),
      expect.stringContaining('ظل كل شيء مثله في الطول'),
      expect.stringContaining('اصفرار الشمس'),
      expect.stringContaining('بغروب الشمس، أي عند آخر الاصفرار'),
    ]);
  });

  it('العبارات المقتبسة موجودة في نص المسألتين وشرحهما', () => {
    const source = lessonsData.filter((l) => [62, 63].includes(Number(l.id))).map((l) => `${l.mainText} ${l.sheikhExplanation}`).join(' ');
    for (const phrase of [
      'بزوال الشمس، أي: ميلها عن كبد السماء إلى جهة المغرب',
      'يصير ظل كل شيء مثله في الطول',
      'اصفرار الشمس ويمتد إلى غروبها',
      'بغروب الشمس، أي عند آخر الاصفرار',
    ]) expect(source).toContain(phrase);
  });
});
