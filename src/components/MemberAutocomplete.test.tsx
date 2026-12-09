// Выбор сотрудника в диалогах штрафа и начисления: тёзки различимы (penalties_list).
// Пропсы Autocomplete проверяются напрямую — без DOM список не открыть.
import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AutocompleteProps } from '@mui/material';
import { MemberAutocomplete, type MemberAutocompleteOption } from './MemberAutocomplete';
import { memberOptionDetail } from '../utils/memberName';
import { htmlText } from '../testing/renderListPage';

const IVAN_1: MemberAutocompleteOption = {
  id: 'm1',
  user_name: 'Иван Петров',
  display_name: null,
  user_email: 'ivan.p@example.com',
  user_login: null,
  custom_role: { name: 'Кассир' },
};
const IVAN_2: MemberAutocompleteOption = {
  id: 'm2',
  user_name: 'Иван Петров',
  display_name: null,
  user_email: '',
  user_login: 'ivan2',
  custom_role: null,
};

type Props = AutocompleteProps<MemberAutocompleteOption, false, false, false>;
const propsOf = (): Props =>
  (
    MemberAutocomplete({
      options: [IVAN_1, IVAN_2],
      value: null,
      onChange: () => undefined,
    }) as ReactElement<Props>
  ).props;

const optionHtml = (props: Props, option: MemberAutocompleteOption): string => {
  const render = props.renderOption;
  if (!render) throw new Error('renderOption не задан');
  return renderToStaticMarkup(
    <ul>
      {render(
        { key: option.id },
        option,
        { selected: false, inputValue: '', index: 0 },
        {} as Parameters<NonNullable<Props['renderOption']>>[3],
      )}
    </ul>,
  );
};

describe('memberOptionDetail', () => {
  it('должность и email; без email — логин; пустое — null', () => {
    expect(memberOptionDetail(IVAN_1)).toBe('Кассир · ivan.p@example.com');
    expect(memberOptionDetail(IVAN_2)).toBe('ivan2');
    expect(memberOptionDetail({ user_email: ' ', user_login: null, custom_role: null })).toBeNull();
  });
});

describe('MemberAutocomplete', () => {
  it('ключ пункта — id участника, а не имя', () => {
    const props = propsOf();
    expect(props.getOptionKey?.(IVAN_1)).toBe('m1');
    expect(props.getOptionKey?.(IVAN_2)).toBe('m2');
  });

  it('тёзки: в поле одно имя, в пункте списка — имя и различающая подпись', () => {
    const props = propsOf();
    expect(props.getOptionLabel?.(IVAN_1)).toBe('Иван Петров');
    expect(props.getOptionLabel?.(IVAN_2)).toBe('Иван Петров');
    expect(htmlText(optionHtml(props, IVAN_1))).toBe('Иван Петров Кассир · ivan.p@example.com');
    expect(htmlText(optionHtml(props, IVAN_2))).toBe('Иван Петров ivan2');
  });
});
