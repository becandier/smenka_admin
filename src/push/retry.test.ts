import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PushTimeoutError } from './model';
import { createRegistrationRetry } from './retry';

const MIN = 60_000;
const badGateway = { status: 502 };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('повтор автоматической регистрации', () => {
  it('сбой сети, 5xx и таймаут — повторы через 1, 5 и 15 минут, дальше без таймера', () => {
    const retry = createRegistrationRetry();
    const rerun = vi.fn();
    retry.failed(badGateway, rerun);
    vi.advanceTimersByTime(MIN - 1);
    expect(rerun).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(rerun).toHaveBeenCalledTimes(1);

    retry.failed(new PushTimeoutError('getToken'), rerun);
    vi.advanceTimersByTime(5 * MIN);
    expect(rerun).toHaveBeenCalledTimes(2);

    retry.failed(badGateway, rerun);
    vi.advanceTimersByTime(15 * MIN);
    expect(rerun).toHaveBeenCalledTimes(3);

    retry.failed(badGateway, rerun);
    expect(vi.getTimerCount()).toBe(0);
    expect(retry.blocked).toBe(false);
  });

  it('удачная попытка начинает серию сбоев заново с первой паузы', () => {
    const retry = createRegistrationRetry();
    const rerun = vi.fn();
    retry.failed(badGateway, rerun);
    vi.advanceTimersByTime(MIN);
    retry.succeeded();
    retry.failed(badGateway, rerun);
    vi.advanceTimersByTime(MIN);
    expect(rerun).toHaveBeenCalledTimes(2);
  });

  it('4xx — повторы запрещены до явного включения', () => {
    const retry = createRegistrationRetry();
    retry.failed({ status: 422 }, vi.fn());
    expect(retry.blocked).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    retry.reset();
    expect(retry.blocked).toBe(false);
  });

  it('прочие ошибки — без таймера и без запрета (повтор при возврате во вкладку)', () => {
    const retry = createRegistrationRetry();
    retry.failed(new Error('permission-blocked'), vi.fn());
    expect(vi.getTimerCount()).toBe(0);
    expect(retry.blocked).toBe(false);
  });

  it('попытка перед таймером снимает запланированный повтор', () => {
    const retry = createRegistrationRetry();
    const rerun = vi.fn();
    retry.failed(badGateway, rerun);
    retry.cancel();
    vi.advanceTimersByTime(15 * MIN);
    expect(rerun).not.toHaveBeenCalled();
  });

  it('после размонтирования запланированный повтор не выполняется', () => {
    const retry = createRegistrationRetry();
    const rerun = vi.fn();
    retry.attach();
    retry.failed(badGateway, rerun);
    retry.detach();
    vi.advanceTimersByTime(15 * MIN);
    expect(rerun).not.toHaveBeenCalled();
  });

  it('регистрация завершилась сбоем уже после размонтирования — повтор не планируется', () => {
    const retry = createRegistrationRetry();
    const rerun = vi.fn();
    retry.attach();
    retry.detach();
    retry.failed(badGateway, rerun);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(15 * MIN);
    expect(rerun).not.toHaveBeenCalled();
  });

  it('StrictMode: повторное монтирование с тем же состоянием снова разрешает повторы', () => {
    const retry = createRegistrationRetry();
    const rerun = vi.fn();
    retry.attach();
    retry.detach();
    retry.attach();
    retry.failed(badGateway, rerun);
    vi.advanceTimersByTime(MIN);
    expect(rerun).toHaveBeenCalledTimes(1);
  });
});
