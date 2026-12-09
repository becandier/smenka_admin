import { Link as RouterLink } from 'react-router-dom';
import { useRecordContext, type RaRecord } from 'react-admin';
import { Link } from '@mui/material';
import { InfoRow } from '../components/InfoRow';
import {
  penaltiesSummaryLabel,
  penaltiesSummaryOf,
  shiftPenaltiesPath,
  useShowShiftPenalties,
} from './shiftPenaltiesSummary';

// Ячейка столбца «Штрафы» журнала и строка детали смены (shift_penalties_column/admin.md);
// сводка и правило видимости — shiftPenaltiesSummary.ts.

// «—» без штрафов (и без сводки у отдельной смены), иначе сумма-ссылка на «Штрафы» этой смены
// (deep-link фильтра react-admin, как ссылки из «Платежей»). stopPropagation — строка журнала
// сама кликабельна (rowClick="show"), иначе открылась бы ещё и деталь смены. nowrap —
// «2 · 1 500 ₽» не переносится в узком столбце.
export const ShiftPenaltiesValue = ({ record }: { record: RaRecord }) => {
  const summary = penaltiesSummaryOf(record);
  if (summary === null || summary.count <= 0) return <>—</>;
  return (
    <Link
      component={RouterLink}
      to={shiftPenaltiesPath(String(record.id))}
      onClick={(e) => e.stopPropagation()}
      sx={{ whiteSpace: 'nowrap' }}
    >
      {penaltiesSummaryLabel(summary)}
    </Link>
  );
};

// Строка «Штрафы» в карточке «Смена» детали — при тех же условиях, что и столбец журнала.
export const ShiftPenaltiesRow = () => {
  const record = useRecordContext();
  const visible = useShowShiftPenalties(record ? [record] : []);
  if (!record || !visible) return null;
  return (
    <InfoRow label="Штрафы">
      <ShiftPenaltiesValue record={record} />
    </InfoRow>
  );
};
