import { resolve } from 'node:path';
import {
  contentHash,
  freshFile,
  lastingFile,
  type PageFile,
} from './page-files';
import { inlineHash, themeScript } from './theme-script';

// Установка на телефон и компьютер: манифест, значок, worker с «Нет связи».
// Берётся в проект вместе с сервером; скрипты страницы собираются из `page-kit`.

export type PageInstallSpec = {
  /** Имя под значком: до 12 знаков. */
  readonly name: string;
  /** PNG 512×512 на всю плашку, знак — в средних 80 %. */
  readonly icon: string;
  /** Цвет фона страницы `--dmg-paper` в двух темах, `#rrggbb`. */
  readonly paper: { readonly light: string; readonly dark: string };
  /** Стили страницы — `PageAssets.styles`. */
  readonly styles: string;
  readonly words: {
    readonly offline: string;
    readonly opens: string;
    readonly retry: string;
  };
  /** `false` — снять worker у всех, у кого он стоит. */
  readonly worker?: boolean;
};

export type PageInstall = {
  /** В `<head>` страницы. */
  readonly head: string;
  /** Путь → готовый ответ. */
  readonly files: ReadonlyMap<string, PageFile>;
};

const ICON = 512;
const KIT = resolve(import.meta.dir, '../page-kit');

/** Скрипт из `page-kit` одним куском; не собрался — бросок. */
const script = async (
  entry: string,
  define: Record<string, string> = {},
): Promise<string> => {
  const built = await Bun.build({
    entrypoints: [resolve(KIT, entry)],
    target: 'browser',
    format: 'iife',
    minify: true,
    define,
  });
  const code = (await built.outputs[0]?.text())?.trim() ?? '';
  if (!built.success || code === '') {
    throw new Error(`Сборка worker не удалась: ${entry}`);
  }
  return code;
};

/** Исходный значок; не PNG 512×512 — бросок с путём. */
const iconSource = async (path: string): Promise<Uint8Array<ArrayBuffer>> => {
  try {
    const source = await Bun.file(path).bytes();
    const { width, height, format } = await new Bun.Image(source).metadata();
    if (format === 'png' && width === ICON && height === ICON) return source;
  } catch {
    // Нет файла или это не картинка — тот же отказ.
  }
  throw new Error(`Значок — PNG ${ICON}×${ICON}: ${path}`);
};

/** «Нет связи» одной строкой: с сервера в этот миг не взять ничего. */
const lostPage = async ({ name, styles, words }: PageInstallSpec) => {
  const code = await script('lost-page.entry.ts');
  const theme = await themeScript();
  // Разбор HTML выравнивает переводы строк, а хеш считается от текста.
  const sheet = styles.replace(/\r\n?/g, '\n');
  const text = Bun.escapeHTML;
  return {
    html: `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${text(name)}</title><script>${theme.text}</script><style>${sheet}</style></head><body><main class="app-lost"><h1 class="dmg-say">${text(words.offline)}</h1><p class="dmg-sub">${text(words.opens)}</p><button type="button" class="dmg-go">${text(words.retry)}</button></main><script>${code}</script></body></html>`,
    policy: `default-src 'none'; script-src ${inlineHash(code)} ${theme.hash}; style-src ${inlineHash(sheet)}; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
  };
};

/** Манифест, значки и `/_sw.js`: один раз при старте сервера. */
export const pageInstall = async (
  spec: PageInstallSpec,
): Promise<PageInstall> => {
  const source = await iconSource(spec.icon);
  const files = new Map<string, PageFile>();
  const icon = async (size: number) => {
    const body =
      size === ICON
        ? source
        : await new Bun.Image(source).resize(size, size).png().bytes();
    const path = `/_icon-${size}-${contentHash(source)}.png`;
    files.set(path, lastingFile(body as Uint8Array<ArrayBuffer>, 'image/png'));
    return path;
  };
  const [small, large, apple] = await Promise.all([192, ICON, 180].map(icon));
  const icons = [
    [small, 192],
    [large, ICON],
  ].flatMap(([src, size]) =>
    ['any', 'maskable'].map((purpose) => ({
      src,
      sizes: `${size}x${size}`,
      type: 'image/png',
      purpose,
    })),
  );
  // Адрес манифеста и `id` — личность установленного приложения: не менять.
  const manifest = {
    id: '/',
    start_url: '/',
    scope: '/',
    lang: 'ru',
    name: spec.name,
    short_name: spec.name,
    display: 'standalone',
    background_color: spec.paper.light,
    theme_color: spec.paper.light,
    icons,
  };
  files.set(
    '/_app.webmanifest',
    freshFile(JSON.stringify(manifest), 'application/manifest+json'),
  );
  const lost = await lostPage(spec);
  const worker =
    spec.worker === false
      ? await script('page-worker-removal.entry.ts')
      : await script('page-worker.entry.ts', {
          LOST_PAGE: JSON.stringify(lost.html),
          LOST_POLICY: JSON.stringify(lost.policy),
        });
  // Имя без хеша и при снятии: браузер ищет замену по тому же адресу.
  files.set('/_sw.js', freshFile(worker, 'text/javascript; charset=utf-8'));
  const color = (theme: 'light' | 'dark') =>
    `<meta name="theme-color" media="(prefers-color-scheme: ${theme})" content="${Bun.escapeHTML(spec.paper[theme])}" data-theme="${theme}">`;
  return {
    head: `<link rel="manifest" href="/_app.webmanifest"><link rel="icon" href="${small}"><link rel="apple-touch-icon" href="${apple}">${color('light')}${color('dark')}`,
    files,
  };
};
