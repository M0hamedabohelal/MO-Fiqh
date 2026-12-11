// حساب موضع بوب-أب «حفظ كفائدة» عند تحديد النص — دالة نقية لمنع خروج البوب-أب من الشاشة

export interface SelectionRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

export interface BubblePositionInput {
  rect: SelectionRect;
  screenW: number;
  screenH: number;
  isMobile: boolean;
}

export interface BubblePosition {
  x: number;
  y: number;
  below: boolean;
}

export const POPUP_WIDTH_DESKTOP = 250;
export const POPUP_WIDTH_MOBILE = 240;
export const POPUP_HEIGHT = 44;

/**
 * يحسب موضع البوب-أب أفقيًا (بثبات على مركز التحديد مع تقييده داخل الحواف)
 * ورأسيًا (تفضيل الأسفل على الهواتف والأعلى على الشاشات الكبيرة، مع مراعاة
 * شريط التنقل السفلي والترويسة العلوية).
 */
export function computeBubblePosition({ rect, screenW, screenH, isMobile }: BubblePositionInput): BubblePosition {
  const popupWidth = isMobile ? POPUP_WIDTH_MOBILE : POPUP_WIDTH_DESKTOP;
  const popupHeight = POPUP_HEIGHT;
  const marginX = 14;

  // منع خروج البوب-أب أفقياً من الشاشة (يساراً أو يميناً)
  const rawX = rect.left + rect.width / 2;
  const minX = popupWidth / 2 + marginX;
  const maxX = Math.max(minX, screenW - popupWidth / 2 - marginX);
  const clampedX = Math.max(minX, Math.min(maxX, rawX));

  // حساب المساحات الرأسية مع مراعاة شريط التنقل السفلي في الهواتف
  const bottomNavReserve = isMobile ? 80 : 24;
  const topReserve = 54;
  const maxAllowedY = Math.max(topReserve, screenH - bottomNavReserve - popupHeight);

  const spaceBelow = screenH - rect.bottom;
  const canFitBelow = spaceBelow >= (popupHeight + bottomNavReserve + 6);
  const canFitAbove = rect.top >= (popupHeight + topReserve + 6);

  let targetY: number;
  let placeBelow: boolean;

  if (isMobile) {
    // في الهواتف: تفضيل العرض أسفل النص إذا اتسعت المسافة قبل شريط التنقل، وإلا أعلاه
    if (canFitBelow) {
      targetY = rect.bottom + 8;
      placeBelow = true;
    } else if (canFitAbove) {
      targetY = rect.top - popupHeight - 8;
      placeBelow = false;
    } else {
      targetY = spaceBelow > rect.top ? rect.bottom + 6 : rect.top - popupHeight - 6;
      placeBelow = spaceBelow > rect.top;
    }
  } else {
    // في الشاشات الكبيرة: تفضيل العرض أعلى النص
    if (canFitAbove) {
      targetY = rect.top - popupHeight - 8;
      placeBelow = false;
    } else {
      targetY = rect.bottom + 8;
      placeBelow = true;
    }
  }

  const clampedY = Math.max(topReserve, Math.min(maxAllowedY, targetY));

  return { x: clampedX, y: clampedY, below: placeBelow };
}
