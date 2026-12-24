import { REDACTED } from '#core/kernel/schema/sensitive-mask';
import type { Timestamp } from '#core/kernel/time/timestamp';

/** Что пакет знает о спросившем: имя и пояс, в котором он живёт. */
export type AgentAsker = {
  readonly name?: string;
  readonly timeZone: string;
};

/** Переводы строк и управляющие знаки: имя вводит человек. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

/** Знаки направления письма и теги: невидимы, а текст переворачивают и прячут. */
const HIDDEN = /[\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/gu;

const NAME_LIMIT = 100;

const FORGOTTEN =
  'Прежних сообщений разговора у тебя нет. Опирается вопрос на них — скажи, что прежний разговор уже забыт, и переспроси.';

/** `system` обращения к модели: слова продукта первыми, затем свои. */
export function agentSystem(
  prompt: string,
  now: Timestamp,
  { name, timeZone }: AgentAsker,
  forgotten = false,
): string {
  const at = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone,
  }).format(now);
  const visible = (name ?? '').replace(HIDDEN, '').replace(BREAKS, ' ');
  const shown = Array.from(visible).slice(0, NAME_LIMIT).join('').trim();
  return [
    prompt,
    '',
    `Сейчас: ${at} (${timeZone}).`,
    ...(shown === '' ? [] : [`Спрашивает: ${shown}.`]),
    `${REDACTED} в данных — скрытое значение: скажи, что его не видишь, и не угадывай.`,
    ...(forgotten ? [FORGOTTEN] : []),
  ].join('\n');
}
