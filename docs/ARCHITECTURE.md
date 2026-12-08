# Архитектура времени

API timestamps — UTC-моменты. Их отображение выполняется только через `src/utils/time.ts` с явным `TimeContext`.

- `organizationTime(IANA)` — события организации: смены, паузы, графики, чек-листы/фото, штрафы, начисления, ставки, payroll и тесты сотрудников. DTO-поле `organization_timezone` имеет приоритет; экран текущей организации — rolling fallback.
- `deviceTime()` — персональные и платформенные даты: аудит, пользователи, платежи, подписки и организации платформы.
- `utcBoundsForCalendarDay()` строит включительные UTC-границы календарного дня в переданном контексте. Он не предполагает 24 часа и корректен на DST-переходах.

Feature-код не создаёт `Intl.DateTimeFormat` и не вызывает date-local `toLocale*`. ESLint запрещает это вне `src/utils/time.ts`; `src/utils/dates.ts` остаётся низкоуровневым адаптером wall-time форм, а `format.ts`/`files.ts` содержат только числовую локализацию.

# Пересечение рабочих зон (WorkLocation)

Предупреждение о пересечении зон в форме точки (`shift_start_location_choice/admin.md`) считается на клиенте, без отдельного эндпоинта — `work-locations` уже ORG_CLIENT-ресурс (`providers/dataProvider.ts`), весь список точек организации грузится целиком.

- `src/utils/geo.ts` — чистая геометрия: `haversineDistanceMeters` (формула идентична бэку, `smenka_back/src/app/utils/geo.py`) и `zonesIntersect(distance, r1, r2) = distance < r1 + r2`. Касание (`distance === r1 + r2`) пересечением не считается.
- `findIntersectingLocations(candidate, locations, excludeId?)` — точки организации, чья зона пересекается с кандидатом. `excludeId` — id редактируемой точки, чтобы она не попадала в список пересечений сама с собой; при создании точки id ещё нет, исключать нечего.
- `LocationIntersectionWarning` (`src/resources/workLocations.tsx`) реактивно (react-hook-form `useWatch` на `latitude`/`longitude`/`radius_meters`) пересчитывает список и рендерит `Alert severity="warning"` с перечислением всех пересекающихся точек. Предупреждение не блокирует сохранение — валидацию полей не затрагивает.

# Уведомления пользователя (checklist_notifications)

Лента in-app уведомлений текущего пользователя (`/api/v1/notifications`, адресат — сам пользователь, организация в пути не нужна). Методы — в `providers/dataProvider.ts` (`getNotifications`, `getUnreadNotificationsCount`, `markNotificationRead`, `markAllNotificationsRead`), всё остальное — `src/notifications/`.

- `model.ts` — разбор ответа по форме (`parseNotification`/`parseNotificationPage`/`parseUnreadCount`): после разлогина обёртка `useDataProvider` отдаёт заглушку. Организация уведомления — `organization_id` ответа, иначе `payload.organization_id`.
- `navigation.ts` — `resolveNotificationTarget(n, permissions, currentOrgId)`: по типу — упорядоченный список экранов-кандидатов, берётся первый, доступный в организации уведомления (`access.hasCabinet` + `canAccessTarget`, та же модель, что у меню). Нет кандидатов или прав — только отметка прочитанным.

  | type | Экран |
  |---|---|
  | `checklist_reminder`, `checklist_overdue` | карточка экземпляра `/checklist-instances/{shift_id}:{checklist_instance_ids[0]}/show`; без права на журнал чек-листов — карточка смены |
  | `checklist_incomplete` | карточка смены `/org-shifts/{shift_id}/show` (там все чек-листы смены); без права на журнал смен — карточка первого экземпляра |
  | `subscription_expiring`, `subscription_suspended` | «Тариф» (только полный администратор) |
  | `shift_manual_changed` | карточка смены (грузится с `include_deleted=true`, открывается и удалённая) |
  | `payroll_adjustment_changed` | реестр «Начисления» (отдельной карточки нет) |
  | `test_assigned`, незнакомый тип | без навигации (тест проходят в мобилке) |

  Уведомление другой организации ведёт туда с переключением через `utils/useSwitchOrg.ts` — общий путь `selectOrg` → `redirect` → `refresh` для `OrgSwitcher`, «Открыть кабинет» в списке организаций и уведомлений; без кабинета в ней — без навигации. Составной id экземпляра в ссылке — `utils/checklistInstanceId.ts` (его же используют getList/getOne реестра в dataProvider). Организация не указана (`shift_manual_changed`, `payroll_adjustment_changed` — бэк не отдаёт `organization_id`) — считается текущей, только если других организаций у пользователя нет; иначе переход неоднозначен и выполняется только отметка прочитанным. В списке у чужой организации — метка с её названием.
