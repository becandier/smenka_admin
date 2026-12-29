// Колокольчик в шапке (checklist_notifications/admin.md §2, notification_preferences/admin.md §2):
// бейдж непрочитанных и popover с последними 10 уведомлениями и кнопкой «Настройки». Виден
// любому вошедшему пользователю — уведомления адресованы ему лично, профиль доступа и
// выбранная организация не нужны.
import { useState } from 'react';
import { useRedirect } from 'react-admin';
import {
  Badge,
  Box,
  Button,
  Divider,
  IconButton,
  Popover,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import NotificationsIcon from '@mui/icons-material/Notifications';
import SettingsIcon from '@mui/icons-material/Settings';
import { BELL_PREVIEW_LIMIT, type AppNotification, type NotificationPage } from './model';
import { createBellNavigationHandlers } from './preferencesModel';
import {
  useNotificationOrgLabel,
  useNotificationsPage,
  useOpenNotification,
  useUnreadNotificationsCount,
} from './hooks';
import { NotificationFeed } from './NotificationList';
import { PushToggle } from '../push/PushToggle';

const PREVIEW_QUERY = { limit: BELL_PREVIEW_LIMIT, offset: 0, unread: false };

export interface BellPopoverViewProps {
  page: NotificationPage | null;
  isPending: boolean;
  isError: boolean;
  onOpen: (n: AppNotification) => void;
  orgLabel: (n: AppNotification) => string | null;
  onAll: () => void;
  onSettings: () => void;
}

export const BellPopoverView = ({
  page,
  isPending,
  isError,
  onOpen,
  orgLabel,
  onAll,
  onSettings,
}: BellPopoverViewProps) => (
  <>
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      sx={{ pl: 2, pr: 1, py: 1 }}
    >
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
        Уведомления
      </Typography>
      <Tooltip title="Настройки уведомлений">
        <IconButton size="small" aria-label="Настройки уведомлений" onClick={onSettings}>
          <SettingsIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
    <Divider />
    <Box sx={{ maxHeight: '60vh', overflowY: 'auto' }}>
      <NotificationFeed
        page={page}
        isPending={isPending}
        isError={isError}
        emptyText="Уведомлений пока нет"
        orgLabel={orgLabel}
        onOpen={onOpen}
        dense
      />
    </Box>
    {/* Push в этом браузере (web_push); скрыт, если push недоступен. */}
    <PushToggle />
    <Divider />
    <Box sx={{ p: 1, textAlign: 'center' }}>
      <Button size="small" onClick={onAll}>
        Все уведомления
      </Button>
    </Box>
  </>
);

export interface BellPopoverContentProps {
  onOpen: (n: AppNotification) => void;
  orgLabel: (n: AppNotification) => string | null;
  onAll: () => void;
  onSettings: () => void;
}

// Содержимое popover монтируется только при открытии — список запрашивается заново на
// каждое открытие (refetchOnMount при staleTime 0).
export const BellPopoverContent = ({
  onOpen,
  orgLabel,
  onAll,
  onSettings,
}: BellPopoverContentProps) => {
  const { page, isPending, isError } = useNotificationsPage(PREVIEW_QUERY);
  return (
    <BellPopoverView
      page={page}
      isPending={isPending}
      isError={isError}
      onOpen={onOpen}
      orgLabel={orgLabel}
      onAll={onAll}
      onSettings={onSettings}
    />
  );
};

export const NotificationBell = () => {
  const count = useUnreadNotificationsCount() ?? 0;
  // Хуки прав и навигации — здесь, а не в содержимом popover: колокольчик смонтирован всегда,
  // и открытие popover не создаёт новых подписок на права.
  const openNotification = useOpenNotification();
  const orgLabel = useNotificationOrgLabel();
  const redirect = useRedirect();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  const label = count > 0 ? `Уведомления: ${count} непрочитанных` : 'Уведомления';
  const nav = createBellNavigationHandlers(close, (path) => redirect(path));

  const open = async (n: AppNotification) => {
    const target = await openNotification(n);
    if (target.kind === 'navigate') close();
  };

  return (
    <>
      <Tooltip title="Уведомления">
        <IconButton
          aria-label={label}
          aria-haspopup="dialog"
          onClick={(e) => setAnchor(e.currentTarget)}
          sx={{ color: 'primary.contrastText', mr: 1 }}
        >
          <Badge badgeContent={count} color="error" max={99}>
            <NotificationsIcon />
          </Badge>
        </IconButton>
      </Tooltip>
      <Popover
        open={anchor !== null}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{
          paper: {
            role: 'dialog',
            'aria-label': 'Уведомления',
            sx: { width: 400, maxWidth: 'calc(100vw - 32px)', mt: 0.5 },
          },
        }}
      >
        {anchor !== null && (
          <BellPopoverContent
            onOpen={(n) => void open(n)}
            orgLabel={orgLabel}
            onAll={nav.onAll}
            onSettings={nav.onSettings}
          />
        )}
      </Popover>
    </>
  );
};
