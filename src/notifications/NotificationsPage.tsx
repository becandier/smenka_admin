// Страница «Уведомления» (custom route /notifications, вход — через колокольчик;
// checklist_notifications/admin.md, §2): пагинация, «Только непрочитанные», «Прочитать все».
import { useEffect, useState } from 'react';
import { Title, useTranslate } from 'react-admin';
import {
  Box,
  Button,
  Card,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  TablePagination,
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
import { NotificationFeed } from './NotificationList';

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
  const translate = useTranslate();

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
        <NotificationFeed
          page={page}
          isPending={isPending}
          isError={isError}
          emptyText={unreadOnly ? 'Непрочитанных уведомлений нет' : 'Уведомлений пока нет'}
          orgLabel={orgLabel}
          onOpen={(n) => void openNotification(n)}
        />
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
              // Подписи — как у списков react-admin (ra-language-russian).
              labelRowsPerPage={translate('ra.navigation.page_rows_per_page')}
              labelDisplayedRows={({ from, to, count }) =>
                translate('ra.navigation.page_range_info', {
                  offsetBegin: from,
                  offsetEnd: to,
                  total: count,
                })
              }
            />
          </>
        )}
      </Card>
    </Box>
  );
};