- `hooks.ts` — общий кэш react-query (`['notifications', …]`). Счётчик непрочитанных опрашивает только колокольчик (`useUnreadNotificationsCount()`): `refetchInterval` 60 с не срабатывает в скрытой вкладке (focusManager = Page Visibility API), при возврате во вкладку — `refetchOnWindowFocus`, фокус окна при видимой вкладке — свой слушатель `focus`. Ошибка — одна нотификация на серию неудач и только от колокольчика (список показывает ошибку у себя), колокольчик без бейджа. Клик: `POST /read` → инвалидация кэша → навигация.
- `NotificationBell.tsx` (в `layout/Layout.tsx`, виден всем вошедшим), `NotificationsPage.tsx` (custom route `/notifications` без `RequireAccess`), `NotificationList.tsx` — общий презентационный список и `NotificationFeed` (загрузка / ошибка / пусто / список). Время — относительное, по времени устройства (`format.ts`). Клик: без перехода — перечитываются список и счётчик; с переходом — список помечается устаревшим без запроса, счётчик перечитывается.

# Правила уведомлений шаблона чек-листа

Блок «Уведомления» в создании и редактировании шаблона (`resources/checklistNotificationRulesBlock.tsx`), логика — `resources/checklistNotificationRules.ts`: `rulesFromApi` (сортировка по `position`) ↔ `rulesToApi` (порядок = position, `id` только у сохранённых), клиентская валидация (1..1440 мин, дубль `(anchor, offset_minutes, recipient)`, не больше 5), ошибки по `error.code` с подсветкой строк.

- Создание: правила уходят полем `notification_rules` в `POST`.
- Редактирование: своя кнопка «Сохранить уведомления» — `PATCH` с полным списком, после него перечитывается только шаблон. Черновик сбрасывается перемонтированием по ключу (контрактный вид серверных правил) — только когда правила на сервере реально изменились: сохранение других секций экрана не теряет несохранённые правки.
- В списке шаблонов индикатор «🔔 N» — пометка в столбце «Название» (`notification_rules` или `notification_rules_count`), а не отдельный, почти всегда пустой столбец.
- Настройка `checklist_incomplete_notify` — в карточке «Чек-листы» настроек организации.

# Push-уведомления в браузере (web_push)

Push повторяет ленту уведомлений: FCM через Firebase JS SDK — пакеты `@firebase/app` и `@firebase/messaging` из релиза 13.4.0, версии закреплены точно (зонтичный `firebase` тянул Firestore с gRPC и `@types/node`, из-за чего Node-глобалы проходили typecheck), отдельная подписка админки (`app: "admin"`, `platform: "web"`). Код — `src/push/`, ТЗ — `smenka/docs/tasks/web_push/admin.md`.

