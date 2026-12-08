// public/firebase-messaging-sw.js не собирается Vite и не может импортировать модули приложения:
// версия compat-скриптов, конфиг Firebase и протокол нажатия в нём — копии. Тест держит копии
// согласованными с источниками. Поведение SW (показ, нажатие) проверяется вручную в Chrome —
// см. web_push/STATUS.md.
import { describe, expect, it } from 'vitest';
import { SDK_VERSION } from '@firebase/app';
import swSource from '../../public/firebase-messaging-sw.js?raw';
import packageJson from '../../package.json';
import { FIREBASE_WEB_CONFIG } from '../config';
import { PUSH_CLICK_MESSAGE, PUSH_SW_PATH, pushOpenPath } from './model';

const constant = (name: string): string | undefined =>
  new RegExp(`const ${name} = '([^']*)';`).exec(swSource)?.[1];

// Объектный литерал FIREBASE_CONFIG из SW → JSON (ключи без кавычек, строки в одинарных).
const swFirebaseConfig = (): unknown => {
  const literal = /const FIREBASE_CONFIG = (\{[\s\S]*?\});/.exec(swSource)?.[1];
  if (!literal) return null;
  const json = literal
    .replace(/^(\s*)(\w+):/gm, '$1"$2":')
    .replace(/'/g, '"')
    .replace(/,\s*\}/, '}');
  return JSON.parse(json);
};

describe('firebase-messaging-sw.js', () => {
  it('compat-скрипты той же версии, что SDK в бандле, а пакеты SDK закреплены точно', () => {
    // SDK_VERSION @firebase/app — версия релиза Firebase JS SDK (та, что у compat-скриптов
    // на gstatic), а не собственная версия пакета.
    expect(constant('FIREBASE_VERSION')).toBe(SDK_VERSION);
    const deps: Record<string, string> = packageJson.dependencies;
    expect(deps['@firebase/app']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(deps['@firebase/messaging']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(deps.firebase).toBeUndefined();
  });

  it('конфиг Firebase совпадает с FIREBASE_WEB_CONFIG', () => {
    expect(swFirebaseConfig()).toEqual(FIREBASE_WEB_CONFIG);
  });

  it('тип сообщения о нажатии совпадает с тем, что слушает страница', () => {
    expect(constant('PUSH_CLICK_MESSAGE')).toBe(PUSH_CLICK_MESSAGE);
  });

  it('лежит по пути, который регистрирует страница, и открывает маршрут /push/:id', () => {
    expect(PUSH_SW_PATH).toBe('/firebase-messaging-sw.js');
    expect(pushOpenPath('id')).toBe('/push/id');
    expect(swSource).toContain('`/push/${encodeURIComponent(notificationId)}`');
    expect(swSource).toContain('self.clients.openWindow(`/#${path}`)');
  });
});
