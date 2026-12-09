import { cloneElement, useState, type ReactElement, type MouseEvent } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Tooltip,
  Typography,
} from '@mui/material';
import LockIcon from '@mui/icons-material/Lock';
import type { PlanFeatures } from './SubscriptionContext';
import { FEATURE_LABELS, featureAvailabilityTitle } from './planOffers';
import { usePlans } from './usePlans';

// Заголовок замка из витрины GET /plans (tariff_start/admin.md п.3): «Доступно на тарифах
// Стандарт и Премиум» — какие тарифы открывают фичу, решают данные, а не код. Хук вызывается
// только у запертых кнопок (см. LockedFeatureButton), у открытых витрина не запрашивается.
// Пока витрина грузится или не загрузилась, title — нейтральное «Недоступно на вашем тарифе»
// (диалог и заглушка не остаются без заголовка); tooltip в загрузке пустой — подсказка
// при наведении не должна мигать фолбэком.
const useLockTitle = (feature: keyof PlanFeatures): { title: string; tooltip: string } => {
  const { plans, loading } = usePlans();
  const title = featureAvailabilityTitle(plans, feature);
  return { title, tooltip: loading ? '' : title };
};

// Диалог замка (admin.md, «Гейтинг функций тарифа»): апсейл, а не сухая ошибка — со ссылкой
// на экран «Тариф». title — на каких тарифах фича есть (useLockTitle), подпись фичи — из
// FEATURE_LABELS («Штрафы», «Импорт теста из JSON»).
export const FeatureLockDialog = ({
  open,
  title,
  feature,
  onClose,
}: {
  open: boolean;
  title: string;
  feature: keyof PlanFeatures;
  onClose: () => void;
}) => (
  <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
    <DialogTitle>{title}</DialogTitle>
    <DialogContent>
      <Typography>
        Функция «{FEATURE_LABELS[feature]}» недоступна на вашем текущем тарифе — перейдите на
        «Тариф», чтобы сравнить тарифы и узнать, как оплатить.
      </Typography>
    </DialogContent>
    <DialogActions>
      <Button onClick={onClose}>Закрыть</Button>
      <Button component={RouterLink} to="/tariff" variant="contained" onClick={onClose}>
        Открыть «Тариф»
      </Button>
    </DialogActions>
  </Dialog>
);

// ВАЖНО: children обязан по-настоящему поддерживать проп `disabled` (react-admin'овские
// CreateButton/SaveButton/DeleteButton/DeleteWithConfirmButton, любой MUI <Button> — да;
// собственные компоненты без прокидывания `disabled` в свой внутренний <Button> — нет,
// см. RestoreButton, где disabled специально добавлен именно ради этого использования).
// Без реального disabled на нативной кнопке клик всё равно долетит до её onClick раньше,
// чем сработает перехват на обёртке (bubbling идёт от цели наружу) — обёртка лишь
// ДОПОЛНИТЕЛЬНО показывает диалог, но не подменяет клик сама по себе.

// Обёртка-замок (admin.md, «функции… не прячем, а показываем с замком»): рендерит переданную
// кнопку задизейбленной с иконкой замка, клик по обёртке (не по самой disabled-кнопке —
// у настоящего disabled-элемента браузер не диспатчит клик вовсе, поэтому обработчик вешаем
// на span-обёртку — тот же приём, что рекомендует MUI для disabled + Tooltip). locked=false —
// пропускает children как есть, без единого лишнего DOM-узла.
//
// raIcon — переданный children задаёт свою иконку через проп `icon` (react-admin'овские
// CreateButton/SaveButton/EditButton/DeleteButton рендерят `icon` как children ДО текста
// лейбла, а не как MUI-шный `startIcon`; см. их исходники в ra-ui-materialui — SaveButton.js:
// `icon, ...rest` → `<StyledButton {...rest}>{icon}{label}</StyledButton>`). Подмена не тем
// пропом не даёт ошибки типов (ButtonProps допускает оба), но рисует ДВЕ иконки: дефолтную
// (через нетронутый `icon`) и нашу (через `startIcon`, спредящийся в `...rest`). Для обычных
// MUI-кнопок и своих компонентов (RestoreButton) — по умолчанию startIcon, как раньше.
//
// feature — ключ фичи тарифа: по нему из витрины строится текст «Доступно на тарифах …», а из
// FEATURE_LABELS — подпись фичи в диалоге.
export const FeatureLockButton = ({
  locked,
  feature,
  raIcon = false,
  children,
}: {
  locked: boolean;
  feature: keyof PlanFeatures;
  raIcon?: boolean;
  children: ReactElement;
}) =>
  locked ? (
    <LockedFeatureButton feature={feature} raIcon={raIcon}>
      {children}
    </LockedFeatureButton>
  ) : (
    children
  );

