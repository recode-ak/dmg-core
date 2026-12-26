/**
 * Отказ шины: `setup` — неверно настроено (имена, партия), `unavailable` —
 * издателя нет на связи, `tooLarge` — запрос не влез в предел. В `reason` —
 * только имена и `eventId`.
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
