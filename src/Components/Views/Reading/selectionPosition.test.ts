import { describe, it, expect } from 'vitest';
import { computeBubblePosition, POPUP_HEIGHT, POPUP_WIDTH_DESKTOP, POPUP_WIDTH_MOBILE } from './selectionPosition';

const rect = (top: number, bottom: number, left: number, width: number) => ({ top, bottom, left, width });

describe('computeBubblePosition — أفقيًا', () => {
  it('يوسّط البوب-أب على مركز التحديد', () => {
    const pos = computeBubblePosition({
      rect: rect(300, 320, 400, 100), screenW: 1200, screenH: 900, isMobile: false,
    });
    expect(pos.x).toBe(450);
  });

  it('يقيّد البوب-أب عن الحافة اليمنى', () => {
    const pos = computeBubblePosition({
      rect: rect(300, 320, 1150, 100), screenW: 1200, screenH: 900, isMobile: false,
    });
    const maxX = 1200 - POPUP_WIDTH_DESKTOP / 2 - 14;
    expect(pos.x).toBe(maxX);
  });

  it('يقيّد البوب-أب عن الحافة اليسرى', () => {
    const pos = computeBubblePosition({
      rect: rect(300, 320, 0, 4), screenW: 1200, screenH: 900, isMobile: false,
    });
    expect(pos.x).toBe(POPUP_WIDTH_DESKTOP / 2 + 14);
  });

  it('يستخدم عرضًا أصغر على الهواتف', () => {
    const pos = computeBubblePosition({
      rect: rect(300, 320, 0, 4), screenW: 375, screenH: 800, isMobile: true,
    });
    expect(pos.x).toBe(POPUP_WIDTH_MOBILE / 2 + 14);
  });
});

describe('computeBubblePosition — رأسيًا', () => {
  it('على الشاشات الكبيرة يفضّل الأعلى إذا اتسع', () => {
    const pos = computeBubblePosition({
      rect: rect(300, 320, 400, 100), screenW: 1200, screenH: 900, isMobile: false,
    });
    expect(pos.below).toBe(false);
    expect(pos.y).toBe(300 - POPUP_HEIGHT - 8);
  });

  it('على الشاشات الكبيرة ينزل للأسفل إن ضاق الأعلى', () => {
    const pos = computeBubblePosition({
      rect: rect(10, 30, 400, 100), screenW: 1200, screenH: 900, isMobile: false,
    });
    expect(pos.below).toBe(true);
    // يبدأ من أسفل التحديد لكنه يُقيَّد بالحد الأدنى (الترويسة)
    expect(pos.y).toBe(54);
  });

  it('على الهواتف يفضّل الأسفل إذا اتسع فوق الشريط السفلي', () => {
    const pos = computeBubblePosition({
      rect: rect(200, 220, 100, 100), screenW: 375, screenH: 800, isMobile: true,
    });
    expect(pos.below).toBe(true);
    expect(pos.y).toBe(228);
  });

  it('يقيّد رأسيًا ضمن الحد الأدنى (الترويسة)', () => {
    const pos = computeBubblePosition({
      rect: rect(0, 2, 100, 100), screenW: 1200, screenH: 900, isMobile: false,
    });
    expect(pos.y).toBe(54);
  });

  it('لا يتجاوز الحد الأقصى أعلى شريط التنقل السفلي', () => {
    const pos = computeBubblePosition({
      rect: rect(880, 900, 100, 100), screenW: 1200, screenH: 900, isMobile: false,
    });
    const maxAllowedY = Math.max(54, 900 - 24 - POPUP_HEIGHT);
    expect(pos.y).toBeLessThanOrEqual(maxAllowedY);
  });
});
