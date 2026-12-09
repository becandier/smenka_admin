import { Autocomplete, TextField, Typography } from '@mui/material';
import {
  formatMemberNameFlat,
  memberOptionDetail,
  type MemberDetailSource,
  type MemberNameSource,
} from '../utils/memberName';

export interface MemberAutocompleteOption extends MemberNameSource, MemberDetailSource {
  id: string; // organization_members.id
}

// Выбор сотрудника в диалогах штрафа и начисления. Тёзки различимы (penalties_list): ключ
// пункта — id участника (а не подпись, как по умолчанию у MUI), под именем — должность и
// email/логин; в поле после выбора — только имя.
export const MemberAutocomplete = <T extends MemberAutocompleteOption>({
  options,
  value,
  onChange,
  error,
  disabled,
}: {
  options: T[];
  value: T | null;
  onChange: (value: T | null) => void;
  error?: string;
  disabled?: boolean;
}) => (
  <Autocomplete
    options={options}
    value={value}
    disabled={disabled}
    getOptionLabel={(o) => formatMemberNameFlat(o)}
    getOptionKey={(o) => o.id}
    isOptionEqualToValue={(o, v) => o.id === v.id}
    onChange={(_, next) => onChange(next)}
    renderOption={({ key, ...props }, o) => {
      const detail = memberOptionDetail(o);
      return (
        <li key={key} {...props}>
          <div>
            <Typography variant="body2">{formatMemberNameFlat(o)}</Typography>
            {detail && (
              <Typography variant="caption" color="text.secondary">
                {detail}
              </Typography>
            )}
          </div>
        </li>
      );
    }}
    renderInput={(params) => (
      <TextField {...params} label="Сотрудник" error={Boolean(error)} helperText={error} />
    )}
  />
);
