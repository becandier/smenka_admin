// Вкладка «Настройки» страницы /notifications (notification_preferences/admin.md §3):
// локальный web-push тумблер браузера («Этот браузер») + карточки настроек по организациям
// с главным Switch организации и тумблерами релевантных групп событий.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import { PushToggle } from '../push/PushToggle';
import { useNotificationPreferences, useUpdateNotificationPreferences } from './hooks';
import {
  groupNotificationPreferences,
  orgRoleLabel,
  type NotificationGroup,
  type NotificationPreferenceOrg,
  type NotificationPreferencesList,
} from './preferencesModel';

export interface NotificationPreferenceCardProps {
  org: NotificationPreferenceOrg;
  onToggleOrg: (organizationId: string, enabled: boolean) => void;
  onToggleGroup: (organizationId: string, group: NotificationGroup, enabled: boolean) => void;
}

export const NotificationPreferenceCard = ({
  org,
  onToggleOrg,
  onToggleGroup,
}: NotificationPreferenceCardProps) => {
  const sections = groupNotificationPreferences(org.available_groups);

  return (
    <Card>
      <CardContent>
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          spacing={1}
        >
          <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {org.organization_name}
            </Typography>
            <Chip size="small" variant="outlined" label={orgRoleLabel(org.my_role)} />
          </Stack>
          <Switch
            checked={org.enabled}
            onChange={(e) => onToggleOrg(org.organization_id, e.target.checked)}
            inputProps={{ 'aria-label': `Уведомления организации ${org.organization_name}` }}
          />
        </Stack>

        {!org.enabled && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Все уведомления этой организации отключены (не приходят ни в ленту, ни в push)
          </Typography>
        )}

        {sections.length > 0 && (
          <>
            <Divider sx={{ my: 1.5 }} />
            <Stack spacing={1.5}>
              {sections.map((section) => (
                <Box key={section.category}>
                  {section.title && (
                    <Typography
                      variant="overline"
                      color="text.secondary"
                      sx={{ display: 'block', mb: 0.5, fontWeight: 600 }}
                    >
                      {section.title}
                    </Typography>
                  )}
                  <Stack spacing={1}>
                    {section.groups.map((meta) => {
                      const checked = org.groups[meta.key] ?? true;
                      return (
                        <Stack
                          key={meta.key}
                          direction="row"
                          alignItems="center"
                          justifyContent="space-between"
                          spacing={2}
                          sx={{ opacity: org.enabled ? 1 : 0.6 }}
                        >
                          <Box sx={{ minWidth: 0 }}>
                            <Typography variant="body2" sx={{ fontWeight: 500 }}>
                              {meta.title}
                            </Typography>
                            <Typography variant="caption" color="text.secondary" component="p">
                              {meta.description}
                            </Typography>
                          </Box>
                          <Switch
                            size="small"
                            checked={checked}
                            disabled={!org.enabled}
                            onChange={(e) =>
                              onToggleGroup(org.organization_id, meta.key, e.target.checked)
                            }
                            inputProps={{
                              'aria-label': `${meta.title} (${org.organization_name})`,
                            }}
                          />
                        </Stack>
                      );
                    })}
                  </Stack>
                </Box>
              ))}
            </Stack>
          </>
        )}
      </CardContent>
    </Card>
  );
};

export interface NotificationSettingsViewProps {
  data: NotificationPreferencesList | null;
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  onToggleOrg: (organizationId: string, enabled: boolean) => void;
  onToggleGroup: (organizationId: string, group: NotificationGroup, enabled: boolean) => void;
}

export const NotificationSettingsView = ({
  data,
  isPending,
  isError,
  onRetry,
  onToggleOrg,
  onToggleGroup,
}: NotificationSettingsViewProps) => (
  <Box>
    <PushToggle variant="card" />

    <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
      Уведомления по организациям
    </Typography>

    {isPending && (
      <Card>
        <CardContent sx={{ py: 4, textAlign: 'center' }}>
          <CircularProgress size={28} />
        </CardContent>
      </Card>
    )}

    {!isPending && isError && !data && (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={onRetry}>
            Повторить
          </Button>
        }
      >
        Не удалось загрузить настройки уведомлений
      </Alert>
    )}

    {!isPending && data && data.items.length === 0 && (
      <Card>
        <CardContent>
          <Typography color="text.secondary">
            Вы пока не состоите ни в одной организации
          </Typography>
        </CardContent>
      </Card>
    )}

    {!isPending && data && data.items.length > 0 && (
      <Stack spacing={2}>
        {data.items.map((org) => (
          <NotificationPreferenceCard
            key={org.organization_id}
            org={org}
            onToggleOrg={onToggleOrg}
            onToggleGroup={onToggleGroup}
          />
        ))}
      </Stack>
    )}
  </Box>
);

export const NotificationSettingsTab = () => {
  const { data, isPending, isError, refetch } = useNotificationPreferences();
  const updatePreferences = useUpdateNotificationPreferences();

  return (
    <NotificationSettingsView
      data={data}
      isPending={isPending}
      isError={isError}
      onRetry={() => void refetch()}
      onToggleOrg={(organizationId, enabled) =>
        void updatePreferences(organizationId, { enabled })
      }
      onToggleGroup={(organizationId, group, enabled) =>
        void updatePreferences(organizationId, { groups: { [group]: enabled } })
      }
    />
  );
};
