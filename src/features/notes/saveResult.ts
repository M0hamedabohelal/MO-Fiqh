export type NoteSaveResult = 'local' | 'cloud';

export class LocalNoteSaveError extends Error {
  constructor() {
    super('تعذّر حفظ الملاحظة على الجهاز. النص في الذاكرة فقط وقد يُفقد عند إعادة التحميل؛ انسخه أو صدّره قبل المغادرة ثم أعد المحاولة.');
    this.name = 'LocalNoteSaveError';
  }
}
