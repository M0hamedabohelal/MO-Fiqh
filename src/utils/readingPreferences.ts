import { safeGet } from './safeStorage';

export function readReadingFontSize(): number {
  const saved = Number(safeGet('fontSize'));
  return Number.isFinite(saved) && saved >= 14 && saved <= 24 ? saved : 18;
}
