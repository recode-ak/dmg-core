import type { DomainError } from '#core/kernel/errors/error';

/** Отказ, который может пройти сам: сбой, сервис не ответил, запись опередили. */
export function isTemporary({ kind, code }: DomainError): boolean {
  return kind === 'internal' || code === 'VERSION_CONFLICT';
}
