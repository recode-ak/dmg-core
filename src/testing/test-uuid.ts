import { createHash } from 'node:crypto';

/** Верхняя граница `n`: последние 12 hex-знаков uuid. */
const LIMIT = 2 ** 48;
const PREFIX = /^[0-9a-f]{8}$/;

/**
 * Детерминированный uuid v4 для тестов. Число: `<prefix>-0000-4000-8000-<n>`,
 * `n` — 12 hex-знаков. Ключ (`'person:olga'`): uuid из sha256 ключа, четвёртая
 * группа начинается с `a` или `b` — с числовым видом (`8000`) не совпадёт.
 * Неверный `n`, `prefix` или пустой ключ — исключение (ошибка теста).
 */
export function testUuid(key: string): string;
export function testUuid(n: number, prefix?: string): string;
export function testUuid(n: number | string, prefix = '00000000'): string {
  if (typeof n === 'string') return keyUuid(n);
  if (!Number.isInteger(n) || n < 0 || n >= LIMIT)
    throw new Error(`testUuid: n — целое от 0 до 2^48 − 1, получено ${n}`);
  if (!PREFIX.test(prefix))
    throw new Error(`testUuid: prefix — 8 hex-знаков, получено ${prefix}`);
  return `${prefix}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

function keyUuid(key: string): string {
  if (key === '') throw new Error('testUuid: ключ — непустая строка');
  const hex = createHash('sha256').update(key).digest('hex');
  // Вариант RFC 4122 с первым знаком a или b: числовой вид — всегда 8.
  const variant = (0xa | (Number.parseInt(hex[16] ?? '0', 16) & 1)).toString(
    16,
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}
