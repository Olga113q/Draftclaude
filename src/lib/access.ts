/**
 * Уровень доступа: full — основной код, guest — гостевой (друзья): только просмотр.
 * Гость не меняет общие данные (сервер это и не примет), у него нет вкладок «Соло» и «Данные»
 * и кнопок редактирования команд.
 */
import { useSyncExternalStore } from 'react';

export type Role = 'full' | 'guest';
const KEY = 'cmdraft:role';

let role: Role = (() => {
  try {
    return localStorage.getItem(KEY) === 'guest' ? 'guest' : 'full';
  } catch {
    return 'full';
  }
})();
const listeners = new Set<() => void>();

export function setRole(r: Role) {
  role = r;
  try {
    localStorage.setItem(KEY, r);
  } catch {
    /* ignore */
  }
  listeners.forEach(f => f());
}

export const isGuest = () => role === 'guest';

export function useGuest(): boolean {
  return useSyncExternalStore(
    cb => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => role === 'guest',
  );
}
