import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { listenPushClicks } from './push/clickBridge';
import { retryPendingPushUnsubscribe } from './push/session';

// Нажатие на push при открытой вкладке (web_push): до рендера, чтобы не пропустить сообщение SW.
listenPushClicks();
// Отписка от FCM, которую не дописал прошлый выход (сеть упала), — до регистрации нового входа.
void retryPendingPushUnsubscribe().catch(() => undefined);

const container = document.getElementById('root');
if (container) {
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
