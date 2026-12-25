/**
 * Отказ `FeedSource.read`: `setup` — неверно настроено (адрес, имя, нет
 * ленты), `unavailable` — издатель не ответил. Любое другое исключение порта
 * читатель считает `unavailable`. В `reason` тела ответа нет.
 */
export class FeedSourceError extends Error {
  override readonly name = 'FeedSourceError';

  constructor(
    readonly kind: 'setup' | 'unavailable',
    readonly reason: string,
  ) {
    super(reason);
  }
}
