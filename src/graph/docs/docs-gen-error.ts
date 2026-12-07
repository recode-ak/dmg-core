/** Отказ генератора состояния (D-121): неверное объявление `docs()` или коллизия путей. */
export class DocsGenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocsGenError';
  }
}
