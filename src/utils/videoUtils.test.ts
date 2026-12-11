import { describe, it, expect } from 'vitest';
import { computeEffectiveEndTime, parseTime } from './videoUtils';

describe('parseTime', () => {
  it('يفكّ mm:ss وhh:mm:ss والثواني المجردة', () => {
    expect(parseTime('01:30')).toBe(90);
    expect(parseTime('1:02:03')).toBe(3723);
    expect(parseTime('120')).toBe(120);
  });

  it('يعيد صفرًا للمدخلات الفارغة أو غير الصالحة', () => {
    expect(parseTime(undefined)).toBe(0);
    expect(parseTime('')).toBe(0);
    expect(parseTime('abc')).toBe(0);
  });
});

describe('computeEffectiveEndTime', () => {
  it('يستعمل endTime الصريح متى وُجد', () => {
    const end = computeEffectiveEndTime(
      { endTime: '12:00', startTime: '10:00', videoUrl: 'v1' },
      { startTime: '11:00', videoUrl: 'v1' },
    );
    expect(end).toBe('12:00');
  });

  it('يستنتج نهاية المسألة من بداية التالية على نفس الفيديو', () => {
    const end = computeEffectiveEndTime(
      { startTime: '10:00', videoUrl: 'v1' },
      { startTime: '15:00', videoUrl: 'v1' },
    );
    expect(end).toBe('15:00');
  });

  it('لا يستنتج نهاية إن اختلف الفيديو بين المسألتين', () => {
    const end = computeEffectiveEndTime(
      { startTime: '10:00', videoUrl: 'v1' },
      { startTime: '15:00', videoUrl: 'v2' },
    );
    expect(end).toBeUndefined();
  });

  it('لا يستنتج نهاية إن لم تبدأ التالية بعد الحالية', () => {
    const end = computeEffectiveEndTime(
      { startTime: '15:00', videoUrl: 'v1' },
      { startTime: '15:00', videoUrl: 'v1' },
    );
    expect(end).toBeUndefined();
  });

  it('يعيد undefined إن لم توجد مسألة تالية ولا endTime صريح', () => {
    expect(computeEffectiveEndTime({ startTime: '10:00', videoUrl: 'v1' })).toBeUndefined();
  });

  it('يعتمد على videoTimestamp عند غياب startTime', () => {
    const end = computeEffectiveEndTime(
      { videoTimestamp: '00:30', videoUrl: 'v1' },
      { videoTimestamp: '01:30', videoUrl: 'v1' },
    );
    expect(end).toBe('01:30');
  });
});
