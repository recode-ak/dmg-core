/**
 * Пауза после вызова, не дождавшегося ответа: пока она идёт, к сервису не
 * ходят; вышла — идёт один, и его исход решает, пускать ли остальных (D-183).
 */
export class ServicePause {
  private until: number | undefined;
  /** Сколько раз сервис давал о себе знать: метка вызова. */
  private answers = 0;

  constructor(
    private readonly pauseMs: number,
    private readonly timeoutMs: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Метка вызова; undefined — пауза, к сервису не идти. */
  enter(): number | undefined {
    if (this.until === undefined) return this.answers;
    const now = this.now();
    if (now < this.until) return undefined;
    // Идёт один; пока он висит, даже дольше паузы, второй не пускается.
    this.until = now + Math.max(this.pauseMs, this.timeoutMs);
    return this.answers;
  }

  /** Сервис ответил или отказал не по сроку: паузы нет, прежние метки устарели. */
  clear(): void {
    this.answers += 1;
    this.until = undefined;
  }

  /** Вызов не дождался; true — пауза поставлена, false — метка устарела. */
  expire(mark: number): boolean {
    if (mark !== this.answers) return false;
    // Не укорачивать срок, отданный идущей пробе, когда `pauseMs` меньше `timeoutMs`.
    this.until = Math.max(this.until ?? 0, this.now() + this.pauseMs);
    return true;
  }
}
