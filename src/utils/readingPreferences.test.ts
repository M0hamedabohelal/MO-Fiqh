// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readReadingFontSize } from './readingPreferences';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('reading font preference', () => {
  it('defaults to 18 without writing a preference', () => {
    expect(readReadingFontSize()).toBe(18);
    expect(localStorage.getItem('fontSize')).toBeNull();
  });
  it.each(['14', '16', '20', '24'])('preserves saved size %s', (saved) => {
    localStorage.setItem('fontSize', saved);
    expect(readReadingFontSize()).toBe(Number(saved));
    expect(localStorage.getItem('fontSize')).toBe(saved);
  });
  it.each(['', 'garbage', '0', '26'])('defaults safely for invalid size %s', (saved) => {
    localStorage.setItem('fontSize', saved);
    expect(readReadingFontSize()).toBe(18);
  });
  it('supports blocked storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readReadingFontSize()).toBe(18);
  });
});
