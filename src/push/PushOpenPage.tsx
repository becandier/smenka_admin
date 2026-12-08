// Открытие уведомления по нажатию на push (web_push/admin.md §3, маршрут PUSH_OPEN_ROUTE):
// GET /notifications/{id} → отметка прочитанным и переход туда же, куда клик в ленте
// (notifications/navigation.ts, включая переключение организации). Чужое уведомление (404),
// уведомление без экрана или ошибка загрузки — страница «Уведомления». Переход заменяет запись
// /push/:id в истории, чтобы «Назад» не открывал уведомление повторно.
import { useEffect, useRef } from 'react';
import { Title, useDataProvider, useNotify, usePermissions } from 'react-admin';
import { useNavigate, useParams } from 'react-router-dom';
import { Box, CircularProgress, Stack, Typography } from '@mui/material';
import { useOpenNotification } from '../notifications/hooks';
import { NOTIFICATIONS_PATH, parseNotification } from '../notifications/model';
import { apiErrorCode, pushErrorMessage } from './model';

export const PushOpenPage = () => {
  const { notificationId } = useParams();
  // Экран выбирается по правам в организации уведомления — при холодном старте ждём их.
  const { isPending: permissionsPending } = usePermissions();
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const navigate = useNavigate();
  const openNotification = useOpenNotification();
  // Одно открытие на id: эффект перезапускается при смене прав/организации (и дважды в StrictMode).
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (permissionsPending || !notificationId || handled.current === notificationId) return;
    handled.current = notificationId;
    const openFeed = () => void navigate(NOTIFICATIONS_PATH, { replace: true });

    const open = async () => {
      let raw: unknown;
      try {
        raw = await dataProvider.getNotification(notificationId);
      } catch (error) {
        // Чужое уведомление (push пришёл прошлому аккаунту этого браузера) — молча в ленту.
        if (apiErrorCode(error) !== 'NOTIFICATION_NOT_FOUND') {
          notify(pushErrorMessage(error, 'Не удалось открыть уведомление'), { type: 'error' });
        }
        openFeed();
        return;
      }
      const notification = parseNotification(raw);
      if (!notification) {
        openFeed();
        return;
      }
      const target = await openNotification(notification, { replace: true });
      if (target.kind === 'none') openFeed();
    };
    void open();
  }, [permissionsPending, notificationId, dataProvider, notify, navigate, openNotification]);

  return (
    <Box sx={{ p: 4 }}>
      <Title title="Уведомление" />
      <Stack direction="row" spacing={2} alignItems="center">
        <CircularProgress size={24} />
        <Typography color="text.secondary">Открываем уведомление…</Typography>
      </Stack>
    </Box>
  );
};
