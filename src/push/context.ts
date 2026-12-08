// Состояние push этого браузера для плашки и переключателя (PushProvider → usePush).
import { createContext, useContext } from 'react';
import type { PushUiState } from './model';

// available: false — плашки и переключателя нет, админка работает как без push.
export interface PushContextValue extends PushUiState {
  busy: boolean;
  enable: () => Promise<void>;
  disable: () => Promise<void>;
  dismissBanner: () => void;
}

const noop = () => Promise.resolve();

export const PushContext = createContext<PushContextValue>({
  available: false,
  permission: 'default',
  registered: false,
  disabledByUser: false,
  bannerSnoozed: false,
  busy: false,
  enable: noop,
  disable: noop,
  dismissBanner: () => undefined,
});

export const usePush = (): PushContextValue => useContext(PushContext);
