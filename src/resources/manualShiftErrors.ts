export interface EditFormErrors {
  start?: string;
  end?: string;
  overlap?: string;
  highlightStart?: boolean;
  highlightEnd?: boolean;
}

export interface EditOverlapChanges {
  startedChanged: boolean;
  finishedChanged: boolean;
}

// Состояние ошибки SHIFT_OVERLAP в диалоге правки смены: текст конфликта показываем один раз
// в общем Alert под полями времени, а красную рамку вешаем только на затронутые поля
// (если меняли только начало открытой смены — не подсвечиваем пустой «Завершить задним числом»).
// Защитный фолбэк !finishedChanged гарантирует, что при «ничего не менялось» хотя бы «Начало»
// подсвечено.
export const buildEditOverlapError = (
  message: string,
  { startedChanged, finishedChanged }: EditOverlapChanges,
): EditFormErrors => ({
  overlap: message,
  highlightStart: startedChanged || !finishedChanged,
  highlightEnd: finishedChanged,
});

export const clearEditOverlapError = (prev: EditFormErrors): EditFormErrors => {
  if (!prev.overlap && !prev.highlightStart && !prev.highlightEnd) return prev;
  return {
    ...(prev.start !== undefined ? { start: prev.start } : {}),
    ...(prev.end !== undefined ? { end: prev.end } : {}),
  };
};
