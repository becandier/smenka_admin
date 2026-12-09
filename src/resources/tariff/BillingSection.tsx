import { useMemo } from 'react';
import { Button, Card, CardContent, Chip, Grid, Paper, Stack, Typography } from '@mui/material';
import { formatDate, formatMoneyMinor, monthsLabel } from '../../utils/format';
import type { BillingExtendOption, BillingOptions } from '../../subscription/billingTypes';
import { upgradeOffers } from '../../subscription/planOffers';

interface PlanGroup {
  planCode: string;
  planName: string;
  options: BillingExtendOption[];
  // Месяцы варианта с наибольшей скидкой ВНУТРИ этой группы (admin.md: «Вариант с наибольшей
  // скидкой из доступных помечается как рекомендованный») — «выгода длинного периода» сравнивается
  // между периодами одного тарифа, поэтому у каждой карточки тарифа свой рекомендованный вариант,
  // а не один общий на весь блок. null — если ни у одного периода этого тарифа нет скидки.
  recommendedMonths: number | null;
}

// options.extend приходит уже сгруппированным по тарифу подряд (backend.md, пример ответа:
// три периода standard, затем три premium) — reduce с сохранением порядка первого появления
// плана, без сортировки на клиенте.
const groupByPlan = (extend: BillingExtendOption[]): PlanGroup[] => {
  const groups: PlanGroup[] = [];
  for (const opt of extend) {
    let group = groups.find((g) => g.planCode === opt.plan_code);
    if (!group) {
      group = {
        planCode: opt.plan_code,
        planName: opt.plan_name,
        options: [],
        recommendedMonths: null,
      };
      groups.push(group);
    }
    group.options.push(opt);
  }
  for (const group of groups) {
    const maxDiscount = Math.max(...group.options.map((o) => o.discount_percent));
    const best =
      maxDiscount > 0 ? group.options.find((o) => o.discount_percent === maxDiscount) : undefined;
    group.recommendedMonths = best?.months ?? null;
  }
  return groups;
};

const PeriodOptionCard = ({
  option,
  recommended,
  disabled,
  onSelect,
}: {
  option: BillingExtendOption;
  recommended: boolean;
  disabled: boolean;
  onSelect: () => void;
}) => (
  <Paper
    variant="outlined"
    sx={{
      p: 1.5,
      borderColor: recommended ? 'primary.main' : undefined,
      borderWidth: recommended ? 2 : 1,
    }}
  >
    <Stack spacing={0.5}>
      {/* flexWrap: в узкой колонке (три тарифа в ряд) бейдж уходит под срок, а не сжимает его. */}
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        useFlexGap
      >
        <Typography variant="subtitle2">{monthsLabel(option.months)}</Typography>
        {recommended && <Chip size="small" color="primary" label="Выгоднее всего" />}
      </Stack>
      <Typography variant="h6">{formatMoneyMinor(option.amount_minor)}</Typography>
      <Typography variant="caption" color="text.secondary">
        ≈ {formatMoneyMinor(option.monthly_minor)}/мес
      </Typography>
      {option.savings_minor > 0 && (
        <Typography variant="body2" color="success.main" fontWeight={600}>
          выгода {formatMoneyMinor(option.savings_minor)}
        </Typography>
      )}
      <Button
        variant={recommended ? 'contained' : 'outlined'}
        size="small"
        disabled={disabled}
        onClick={onSelect}
        sx={{ mt: 1 }}
      >
        Оплатить
      </Button>
    </Stack>
  </Paper>
);

// Блок «Продление» (admin.md): по карточке на тариф, внутри — три периода (1/3/6 мес) с
// суммой/ценой месяца/выгодой. Клик по периоду сразу уходит в checkout — отдельного шага
// «выбрать, потом подтвердить» ТЗ не требует («Кнопка варианта → POST .../checkout → редирект»).
export const BillingExtendCards = ({
  options,
  disabled,
  onSelect,
}: {
  options: BillingOptions;
  disabled: boolean;
  onSelect: (planCode: string, months: number) => void;
}) => {
  const groups = useMemo(() => groupByPlan(options.extend), [options.extend]);
  if (groups.length === 0) return null;
  // На ноутбуке тарифы — колонками в один ряд (до трёх: 12/6/4), чтобы три тарифа не
  // раскладывались 2+1; с четырёх и больше — переносом по три. На телефоне — столбиком.
  const mdColumns = 12 / Math.min(groups.length, 3);

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Продлить подписку
        </Typography>
        <Grid container spacing={2}>
          {groups.map((group) => (
            <Grid item xs={12} md={mdColumns} key={group.planCode}>
              <Stack spacing={1}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="subtitle1">{group.planName}</Typography>
                  {group.planCode === options.current_plan_code && (
                    <Chip size="small" variant="outlined" label="Ваш тариф" />
                  )}
                </Stack>
                <Stack spacing={1}>
                  {group.options.map((opt) => (
                    <PeriodOptionCard
                      key={opt.months}
                      option={opt}
                      recommended={opt.months === group.recommendedMonths}
                      disabled={disabled}
                      onSelect={() => onSelect(opt.plan_code, opt.months)}
                    />
                  ))}
                </Stack>
              </Stack>
            </Grid>
          ))}
        </Grid>
      </CardContent>
    </Card>
  );
};

// Карточки «Перейти на …» (admin.md, «Блок «Перейти на Премиум»»; tariff_start/admin.md п.4):
// по карточке на каждый доступный более дорогой тариф — на Старте две (Стандарт и Премиум), на
// Стандарте одна, на Премиуме ни одной. Недоступные варианты (trialing/no_paid_period/
// already_premium) сервер отдаёт с available=false — объяснять пользователю нечего, карточки
// просто нет. Checkout уходит с plan_code выбранного целевого тарифа.
export const BillingUpgradeCards = ({
  options,
  disabled,
  onSelect,
}: {
  options: BillingOptions;
  disabled: boolean;
  onSelect: (planCode: string) => void;
}) => {
  const offers = upgradeOffers(options);
  if (offers.length === 0) return null;

  return (
    <>
      {offers.map((offer) => (
        <Card key={offer.planCode}>
          <CardContent>
            <Typography variant="h6" gutterBottom>
              Перейти на {offer.planName}
            </Typography>
            <Typography>
              Доплатите {formatMoneyMinor(offer.amountMinor)} — {offer.planName} включится сразу,
              срок оплаченного периода не изменится (до {formatDate(offer.currentPeriodEnd)}).
            </Typography>
            <Button
              variant="contained"
              sx={{ mt: 2 }}
              disabled={disabled}
              onClick={() => onSelect(offer.planCode)}
            >
              Доплатить и перейти на {offer.planName}
            </Button>
          </CardContent>
        </Card>
      ))}
    </>
  );
};
