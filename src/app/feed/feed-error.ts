/**
 * Отказ шины: `setup` — неверно настроено (имена, партия, адрес),
 * `unavailable` — издателя нет на связи или не ответила сама шина, `tooLarge` —
 * запрос не влез в предел. Значений полей события в `reason` нет.
 */
export class FeedError extends Error {
  override readonly name = 'FeedError';

  constructor(
    readonly kind: 'setup' | 'unavailable' | 'tooLarge',
    readonly reason: string,
  ) {
    super(reason);
  }
}