const LockedFeatureButton = ({
  feature,
  raIcon,
  children,
}: {
  feature: keyof PlanFeatures;
  raIcon: boolean;
  children: ReactElement;
}) => {
  const [dialogOpen, setDialogOpen] = useState(false);
  const { title, tooltip } = useLockTitle(feature);

  const handleWrapperClick = (e: MouseEvent<HTMLSpanElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    setDialogOpen(true);
  };

  return (
    <>
      <Tooltip title={tooltip}>
        {/* span-обёртка — стандартный приём MUI Tooltip/клика поверх disabled-кнопки:
            у disabled-элемента события мыши не всплывают, слушатель вешаем на обёртку. */}
        <span onClick={handleWrapperClick} style={{ display: 'inline-flex' }}>
          {cloneLocked(children, raIcon)}
        </span>
      </Tooltip>
      <FeatureLockDialog
        open={dialogOpen}
        title={title}
        feature={feature}
        onClose={() => setDialogOpen(false)}
      />
    </>
  );
};

// Замок для icon-only кнопок (IconButton — сама иконка это children, не startIcon, поэтому
// cloneLocked/FeatureLockButton для них не подходит): рендерит IconButton с иконкой замка
// вместо исходной, disabled, клик по обёртке открывает FeatureLockDialog. Тот же приём с
// span-обёрткой, что и в FeatureLockButton (disabled-элемент не диспатчит клик).
export const LockedIconButton = ({
  ariaLabel,
  feature,
}: {
  ariaLabel: string;
  feature: keyof PlanFeatures;
}) => {
  const [open, setOpen] = useState(false);
  const { title, tooltip } = useLockTitle(feature);
  return (
    <>
      <Tooltip title={tooltip}>
        <span onClick={() => setOpen(true)} style={{ display: 'inline-flex' }}>
          <IconButton size="small" aria-label={ariaLabel} disabled>
            <LockIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      <FeatureLockDialog
        open={open}
        title={title}
        feature={feature}
        onClose={() => setOpen(false)}
      />
    </>
  );
};

// Полноэкранная заглушка для маршрутов, целиком закрытых тарифом (admin.md, «Раздел
// «Штрафы» … на экране вместо таблицы — заглушка»): например, прямой переход на
// /penalty-templates/create без фичи fines. Со ссылкой на «Тариф», без «заглушек вида
// «скоро»» — текст сразу объясняет, чего не хватает и что делать. Какие тарифы открывают
// фичу — из витрины (useLockTitle), а не «Премиум» в коде.
export const PlanRequiredScreen = ({ feature }: { feature: keyof PlanFeatures }) => {
  const { title } = useLockTitle(feature);
  return (
    <Box sx={{ p: 3, textAlign: 'center' }}>
      <LockIcon sx={{ fontSize: 48, color: 'text.disabled', mb: 1 }} />
      <Typography variant="h6" gutterBottom>
        {title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Функция «{FEATURE_LABELS[feature]}» недоступна на вашем текущем тарифе.
      </Typography>
      <Button component={RouterLink} to="/tariff" variant="contained">
        Открыть «Тариф»
      </Button>
    </Box>
  );
};

// Дизейблит кнопку и подставляет иконку замка вместо исходной (startIcon — обычные MUI/
// собственные кнопки; icon — react-admin'овские, см. комментарий у FeatureLockButton), не
// трогая остальные пропы (label и т.п. остаются как есть — видно, ЧТО именно заблокировано).
// React.cloneElement — штатный способ подмешать пропы в переданный элемент, сохраняя
// его настоящий тип/key/ref (ручной спред самого объекта элемента этого не гарантирует).
const cloneLocked = (element: ReactElement, raIcon: boolean): ReactElement =>
  cloneElement(
    element as ReactElement<{ disabled?: boolean; startIcon?: ReactElement; icon?: ReactElement }>,
    raIcon
      ? { disabled: true, icon: <LockIcon fontSize="small" /> }
      : { disabled: true, startIcon: <LockIcon fontSize="small" /> },
  );
