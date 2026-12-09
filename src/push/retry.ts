// Повтор автоматической регистрации устройства (PushProvider): сбой сети, 5xx или таймаут — повтор
// через паузы REGISTRATION_RETRY_DELAYS_MS (1, 5 и 15 минут); 4xx — без повторов до перезагрузки или
// явного включения (model.ts → registrationFailure). После размонтирования провайдера (выход)
// повтор не планируется, а уже запланированный не выполняется.
import { REGISTRATION_RETRY_DELAYS_MS, registrationFailure } from './model';

export interface RegistrationRetry {
  // Повторы запрещены (4xx).
  readonly blocked: boolean;
  // Перед попыткой регистрации: запланированный повтор больше не нужен.
  cancel(): void;
  // Попытка удалась: следующая серия сбоев снова начнётся с первой паузы.
  succeeded(): void;
  // Попытка не удалась: запланировать rerun по следующей паузе или запретить повторы.
  failed(error: unknown, rerun: () => void): void;
  // Явное включение пользователем: счётчик пауз и запрет сбрасываются.
  reset(): void;
  // Провайдер смонтирован или размонтирован. Монтирование снимает признак явно: StrictMode
  // размонтирует и монтирует эффекты повторно с тем же состоянием.
  attach(): void;
  detach(): void;
}

export const createRegistrationRetry = (
  delays: readonly number[] = REGISTRATION_RETRY_DELAYS_MS,
): RegistrationRetry => {
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let blocked = false;
  let disposed = false;
  const cancel = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    get blocked() {
      return blocked;
    },
    cancel,
    succeeded: () => {
      attempt = 0;
    },
    failed: (error, rerun) => {
      const failure = registrationFailure(error);
      if (failure === 'permanent') blocked = true;
      if (failure !== 'retry' || disposed) return;
      const delay = delays[attempt];
      if (delay === undefined) return;
      attempt += 1;
      cancel();
      timer = setTimeout(() => {
        timer = null;
        if (!disposed) rerun();
      }, delay);
    },
    reset: () => {
      cancel();
      attempt = 0;
      blocked = false;
    },
    attach: () => {
      disposed = false;
    },
    detach: () => {
      disposed = true;
      cancel();
    },
  };
};
