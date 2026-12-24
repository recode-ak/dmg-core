/** Строит при первом обращении; и отказ помнит — второй раз не строит. */
export function once<T>(build: () => T): () => T {
  let built: { value: T } | { error: unknown } | undefined;
  return () => {
    if (built === undefined) {
      try {
        built = { value: build() };
      } catch (error) {
        built = { error };
      }
    }
    if ('error' in built) throw built.error;
    return built.value;
  };
}
