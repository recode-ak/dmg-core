// Файл, который сервер отдаёт готовым: берётся в проект вместе с сервером.

/** Готовый ответ: тело и заголовки. */
export type PageFile = {
  readonly body: string | Uint8Array<ArrayBuffer>;
  readonly headers: Readonly<Record<string, string>>;
};

const file =
  (cache: string) =>
  (body: PageFile['body'], type: string): PageFile => ({
    body,
    headers: {
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cache,
    },
  });

/** Имя несёт хеш содержимого: браузер второй раз не спрашивает. */
export const lastingFile = file('public, max-age=31536000, immutable');

/** Имя постоянно: каждый раз с сервера. */
export const freshFile = file('no-store');

/** Восемь знаков от содержимого — в имя файла. */
export const contentHash = (body: PageFile['body']): string =>
  new Bun.CryptoHasher('sha256').update(body).digest('hex').slice(0, 8);
