/** Сигнал, считающий висящих слушателей: цикл ждёт на нём тысячи раз. */
export function counted() {
  const halt = new AbortController();
  const listeners = new Set<unknown>();
  const add = halt.signal.addEventListener.bind(halt.signal);
  const remove = halt.signal.removeEventListener.bind(halt.signal);
  halt.signal.addEventListener = (...args: Parameters<typeof add>) => {
    listeners.add(args[1]);
    add(...args);
  };
  halt.signal.removeEventListener = (...args: Parameters<typeof remove>) => {
    if (args[0] === 'abort') listeners.delete(args[1]);
    remove(...args);
  };
  return { halt, listeners };
}
