/** Ожидание кончилось по сроку. */
export class Expired extends Error {
  constructor() {
    super('срок ответа вышел');
  }
}

/**
 * Один срок на все ожидания обмена. По сроку сначала кончается ожидание,
 * затем прерывается `signal`: иначе ошибка прерванной модели сошла бы за её
 * сбой.
 * @see src/agent/app/deadline.test.ts
 */
export class Deadline {
  private readonly controller = new AbortController();
  private readonly expiry = Promise.withResolvers<never>();
  private readonly timer: ReturnType<typeof setTimeout>;
  private passed = false;

  constructor(ms: number) {
    this.timer = setTimeout(() => {
      this.passed = true;
      this.expiry.reject(new Expired());
      this.controller.abort();
    }, ms);
    // Срок может выйти между ожиданиями: отказ всё равно кем-то принят.
    this.expiry.promise.catch(() => {});
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get expired(): boolean {
    return this.passed;
  }

  /** Итог `start` или `Expired`, если срок вышел раньше. */
  wait<T>(start: () => T | Promise<T>): Promise<T> {
    if (this.passed) return this.expiry.promise;
    return Promise.race([start(), this.expiry.promise]);
  }

  /** Снять таймер. */
  done(): void {
    clearTimeout(this.timer);
  }
}
