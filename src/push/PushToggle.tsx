// Переключатель «Push-уведомления в этом браузере» (web_push/admin.md §5,
// состояния — push/model.ts pushToggleState; notification_preferences/admin.md §3).
// Положение переключателя следует за состоянием, а не за кликом: при ошибке включения или
// выключения он остаётся в прежнем положении. Пока идёт включение (первая подписка в свежем
// профиле — до минуты) или выключение — индикатор загрузки.
import {
  Box,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import { usePush } from './context';
import { pushToggleState } from './model';

export interface PushToggleProps {
  // 'popover' — строка в popover колокольчика с верхним Divider (по умолчанию);
  // 'card' — компактная карточка «Этот браузер» на вкладке «Настройки» страницы /notifications.
  variant?: 'popover' | 'card';
}

export const PushToggle = ({ variant = 'popover' }: PushToggleProps) => {
  const push = usePush();
  const state = pushToggleState(push);
  if (state === 'hidden') return null;

  const controls = (
    <>
      <Stack direction="row" alignItems="center" spacing={1}>
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={state === 'on'}
              disabled={push.busy || state === 'denied'}
              onChange={(e) => void (e.target.checked ? push.enable() : push.disable())}
            />
          }
          label={<Typography variant="body2">Push-уведомления в этом браузере</Typography>}
        />
        {push.busy && <CircularProgress size={16} aria-label="Подождите" />}
      </Stack>
      {state === 'denied' && (
        <Typography variant="caption" color="text.secondary" component="p">
          Уведомления для этого сайта запрещены в браузере. Чтобы включить их, нажмите на значок
          слева от адреса сайта и разрешите уведомления.
        </Typography>
      )}
    </>
  );

  if (variant === 'card') {
    return (
      <Card sx={{ mb: 2 }}>
        <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            Этот браузер
          </Typography>
          {controls}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
            Выключает всплывающие уведомления только в этом браузере. Настройки ниже действуют на
            все устройства и ленту.
          </Typography>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Divider />
      <Box sx={{ px: 2, py: 1 }}>{controls}</Box>
    </>
  );
};
