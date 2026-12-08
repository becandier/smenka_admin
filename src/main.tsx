import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { listenPushClicks } from './push/clickBridge';

// Нажатие на push при открытой вкладке (web_push): до рендера, чтобы не пропустить сообщение SW.
listenPushClicks();

const container = document.getElementById('root');
if (container) {
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
