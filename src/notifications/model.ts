// Лента уведомлений текущего пользователя (GET /api/v1/notifications, фича notifications;
// админка — checklist_notifications/admin.md, §2). Чистый модуль: разбор ответа API.
//
// Ответ проверяется по форме, а не приводится типом: обёртка useDataProvider после
// разлогина подменяет ответ заглушкой, и бэк старой версии может не знать новых полей.

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  payload: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
  // Организация-контекст события: поле ответа, иначе payload.organization_id
  // (его кладут подписочные и чек-листовые типы). null — неизвестна или платформенное.
  organization_id: string | null;
}

export interface NotificationPage {
  items: AppNotification[];
  total: number;
}

// Страница «Уведомления» (custom route, вход — через левое меню и колокольчик).
export const NOTIFICATIONS_PATH = '/notifications';
export const NOTIFICATIONS_SETTINGS_PATH = '/notifications?tab=settings';

// Бэк: limit 1..50 (Query(le=50)).
export const MAX_NOTIFICATIONS_PAGE = 50;
export const BELL_PREVIEW_LIMIT = 10;

export const nonEmptyString = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const parseNotification = (raw: unknown): AppNotification | null => {
  const r = asRecord(raw);
  const id = nonEmptyString(r.id);
  const type = nonEmptyString(r.type);
  if (!id || !type) return null;
  const payload = asRecord(r.payload);
  return {
    id,
    type,
    title: typeof r.title === 'string' ? r.title : '',
    body: nonEmptyString(r.body),
    payload,
    is_read: r.is_read === true,
    created_at: typeof r.created_at === 'string' ? r.created_at : '',
    organization_id: nonEmptyString(r.organization_id) ?? nonEmptyString(payload.organization_id),
  };
};

export const parseNotificationPage = (raw: unknown): NotificationPage => {
  const r = asRecord(raw);
  const items = (Array.isArray(r.items) ? r.items : [])
    .map(parseNotification)
    .filter((n): n is AppNotification => n !== null);
  const total = typeof r.total === 'number' && r.total >= 0 ? r.total : items.length;
  return { items, total };
};

export const parseUnreadCount = (raw: unknown): number => {
  const count = asRecord(raw).count;
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
};

// payload.<key> как непустая строка (shift_id и т.п.).
export const payloadString = (n: AppNotification, key: string): string | null =>
  nonEmptyString(n.payload[key]);

// payload.<key>[0] — например, checklist_instance_ids[0].
export const payloadFirstString = (n: AppNotification, key: string): string | null => {
  const list = n.payload[key];
  return Array.isArray(list) ? nonEmptyString(list[0]) : null;
};
