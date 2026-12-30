import { resolve } from 'node:path';

// Скрипт темы в `<head>`: берётся в проект вместе с сервером, собирается из
// `page-kit`. Встроенный, а не файлом: лишний запрос задержал бы отрисовку, а
// на «Нет связи» взять его неоткуда.

export type ThemeScript = {
  /** Текст тега `<script>` как есть. */
  readonly text: string;
  /** `'sha256-…'` в кавычках политики. */
  readonly hash: string;
};

/** Хеш встроенного текста для политики содержимого. */
export const inlineHash = (text: string): string =>
  `'sha256-${new Bun.CryptoHasher('sha256').update(text).digest('base64')}'`;

/**
 * Один текст всем; не собрался — бросок.
 * @see ./theme-script.test.ts
 */
export const themeScript = async (): Promise<ThemeScript> => {
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, '../page-kit/theme-first.entry.ts')],
    target: 'browser',
    format: 'iife',
    minify: true,
  });
  const text = (await built.outputs[0]?.text())?.trim() ?? '';
  if (!built.success || text === '') {
    throw new Error('Сборка скрипта темы не удалась');
  }
  return { text, hash: inlineHash(text) };
};
