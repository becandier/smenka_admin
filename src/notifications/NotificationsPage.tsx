// Страница «Уведомления» (custom route /notifications, вход — через колокольчик;
// checklist_notifications/admin.md, §2): пагинация, «Только непрочитанные», «Прочитать все».
import { useEffect, useState } from 'react';
import { Title } from 'react-admin';
import {
  Box,
  Button,
  Card,
  CircularProgress,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  TablePagination,
  Typography,
} from '@mui/material';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import { MAX_NOTIFICATIONS_PAGE } from './model';
import {
  useMarkAllNotificationsRead,
  useNotificationOrgLabel,
  useNotificationsPage,
  useOpenNotification,
  useUnreadNotificationsCount,
} from './hooks';
import { NotificationList } from './NotificationList';

const PAGE_SIZES = [20, MAX_NOTIFICATIONS_PAGE];

export const NotificationsPage = () => {
  const [pageIndex, setPageIndex] = useState(0);
  const [perPage, setPerPage] = useState(PAGE_SIZES[0]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const { page, isPending, isError } = useNotificationsPage({
    limit: perPage,
    offset: pageIndex * perPage,
    unread: unreadOnly,
  });
  // Счётчик опрашивает колокольчик; здесь — только чтение того же кэша.
  const unreadCount = useUnreadNotificationsCount({ watch: false });
  const markAllRead = useMarkAllNotificationsRead();
  const openNotification = useOpenNotification();
  const orgLabel = useNotificationOrgLabel();

  const total = page?.total ?? 0;
  // После «Прочитать все» под фильтром непрочитанных страниц становится меньше — не остаёмся
  // на пустой странице за концом списка.
  useEffect(() => {
    const lastPage = Math.max(0, Math.ceil(total / perPage) - 1);
    if (page && pageIndex > lastPage) setPageIndex(lastPage);
  }, [page, total, perPage, pageIndex]);

  const handleMarkAll = async () => {
    setMarkingAll(true);
    await markAllRead();
    setMarkingAll(false);
  };

  let content;
  if (isPending && !page) {
    content = (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <CircularProgress size={28} />
      </Box>
    );
  } else if (isError && !page) {
    content = (
      <Typography color="text.secondary" sx={{ p: 3 }}>
        Не удалось загрузить уведомления
      </Typography>
    );
  } else if (!page || page.items.length === 0) {
    content = (
      <Typography color="text.secondary" sx={{ p: 3 }}>
        {unreadOnly ? 'Непрочитанных уведомлений нет' : 'Уведомлений пока нет'}
      </Typography>
    );
  } else {
    content = (
      <NotificationList
        items={page.items}
        orgLabel={orgLabel}
        onOpen={(n) => void openNotification(n)}
      />
    );
  }

  return (
    <Box sx={{ p: 2, maxWidth: 900 }}>
      <Title title="Уведомления" />
      <Stack
        direction="row"
        spacing={2}
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        useFlexGap
        sx={{ mb: 2 }}
      >
        <FormControlLabel
          control={
            <Switch
              checked={unreadOnly}
              onChange={(e) => {
                setUnreadOnly(e.target.checked);
                setPageIndex(0);
              }}
            />
          }
          label="Только непрочитанные"
        />
        <Button
          startIcon={<DoneAllIcon />}
          disabled={markingAll || unreadCount === 0}
          onClick={() => void handleMarkAll()}
        >
          Прочитать все
        </Button>
      </Stack>
      <Card>
        {content}
        {total > 0 && (
          <>
            <Divider />
            <TablePagination
              component="div"
              count={total}
              page={pageIndex}
              onPageChange={(_, next) => setPageIndex(next)}
              rowsPerPage={perPage}
              rowsPerPageOptions={PAGE_SIZES}
              onRowsPerPageChange={(e) => {
                setPerPage(Number(e.target.value));
                setPageIndex(0);
              }}
              labelRowsPerPage="На странице:"
              labelDisplayedRows={({ from, to, count }) => `${from}–${to} из ${count}`}
            />
          </>
        )}
      </Card>
    </Box>
  );
};
