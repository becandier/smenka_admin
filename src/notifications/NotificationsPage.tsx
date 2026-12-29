// Страница «Уведомления» (custom route /notifications; checklist_notifications/admin.md §2,
// notification_preferences/admin.md §3): две вкладки (?tab=feed|settings) — «Лента»
// (фильтр по организации, «Только непрочитанные», «Прочитать все», пагинация) и «Настройки».
import { useEffect, useState, type SyntheticEvent } from 'react';
import { Title, usePermissions, useTranslate } from 'react-admin';
import { useSearchParams } from 'react-router-dom';
import {
  Box,
  Button,
  Card,
  Divider,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  Tab,
  TablePagination,
  Tabs,
} from '@mui/material';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import type { OrgPermission, Permissions } from '../providers/authProvider';
import { MAX_NOTIFICATIONS_PAGE } from './model';
import {
  useMarkAllNotificationsRead,
  useNotificationOrgLabel,
  useNotificationsPage,
  useOpenNotification,
  useUnreadNotificationsCount,
} from './hooks';
import { NotificationFeed } from './NotificationList';
import { NotificationSettingsTab } from './NotificationSettingsTab';
import {
  isMarkAllReadDisabled,
  parseNotificationsTab,
  type NotificationsTab,
} from './preferencesModel';

const PAGE_SIZES = [20, MAX_NOTIFICATIONS_PAGE];

export interface NotificationsFeedTabProps {
  organizations: OrgPermission[];
  initialOrganizationId?: string;
}

export const NotificationsFeedTab = ({
  organizations,
  initialOrganizationId = '',
}: NotificationsFeedTabProps) => {
  const [pageIndex, setPageIndex] = useState(0);
  const [perPage, setPerPage] = useState(PAGE_SIZES[0]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedOrgId, setSelectedOrgId] = useState(initialOrganizationId);
  const [markingAll, setMarkingAll] = useState(false);

  const showOrgFilter = organizations.length >= 2;
  const activeOrgId =
    showOrgFilter && organizations.some((o) => o.id === selectedOrgId) ? selectedOrgId : '';

  const { page, isPending, isError } = useNotificationsPage({
    limit: perPage,
    offset: pageIndex * perPage,
    unread: unreadOnly,
    organization_id: activeOrgId || null,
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

  const hasUnreadOnPage = page?.items.some((n) => !n.is_read) ?? false;
  const markAllDisabled = isMarkAllReadDisabled({ markingAll, unreadCount, hasUnreadOnPage });

  const handleMarkAll = async () => {
    setMarkingAll(true);
    await markAllRead(activeOrgId || null);
    setMarkingAll(false);
  };

  return (
    <>
      <Stack
        direction="row"
        spacing={2}
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        useFlexGap
        sx={{ mb: 2 }}
      >
        <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
          {showOrgFilter && (
            <FormControl size="small" variant="outlined" sx={{ minWidth: 220 }}>
              <InputLabel id="notifications-org-filter-label" shrink>
                Организация
              </InputLabel>
              <Select
                labelId="notifications-org-filter-label"
                id="notifications-org-filter"
                value={activeOrgId}
                label="Организация"
                notched
                displayEmpty
                onChange={(e) => {
                  setSelectedOrgId(String(e.target.value));
                  setPageIndex(0);
                }}
              >
                <MenuItem value="">Все организации</MenuItem>
                {organizations.map((org) => (
                  <MenuItem key={org.id} value={org.id}>
                    {org.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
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
        </Stack>
        <Button
          startIcon={<DoneAllIcon />}
          disabled={markAllDisabled}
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
    </>
  );
};

export const NotificationsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { permissions } = usePermissions<Permissions>();
  const tab = parseNotificationsTab(searchParams.get('tab'));

  // Все организации пользователя, включая те, где он только employee (без фильтра OrgSwitcher).
  const organizations = permissions?.organizations ?? [];

  const handleTabChange = (_: SyntheticEvent, next: NotificationsTab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', next);
    setSearchParams(nextParams, { replace: true });
  };

  return (
    <Box sx={{ p: 2, maxWidth: 900 }}>
      <Title title="Уведомления" />
      <Tabs
        value={tab}
        onChange={handleTabChange}
        sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab value="feed" label="Лента" />
        <Tab value="settings" label="Настройки" />
      </Tabs>
      {tab === 'settings' ? (
        <NotificationSettingsTab />
      ) : (
        <NotificationsFeedTab organizations={organizations} />
      )}
    </Box>
  );
};
