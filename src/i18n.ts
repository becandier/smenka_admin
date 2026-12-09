import polyglotI18nProvider from 'ra-i18n-polyglot';
import russianMessages from 'ra-language-russian';

// Базовый русский словарь react-admin + наши имена ресурсов (ед. |||| мн.).
const messages = {
  ...russianMessages,
  ra: {
    ...russianMessages.ra,
    auth: {
      ...russianMessages.ra.auth,
      // Бэк принимает в это поле и логин, и email (см. authProvider.login) — стандартная
      // подпись react-admin «Имя пользователя» этого не отражает, уточняем.
      username: 'Логин или email',
    },
  },
  resources: {
    users: { name: 'Пользователь |||| Пользователи' },
    organizations: { name: 'Организация |||| Организации' },
    members: { name: 'Сотрудник |||| Сотрудники' },
    roles: { name: 'Роль |||| Роли' },
    'work-locations': { name: 'Точка |||| Точки' },
    // Переименовано в «Шаблоны чек-листов» (checklist_reports/admin.md) — маршрут
    // /checklist-templates не меняем, меняются только заголовки/крошки.
    'checklist-templates': { name: 'Шаблон чек-листа |||| Шаблоны чек-листов' },
    // Новый реестр заполненных/незаполненных экземпляров чек-листов (checklist_reports).
    'checklist-instances': { name: 'Чек-лист |||| Чек-листы' },
    'org-shifts': { name: 'Смена |||| Смены' },
    // Список штрафов организации (penalties_list).
    penalties: { name: 'Штраф |||| Штрафы' },
    'penalty-templates': { name: 'Шаблон штрафа |||| Шаблоны штрафов' },
    // Ручные начисления/удержания (manual_time_entry, payroll_adjustments).
    adjustments: { name: 'Начисление |||| Начисления' },
    // Справочник категорий ручных начислений (payroll_breakdown).
    'adjustment-categories': { name: 'Категория начислений |||| Категории начислений' },
    // Графики работы и заявки на переработку (work_schedules).
    'work-schedules': { name: 'График работы |||| Графики работы' },
    'overtime-requests': { name: 'Переработка |||| Переработки' },
    'audit-logs': { name: 'Аудит |||| Аудит' },
    // Тестирование сотрудников (employee_tests).
    'test-templates': { name: 'Тест |||| Тесты' },
    'test-assignments': { name: 'Назначение |||| Результаты тестов' },
  },
};

export const i18nProvider = polyglotI18nProvider(() => messages, 'ru', [
  { locale: 'ru', name: 'Русский' },
]);