- **Ленивая загрузка.** SDK импортирует только `push/firebase.ts`, динамически: чанк грузится после входа, если браузер умеет push (`serviceWorker`, `PushManager`, `Notification`) и `GET /push/config` вернул `enabled: true`. Точная проверка — `isSupported()`. Иначе плашки и переключателя нет.
- **Конфиг.** Web-конфиг Firebase — `FIREBASE_WEB_CONFIG` в `config.ts`: публичные значения, тот же web-конфиг, что у мобилки, проект один на все окружения, поэтому без `VITE_*`. VAPID-ключ — только из `/push/config` (`web_vapid_key`).
- **Service worker** — `public/firebase-messaging-sw.js`, обычный скрипт без сборки: compat-скрипты с gstatic той же версии релиза, что `SDK_VERSION` из `@firebase/app`. Путь и scope — умолчания SDK (`/firebase-messaging-sw.js`, `/firebase-cloud-messaging-push-scope`): `deleteToken()` без `getToken()` в той же сессии регистрирует SW по умолчанию, и это должен быть тот же файл, поэтому конфиг зашит в SW, а не передаётся в URL. SW окнами не управляет и fetch не перехватывает. Версию, конфиг и тип сообщения сверяет `push/serviceWorker.test.ts`. nginx отдаёт файл с `no-cache`. При обновлении SDK меняются оба пакета (версии из одного релиза, см. `dependencies` пакета `firebase` нужной версии) и `FIREBASE_VERSION` в SW — тест упадёт, если версии разойдутся.
- **Регистрация SW перед `getToken`** — своя, с ожиданием активации (`whenActive`, таймаут 10 с): с переданной регистрацией SDK активации не ждёт, и первое включение в свежем браузере падало бы на `pushManager.subscribe`. `navigator.serviceWorker.ready` не подходит: SW на узком scope страницей не управляет.
- **Показ** — только data-сообщения (`backend.md` P5). Есть видимая вкладка админки — SDK в SW не показывает push и передаёт его странице (`onMessage`), `PushProvider` сразу перечитывает кэш `['notifications']` (счётчик колокольчика и открытые списки). Видимых вкладок нет — `onBackgroundMessage` показывает уведомление: заголовок, текст, `tag` (одинаковый заменяет прежнее), `timestamp` из data, иконка `/icon-192.png`. Исключение — WebKit (Safari на macOS, любые браузеры на iOS): push без показа он считает тихим и отзывает подписку, поэтому свой обработчик `push` в SW показывает уведомление и при видимой вкладке (правило `mustShowEveryPush` — то же, что в SW мобилки).
- **Нажатие.** Окно админки открыто — SW делает `postMessage({type: 'smenka:push-click', notification_id})` и `focus()`; `push/clickBridge.ts` (ставится в `main.tsx` до рендера) переводит hash на `/push/:id`. Окна нет — SW открывает `/#/push/<id>`; без входа react-admin вернёт туда после логина. Маршрут `PushOpenPage` (custom route без `RequireAccess`): `GET /notifications/{id}` → `useOpenNotification(n, {replace: true})` — отметка прочитанным и переход по `notifications/navigation.ts`, включая переключение организации (`useSwitchOrg(..., {replace})`), запись `/push/:id` заменяется в истории. 404 `NOTIFICATION_NOT_FOUND`, уведомление без экрана или ошибка — страница «Уведомления».
- **Регистрация устройства** (`push/device.ts`, `PushProvider`): `getToken({vapidKey, serviceWorkerRegistration})` → `POST /push/devices` → `{id, token}` в localStorage. Автоматически — при открытии админки, если разрешение выдано и пользователь не выключил push, и повторно при возврате в вкладку, открытую больше суток. Регистрация, выключение и отписка при выходе идут под Web Lock `smenka-admin-push` (вкладки по очереди); автоматическая регистрация перечитывает флаг «выключено пользователем» под блокировкой, чтобы не отменить выключение из другой вкладки.
- **Флаг «выключено пользователем»** — по пользователю (правило для обоих клиентов): `{"<userId>": true}` в localStorage (`smenka_admin_push_disabled_users`), `userId` — id профиля из `getIdentity`. Выход флаг не сбрасывает: выключение пользователем A не мешает автоматической регистрации B в том же браузере, а A после повторного входа остаётся без push. Пока профиль не загружен, push недоступен.
- **Выход** (правило для обоих клиентов) — `authProvider.logout` передаёт `push_token` в `POST /auth/logout`, стирает устройство локально и при любом выходе отписывает браузер от FCM (`forgetPushSubscription` → `deleteToken()`, фоном, без ожидания). Если сервер о выходе не узнал (сессия уже мертва или запрос не прошёл), следующая отправка получит `UNREGISTERED`, и бэк удалит устройство сам. SW нашего scope нет — push в браузере не включали, SDK не грузится. Разрешение браузера и флаг «выключено пользователем» выход не трогает.
- **Плашка и переключатель** — чистые правила в `push/model.ts` (`shouldShowPushBanner`, `isBannerSnoozed`, `pushToggleState`). Плашка `PushBanner` в `Layout`: push доступен, `permission == default`, «Не сейчас» откладывает на 7 дней. Переключатель `PushToggle` — в popover колокольчика: скрыт, если push недоступен; `denied` — неактивен с подсказкой; включён — есть разрешение и устройство. Системный запрос разрешения — только по нажатию и до первого `await`. Смена разрешения отслеживается через Permissions API и при возврате во вкладку, изменения в других вкладках — по событию `storage`.
- **CSP.** У админки CSP нет (ни в `index.html`, ни в Caddy). Если её введут: `connect-src` для `https://firebaseinstallations.googleapis.com` и `https://fcmregistrations.googleapis.com`, а для SW (CSP из заголовков его ответа) — `script-src https://www.gstatic.com` под `importScripts`.
