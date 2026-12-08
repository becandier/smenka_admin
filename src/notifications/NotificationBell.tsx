// Колокольчик в шапке (checklist_notifications/admin.md, §2): бейдж непрочитанных и popover
// с последними 10 уведомлениями. Виден любому вошедшему пользователю — уведомления адресованы
// ему лично, профиль доступа и выбранная организация не нужны.
import { useState } from 'react';
import { useRedirect } from 'react-admin';
import {
  Badge,
  Box,
  Button,
  CircularProgress,
  Divider,
  IconButton,
  Popover,
  Tooltip,
  Typography,
} from '@mui/material';
import NotificationsIcon from '@mui/icons-material/Notifications';
import { BELL_PREVIEW_LIMIT, NOTIFICATIONS_PATH, type AppNotification } from './model';
import { badgeCount } from './format';
import {
  useNotificationOrgLabel,
  useNotificationsPage,
  useOpenNotification,
  useUnreadNotificationsCount,
} from './hooks';
import { NotificationList } from './NotificationList';

const PREVIEW_QUERY = { limit: BELL_PREVIEW_LIMIT, offset: 0, unread: false };

// Содержимое popover монтируется только при открытии — список запрашивается заново на
// каждое открытие (refetchOnMount при staleTime 0).
const BellPopoverContent = ({ onClose }: { onClose: () => void }) => {
  const { page, isPending, isError } = useNotificationsPage(PREVIEW_QUERY);
  const openNotification = useOpenNotification();
  const orgLabel = useNotificationOrgLabel();
  const redirect = useRedirect();

  const open = async (n: AppNotification) => {
    const target = await openNotification(n);
    if (target.kind === 'navigate') onClose();
  };

  let body;
  if (isPending && !page) {
    body = (
      <Box sx={{ p: 3, textAlign: 'center' }}>
        <CircularProgress size={24} />
      </Box>
    );
  } else if (isError && !page) {
    body = (
      <Typography color="text.secondary" sx={{ p: 2 }}>
        Не удалось загрузить уведомления
      </Typography>
    );
  } else if (!page || page.items.length === 0) {
    body = (
      <Typography color="text.secondary" sx={{ p: 2 }}>
        Уведомлений пока нет
      </Typography>
    );
  } else {
    body = <NotificationList items={page.items} orgLabel={orgLabel} onOpen={(n) => void open(n)} />;
  }

  return (
    <>
      <Typography variant="subtitle1" sx={{ px: 2, py: 1.5, fontWeight: 600 }}>
        Уведомления
      </Typography>
      <Divider />
      <Box sx={{ maxHeight: '60vh', overflowY: 'auto' }}>{body}</Box>
      <Divider />
      <Box sx={{ p: 1, textAlign: 'center' }}>
        <Button
          size="small"
          onClick={() => {
            onClose();
            redirect(NOTIFICATIONS_PATH);
          }}
        >
          Все уведомления
        </Button>
      </Box>
    </>
  );
};

export const NotificationBell = () => {
  const count = badgeCount(useUnreadNotificationsCount());
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const label = count > 0 ? `Уведомления: ${count} непрочитанных` : 'Уведомления';

  return (
    <>
      <Tooltip title="Уведомления">
        <IconButton
          aria-label={label}
          aria-haspopup="dialog"
          onClick={(e) => setAnchor(e.currentTarget)}
          sx={{ color: 'primary.contrastText', mr: 1 }}
        >
          <Badge badgeContent={count} color="error" max={99} invisible={count === 0}>
            <NotificationsIcon />
          </Badge>
        </IconButton>
      </Tooltip>
      <Popover
        open={anchor !== null}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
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
        {anchor !== null && <BellPopoverContent onClose={() => setAnchor(null)} />}
      </Popover>
    </>
  );
};
