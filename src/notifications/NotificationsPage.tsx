// Страница «Уведомления» (custom route /notifications; checklist_notifications/admin.md §2,
// notification_preferences/admin.md §3): две вкладки (?tab=feed|settings) — «Лента»
// (фильтр по организации, «Только непрочитанные», «Прочитать все», пагинация) и «Настройки».
import { useEffect, useReducer, useState, type SyntheticEvent } from 'react';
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
import { MAX_NOTIFICATIONS_PAGE, type AppNotification, type NotificationPage } from './model';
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
  notificationsFeedReducer,
  parseNotificationsTab,
  resolveActiveOrgFilter,
  type NotificationsTab,
} from './preferencesModel';

const PAGE_SIZES = [20, MAX_NOTIFICATIONS_PAGE];

export interface NotificationsFeedViewProps {
  organizations: OrgPermission[];
  activeOrgId: string;
  unreadOnly: boolean;
  pageIndex: number;
  perPage: number;
  page: NotificationPage | null;
  isPending: boolean;
  isError: boolean;
  markAllDisabled: boolean;
  orgLabel: (n: AppNotification) => string | null;
  labelRowsPerPage: string;
  formatDisplayedRows: (args: { from: number; to: number; count: number }) => string;
  onOrgChange: (organizationId: string) => void;
  onUnreadOnlyChange: (unreadOnly: boolean) => void;
  onMarkAll: () => void;
  onOpen: (n: AppNotification) => void;
  onPageChange: (pageIndex: number) => void;
  onRowsPerPageChange: (perPage: number) => void;
}

export const NotificationsFeedView = ({
  organizations,
  activeOrgId,
  unreadOnly,
  pageIndex,
  perPage,
  page,
  isPending,
  isError,
  markAllDisabled,
  orgLabel,
  labelRowsPerPage,
  formatDisplayedRows,
  onOrgChange,
  onUnreadOnlyChange,
  onMarkAll,
  onOpen,
  onPageChange,
  onRowsPerPageChange,
}: NotificationsFeedViewProps) => {
  const showOrgFilter = organizations.length >= 2;
  const total = page?.total ?? 0;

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
                onChange={(e) => onOrgChange(String(e.target.value))}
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
              <Switch checked={unreadOnly} onChange={(e) => onUnreadOnlyChange(e.target.checked)} />
            }
            label="Только непрочитанные"
          />
        </Stack>
        <Button startIcon={<DoneAllIcon />} disabled={markAllDisabled} onClick={onMarkAll}>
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
          onOpen={onOpen}
        />
        {total > 0 && (
          <>
            <Divider />
            <TablePagination
              component="div"
              count={total}
              page={pageIndex}
              onPageChange={(_, next) => onPageChange(next)}
              rowsPerPage={perPage}
              rowsPerPageOptions={PAGE_SIZES}
              onRowsPerPageChange={(e) => onRowsPerPageChange(Number(e.target.value))}
              // Подписи — как у списков react-admin (ra-language-russian).
              labelRowsPerPage={labelRowsPerPage}
              labelDisplayedRows={formatDisplayedRows}
            />
          </>
        )}
      </Card>
    </>
  );
};

export interface NotificationsFeedTabProps {
  organizations: OrgPermission[];
  initialOrganizationId?: string;
}

export const NotificationsFeedTab = ({
  organizations,
  initialOrganizationId = '',
}: NotificationsFeedTabProps) => {
  const [state, dispatch] = useReducer(notificationsFeedReducer, {
    pageIndex: 0,
    perPage: PAGE_SIZES[0],
    unreadOnly: false,
    selectedOrgId: initialOrganizationId,
  });
  const [markingAll, setMarkingAll] = useState(false);

  const activeOrgId = resolveActiveOrgFilter(organizations, state.selectedOrgId);

  const { page, isPending, isError } = useNotificationsPage({
    limit: state.perPage,
    offset: state.pageIndex * state.perPage,
    unread: state.unreadOnly,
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
    const lastPage = Math.max(0, Math.ceil(total / state.perPage) - 1);
    if (page && state.pageIndex > lastPage) {
      dispatch({ type: 'setPageIndex', pageIndex: lastPage });
    }
  }, [page, total, state.perPage, state.pageIndex]);

  const hasUnreadOnPage = page?.items.some((n) => !n.is_read) ?? false;
  const markAllDisabled = isMarkAllReadDisabled({ markingAll, unreadCount, hasUnreadOnPage });

  const handleMarkAll = async () => {
    setMarkingAll(true);
    await markAllRead(activeOrgId || null);
    setMarkingAll(false);
  };

  return (
    <NotificationsFeedView
      organizations={organizations}
      activeOrgId={activeOrgId}
      unreadOnly={state.unreadOnly}
      pageIndex={state.pageIndex}
      perPage={state.perPage}
      page={page}
      isPending={isPending}
      isError={isError}
      markAllDisabled={markAllDisabled}
      orgLabel={orgLabel}
      labelRowsPerPage={translate('ra.navigation.page_rows_per_page')}
      formatDisplayedRows={({ from, to, count }) =>
        translate('ra.navigation.page_range_info', {
          offsetBegin: from,
          offsetEnd: to,
          total: count,
        })
      }
      onOrgChange={(organizationId) => dispatch({ type: 'setOrg', organizationId })}
      onUnreadOnlyChange={(unreadOnly) => dispatch({ type: 'setUnreadOnly', unreadOnly })}
      onMarkAll={() => void handleMarkAll()}
      onOpen={(n) => void openNotification(n)}
      onPageChange={(pageIndex) => dispatch({ type: 'setPageIndex', pageIndex })}
      onRowsPerPageChange={(perPage) => dispatch({ type: 'setPerPage', perPage })}
    />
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
