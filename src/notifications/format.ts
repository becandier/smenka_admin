// Относительное время уведомления («5 мин назад»). Уведомления персональные — по умолчанию
// время устройства (docs/ARCHITECTURE.md, «Архитектура времени»); дальше недели — дата через
// src/utils/time.ts.
import { deviceTime, formatDate, type TimeContext } from '../utils/time';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const formatRelativeTime = (
  value: string | null | undefined,
  now: Date,
  context: TimeContext = deviceTime(),
): string => {
  const time = value ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(time)) return '—';
  // Небольшой рассинхрон часов клиента и сервера даёт «будущее» — тоже «только что».
  const diff = now.getTime() - time;
  if (diff < MINUTE) return 'только что';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} мин назад`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} ч назад`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)} дн. назад`;
  return formatDate(value, context);
};

// Бейдж колокольчика: 0 и ошибка загрузки — без бейджа.
export const badgeCount = (count: number | null | undefined): number =>
  typeof count === 'number' && count > 0 ? count : 0;
