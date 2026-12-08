// Список уведомлений — общий для popover колокольчика и страницы «Уведомления»
// (checklist_notifications/admin.md, §2): иконка по типу, title, body, относительное время,
// точка «непрочитано», метка чужой организации. Чисто презентационный: данные и обработчик
// клика приходят пропсами.
import type { ComponentType } from 'react';
import {
  Box,
  Chip,
  CircularProgress,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Typography,
} from '@mui/material';
import type { SvgIconProps } from '@mui/material';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import AlarmIcon from '@mui/icons-material/Alarm';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import WorkspacePremiumIcon from '@mui/icons-material/WorkspacePremium';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import PaidIcon from '@mui/icons-material/Paid';
import QuizIcon from '@mui/icons-material/Quiz';
import type { AppNotification, NotificationPage } from './model';
import { formatRelativeTime } from './format';

const TYPE_ICONS: Record<string, ComponentType<SvgIconProps>> = {
  checklist_reminder: AlarmIcon,
  checklist_overdue: ReportProblemOutlinedIcon,
  checklist_incomplete: FactCheckIcon,
  subscription_expiring: WorkspacePremiumIcon,
  subscription_suspended: WorkspacePremiumIcon,
  shift_manual_changed: AccessTimeIcon,
  payroll_adjustment_changed: PaidIcon,
  test_assigned: QuizIcon,
};

const ALERT_TYPES = new Set([
  'checklist_overdue',
  'checklist_incomplete',
  'subscription_suspended',
]);

const NotificationTypeIcon = ({ type }: { type: string }) => {
  const Icon = TYPE_ICONS[type] ?? NotificationsNoneIcon;
  return <Icon fontSize="small" color={ALERT_TYPES.has(type) ? 'warning' : 'action'} />;
};

const NotificationListItem = ({
  notification: n,
  orgLabel,
  now,
  onOpen,
}: {
  notification: AppNotification;
  orgLabel: string | null;
  now: Date;
  onOpen: (n: AppNotification) => void;
}) => (
  <ListItemButton
    alignItems="flex-start"
    onClick={() => onOpen(n)}
    sx={{ bgcolor: n.is_read ? undefined : 'action.hover', gap: 1 }}
  >
    <ListItemIcon sx={{ minWidth: 32, mt: 0.5 }}>
      <NotificationTypeIcon type={n.type} />
    </ListItemIcon>
    <ListItemText
      disableTypography
      primary={
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="body2" sx={{ fontWeight: n.is_read ? 400 : 600 }}>
            {n.title}
          </Typography>
          {orgLabel && <Chip size="small" variant="outlined" label={orgLabel} />}
        </Stack>
      }
      secondary={
        <>
          {n.body && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{
                display: '-webkit-box',
                WebkitLineClamp: 3,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {n.body}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary">
            {formatRelativeTime(n.created_at, now)}
          </Typography>
        </>
      }
    />
    {!n.is_read && (
      <Box
        role="img"
        aria-label="Не прочитано"
        sx={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          bgcolor: 'primary.main',
          flexShrink: 0,
          mt: 1,
        }}
      />
    )}
  </ListItemButton>
);

export const NotificationList = ({
  items,
  orgLabel,
  onOpen,
  now = new Date(),
}: {
  items: AppNotification[];
  orgLabel: (n: AppNotification) => string | null;
  onOpen: (n: AppNotification) => void;
  now?: Date;
}) => (
  <List disablePadding>
    {items.map((n) => (
      <NotificationListItem
        key={n.id}
        notification={n}
        orgLabel={orgLabel(n)}
        now={now}
        onOpen={onOpen}
      />
    ))}
  </List>
);

// Лента с состояниями «загрузка / ошибка / пусто / список» — для popover и страницы.
// Ошибка показывается, только если показать нечего: после неудачного повторного запроса
// react-query сохраняет прежние данные.
export const NotificationFeed = ({
  page,
  isPending,
  isError,
  emptyText,
  orgLabel,
  onOpen,
  dense = false,
}: {
  page: NotificationPage | null;
  isPending: boolean;
  isError: boolean;
  emptyText: string;
  orgLabel: (n: AppNotification) => string | null;
  onOpen: (n: AppNotification) => void;
  dense?: boolean;
}) => {
  const padding = dense ? 2 : 3;
  if (isPending) {
    return (
      <Box sx={{ p: padding + 1, textAlign: 'center' }}>
        <CircularProgress size={dense ? 24 : 28} />
      </Box>
    );
  }
  if (!page && isError) {
    return (
      <Typography color="text.secondary" sx={{ p: padding }}>
        Не удалось загрузить уведомления
      </Typography>
    );
  }
  if (!page || page.items.length === 0) {
    return (
      <Typography color="text.secondary" sx={{ p: padding }}>
        {emptyText}
      </Typography>
    );
  }
  return <NotificationList items={page.items} orgLabel={orgLabel} onOpen={onOpen} />;
};
