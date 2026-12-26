/** Читатель остановлен или ждать нельзя (`catchUp`): разматывает цикл. */
export class Halted extends Error {
  override readonly name = 'Halted';
}

/**
 * Ждёт `work`, пока не пришла остановка: тогда — `Halted`, а поздний исход
 * отбрасывается. Саму работу не прерывает.
 */
export function halting<T>(work: Promise<T>, stopped: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Halted());
    if (stopped.aborted) abort();
    else stopped.addEventListener('abort', abort, { once: true });
    work
      .then(resolve, reject)
      .finally(() => stopped.removeEventListener('abort', abort));
  });
}

/** Пауза таймером; остановка прерывает её и снимает таймер. */
export function pause(ms: number, stopped: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (stopped.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      stopped.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    stopped.addEventListener('abort', done);
  });
}
