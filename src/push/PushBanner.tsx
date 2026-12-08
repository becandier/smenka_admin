// Плашка «Включите уведомления» над содержимым страницы (web_push/admin.md §5, условия —
// push/model.ts shouldShowPushBanner). Системный запрос разрешения — только по «Включить».
import { Alert, Box, Button, Stack } from '@mui/material';
import { usePush } from './context';
import { shouldShowPushBanner } from './model';

export const PushBanner = () => {
  const push = usePush();
  if (!shouldShowPushBanner(push)) return null;
  return (
    <Box sx={{ width: '100%' }}>
      <Alert
        severity="info"
        sx={{ borderRadius: 0, alignItems: 'center' }}
        action={
          <Stack direction="row" spacing={1}>
            <Button color="inherit" size="small" disabled={push.busy} onClick={push.dismissBanner}>
              Не сейчас
            </Button>
            <Button
              color="inherit"
              size="small"
              variant="outlined"
              disabled={push.busy}
              onClick={() => void push.enable()}
            >
              Включить
            </Button>
          </Stack>
        }
      >
        Включите уведомления, чтобы не пропустить напоминания
      </Alert>
    </Box>
  );
};
