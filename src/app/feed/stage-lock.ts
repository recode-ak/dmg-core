import { Halted } from './halt';

type Waiter = { readonly exclusive: boolean; grant(): void };

/**
 * Замок этапов «общий / исключительный». Очередь — по порядку прихода, поэтому
 * поток общих не обгоняет ждущего исключительного.
 */
export class StageLock {
  private shared = 0;
  private alone = false;
  private readonly queue: Waiter[] = [];

  /** Ответ отпускает замок; остановка в ожидании — `Halted`. */
  acquire(exclusive: boolean, stopped: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      if (stopped.aborted) {
        reject(new Halted());
        return;
      }
      const abort = () => {
        this.queue.splice(this.queue.indexOf(waiter), 1);
        reject(new Halted());
        this.grantNext();
      };
      const waiter: Waiter = {
        exclusive,
        grant: () => {
          stopped.removeEventListener('abort', abort);
          resolve(this.take(exclusive));
        },
      };
      stopped.addEventListener('abort', abort, { once: true });
      this.queue.push(waiter);
      this.grantNext();
    });
  }

  private take(exclusive: boolean): () => void {
    if (exclusive) this.alone = true;
    else this.shared += 1;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (exclusive) this.alone = false;
      else this.shared -= 1;
      this.grantNext();
    };
  }

  private grantNext(): void {
    for (;;) {
      const next = this.queue[0];
      if (next === undefined || this.alone) return;
      if (next.exclusive && this.shared > 0) return;
      this.queue.shift();
      next.grant();
    }
  }
}
