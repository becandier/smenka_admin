// Открытие уведомления по нажатию на push (web_push/admin.md §3, маршрут PUSH_OPEN_ROUTE):
// логика — push/open.ts (GET /notifications/{id} → отметка прочитанным и переход туда же, куда
// клик в ленте, иначе лента). Переход заменяет запись /push/:id в истории, чтобы «Назад» не
// открывал уведомление повторно.
import { useEffect, useRef } from 'react';
import { Title, useDataProvider, useNotify, usePermissions } from 'react-admin';
import { useNavigate, useParams } from 'react-router-dom';
import { Box, CircularProgress, Stack, Typography } from '@mui/material';
import { useOpenNotification } from '../notifications/hooks';
import { NOTIFICATIONS_PATH } from '../notifications/model';
import { openPushNotification } from './open';

export const PushOpenPage = () => {
  const { notificationId } = useParams();
  // Экран выбирается по правам в организации уведомления — при холодном старте ждём их.
  const { isPending: permissionsPending } = usePermissions();
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const navigate = useNavigate();
  const openNotification = useOpenNotification();
  // Одно открытие на адрес: эффект перезапускается при смене прав/организации (и дважды в StrictMode).
  const handled = useRef<string | null>(null);

  useEffect(() => {
    const key = notificationId ?? '';
    if (permissionsPending || handled.current === key) return;
    handled.current = key;
    void openPushNotification(notificationId, {
      getNotification: (id) => dataProvider.getNotification(id),
      openNotification,
      openFeed: () => void navigate(NOTIFICATIONS_PATH, { replace: true }),
      notifyError: (message) => notify(message, { type: 'error' }),
    });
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
