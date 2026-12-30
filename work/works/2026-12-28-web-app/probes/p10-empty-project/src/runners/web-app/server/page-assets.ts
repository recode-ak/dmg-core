import { basename } from 'node:path';
import { contentHash, lastingFile, type PageFile } from './page-files';
import { SvelteBuild } from './svelte-build';
import { type ThemeScript, themeScript } from './theme-script';

// Сборка клиента страницы: берётся в проект файлом вместе с `svelte-build.ts`.

/** Что сервер отдаёт странице. */
export type PageAssets = {
  /** Путь входного куска — `/_app-<хеш>.js`. */
  readonly entry: string;
  /** Путь листа стилей — `/_app-<хеш>.css`. */
  readonly sheet: string;
  /** Тот же лист текстом. */
  readonly styles: string;
  /** Вход, куски, стили и шрифты: путь → готовый ответ. */
  readonly files: ReadonlyMap<string, PageFile>;
  /** Скрипт темы для `<head>`. */
  readonly theme: ThemeScript;
};

export type PageAssetsSpec = {
  /** Вход клиента. */
  readonly entry: string;
  /** Свои листы стилей: между стилями деталей пакета и компонентов. */
  readonly sheets: readonly string[];
  /** Файлы `woff2`; в стилях их зовут `/_fonts/<имя файла>`. */
  readonly fonts?: readonly string[];
};

/** Сборка в памяти, один раз при старте; сбой или серверный импорт — бросок. */
export const pageAssets = async ({
  entry,
  sheets,
  fonts = [],
}: PageAssetsSpec): Promise<PageAssets> => {
  const svelte = new SvelteBuild();
  const built = await Bun.build({
    entrypoints: [entry],
    target: 'browser',
    conditions: ['browser'],
    splitting: true,
    minify: true,
    metafile: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    naming: { entry: '_app-[hash].js', chunk: '_chunk-[hash].js' },
    plugins: [svelte.plugin()],
  });
  // Под `target: 'browser'` `node:fs` молча становится пустым объектом:
  // в тексте сборки его нет, виден он только в метафайле.
  const foreign = Object.values(built.metafile?.inputs ?? {})
    .flatMap((input) => input.imports.map((item) => item.path))
    .filter((path) => /^(node|bun):/.test(path));
  if (foreign.length > 0) {
    throw new Error(`Серверный импорт в клиенте: ${foreign.join(', ')}`);
  }
  const files = new Map<string, PageFile>();
  let entryPath = '';
  for (const output of built.outputs) {
    const path = `/${basename(output.path)}`;
    // Имя входа несёт хеш — узнаётся он по роду выхода.
    if (output.kind === 'entry-point') entryPath = path;
    files.set(
      path,
      lastingFile(await output.text(), 'text/javascript; charset=utf-8'),
    );
  }
  const texts = await Promise.all(
    [
      Bun.fileURLToPath(import.meta.resolve('dmg-ui/web-ui/parts.css')),
      ...sheets,
    ].map((path) => Bun.file(path).text()),
  );
  let styles = [...texts, svelte.styles()].join('\n');
  // Сначала адреса шрифтов, затем хеш стилей: новый шрифт — новый лист.
  for (const font of fonts) {
    const body = await Bun.file(font).bytes();
    const path = `/_fonts/${contentHash(body)}-${basename(font)}`;
    files.set(path, lastingFile(body, 'font/woff2'));
    styles = styles.replaceAll(`/_fonts/${basename(font)}`, path);
  }
  const sheet = `/_app-${contentHash(styles)}.css`;
  files.set(sheet, lastingFile(styles, 'text/css; charset=utf-8'));
  return {
    entry: entryPath,
    sheet,
    styles,
    files,
    theme: await themeScript(),
  };
};
