import type { PageWords } from '../page-kit/page-words.types';

/** Слова каркаса: в разметке `.svelte` слов нет. */
export const SHELL_WORDS = {
  name: 'Библиотека',
  menu: 'Разделы',
  offline: 'Нет связи',
  trying: 'Нет связи. Пробуем соединиться',
  unsent: 'Связь вернулась. Нажатое без неё не отправлено',
  dataAt: 'Данные на',
  signedOut: 'Вход закончился',
  outdated: 'Вышло обновление',
  update: 'Обновить',
  open: 'Открыть',
  hide: 'Скрыть',
  close: 'Закрыть',
  unavailable: 'Сейчас недоступно',
  later: 'Попробуй позже',
  retry: 'Повторить',
  loading: 'Загружаем',
  slow: 'Загружаем дольше обычного',
  opens: 'Откроется, когда она появится',
  signIn: 'Войди, чтобы открыть',
  notes: 'Уведомления',
  more: 'ещё',
  hideAll: 'Скрыть все',
  onlyHere:
    'Здесь только то, что пришло, пока страница была открыта и на связи',
  absent: 'Такой страницы нет',
  home: 'К началу',
  telegram: 'Войти через Telegram',
} as const satisfies PageWords & Record<'name' | 'menu' | 'telegram', string>;
