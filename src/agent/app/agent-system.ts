import { REDACTED } from '#core/kernel/schema/sensitive-mask';
import type { Timestamp } from '#core/kernel/time/timestamp';

/** Что пакет знает о спросившем: имя и пояс, в котором он живёт. */
export type AgentAsker = {
  readonly name?: string;
  readonly timeZone: string;
};

/** Переводы строк и управляющие знаки: имя вводит человек. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

const NAME_LIMIT = 100;

/** `system` обращения к модели: слова продукта первыми, затем свои. */
export function agentSystem(
  prompt: string,
  now: Timestamp,
  { name, timeZone }: AgentAsker,
): string {
  const at = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone,
  }).format(now);
  const shown = Array.from((name ?? '').replace(BREAKS, ' '))
    .slice(0, NAME_LIMIT)
    .join('')
    .trim();
  return [
    prompt,
    '',
    `Сейчас: ${at} (${timeZone}).`,
    ...(shown === '' ? [] : [`Спрашивает: ${shown}.`]),
    `${REDACTED} в данных — скрытое значение: скажи, что его не видишь, и не угадывай.`,
  ].join('\n');
}
