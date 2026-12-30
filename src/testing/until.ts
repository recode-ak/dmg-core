/** Сторож от вечного висения, а не проверяемый срок: занятая машина укладывается. */
const GUARD_MS = 30_000;

/** Ждёт условие, опрашивая его; не наступило за полминуты — исключение. */
export async function until(
  condition: () => boolean | Promise<boolean>,
  what: () => string = () => 'условие не наступило',
): Promise<void> {
  const deadline = performance.now() + GUARD_MS;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error(what());
    await Bun.sleep(2);
  }
}
