/** Логгер бросил — писать некуда, а события ждать не должны. */
export function quietly(say: () => void): void {
  try {
    say();
  } catch {}
}
