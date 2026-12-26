import * as v from 'valibot';
import { EnvelopeSchema } from './envelope-schema';
import type { FeedBatch, FeedReceipt } from './feed.types';
import { FeedError } from './feed-error';
import { FEED_EVENT_BYTES } from './limits';
import { byteLength } from './page';

/** Принятое событие партии, готовое к записи. */
export type Accepted = {
  readonly eventId: string;
  readonly name: string;
  /** `null` — всем. */
  readonly app: string | null;
  readonly envelope: string;
};

const Addressee = v.union([
  v.literal('all'),
  v.strictObject({ app: v.pipe(v.string(), v.nonEmpty()) }),
]);

/** Причина отказа событию, чей `eventId` записан другим издателем. */
export const TAKEN = 'eventId занят другим издателем';

/**
 * Разбор партии до записи. Негодные имена, запуск и `eventId` — отказ всей
 * партии (`FeedError`); негодное событие — в `refused`, прочие принимаются.
 */
export function checkBatch(
  app: string,
  batch: FeedBatch,
): { accepted: Accepted[]; refused: FeedReceipt['refused'][number][] } {
  checkSender(app, batch);
  const accepted: Accepted[] = [];
  const refused: FeedReceipt['refused'][number][] = [];
  for (const { envelope, to } of batch.events) {
    const { eventId } = envelope;
    const result = accept(envelope, to);
    if (typeof result === 'string') refused.push({ eventId, reason: result });
    else accepted.push(result);
  }
  return { accepted, refused };
}

function checkSender(app: string, { run, events }: FeedBatch): void {
  if (!isName(app)) throw new FeedError('setup', 'имя приложения пусто');
  if (!isName(run)) throw new FeedError('setup', `${app}: запуск пуст`);
  for (const { from, envelope } of events) {
    if (from !== app) {
      throw new FeedError('setup', `${app}: в партии событие другого издателя`);
    }
    if (!isName(envelope?.eventId)) {
      throw new FeedError('setup', `${app}: событие без eventId`);
    }
  }
}

const isName = (value: unknown): boolean =>
  typeof value === 'string' && value !== '';

/** Строка — причина отказа; значений полей в ней нет. */
export function accept(envelope: unknown, to: unknown): Accepted | string {
  let text: string;
  let json: unknown;
  try {
    // Текстом уходит сам конверт: лишнее для схемы не срезается.
    text = JSON.stringify(envelope);
    json = JSON.parse(text);
  } catch {
    return 'не записать в JSON';
  }
  // Сверяется то, что прочтёт читатель: `undefined` и `Infinity` в JSON иные.
  const parsed = v.safeParse(EnvelopeSchema, json);
  if (!parsed.success) return 'не конверт события';
  if (byteLength(text) > FEED_EVENT_BYTES) return 'больше 256 КиБ';
  const addressee = v.safeParse(Addressee, to);
  if (!addressee.success) return 'незнакомый вид адресата';
  const { eventId, name } = parsed.output;
  const { output } = addressee;
  return {
    eventId,
    name,
    app: output === 'all' ? null : output.app,
    envelope: text,
  };
}
