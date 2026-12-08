// Переключатель «Push-уведомления в этом браузере» в popover колокольчика (web_push/admin.md §5,
// состояния — push/model.ts pushToggleState). Положение переключателя следует за состоянием,
// а не за кликом: при ошибке включения или выключения он остаётся в прежнем положении. Пока идёт
// включение (первая подписка в свежем профиле — до минуты) или выключение — индикатор загрузки.
import {
  Box,
  CircularProgress,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import { usePush } from './context';
import { pushToggleState } from './model';

export const PushToggle = () => {
  const push = usePush();
  const state = pushToggleState(push);
  if (state === 'hidden') return null;
  return (
    <>
      <Divider />
      <Box sx={{ px: 2, py: 1 }}>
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
      </Box>
    </>
  );
};
