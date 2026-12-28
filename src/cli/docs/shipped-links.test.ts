import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { put } from '../cli.test-kit';
import { DocReport } from './doc-report';
import type { Shipment } from './docs.types';
import { MarkdownDoc } from './markdown-doc';
import { ShippedLinks } from './shipped-links';

/** Текст документа из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

/** Диск проекта: `acceptance/`, `node_modules/` и `test/` в поставку не едут. */
const DISK = new Set([
  './',
  'README.md',
  'docs/',
  'docs/a.md',
  'docs/b.md',
  'docs/img.png',
  'docs/sub/',
  'docs/sub/c.md',
  'acceptance/',
  'acceptance/a.test.ts',
  'node_modules/',
  'node_modules/x/',
  'node_modules/x/a.md',
  'package.json',
  '../up.md',
]);

/** Путь есть; с `/` на конце — только каталог (как `DocsTreeRead.exists`) */
const exists = (path: string) => {
  if (path === '.' || path === './') return true;
  return path.endsWith('/')
    ? DISK.has(path)
    : DISK.has(path) || DISK.has(`${path}/`);
};

/** Едут `package.json`, `README.md` и `docs/`, кроме `docs/draft.md` */
const SHIPPED: Shipment = {
  files: [
    'package.json',
    'README.md',
    'docs/a.md',
    'docs/b.md',
    'docs/sub/c.md',
    'docs/img.png',
  ],
};

function check(
  docs: Record<string, string>,
  shipment: Shipment | undefined = SHIPPED,
) {
  const into = new DocReport();
  new ShippedLinks(
    Object.entries(docs).map(([path, text]) => new MarkdownDoc(path, text)),
    exists,
    shipment,
  ).report(into);
  return into.violations().map((v) => `${v.rule}: ${v.message}`);
}

const outside = (place: string, href: string, path: string) =>
  `DOC-04: ${place} — ссылка ${href} ведёт в ${path}: файл не едет в поставку (files в package.json), у потребителя она битая: нужен потребителю — добавь в files; нужен только команде пакета — путь кодом или полный адрес в репозитории`;

describe('ссылки поставляемого листа', () => {
  test('на файл вне поставки — DOC-04 с файлом и строкой', () => {
    expect(
      check({ 'docs/a.md': md('# А', '[t](../acceptance/a.test.ts)') }),
    ).toEqual([
      outside('docs/a.md:2', '../acceptance/a.test.ts', 'acceptance/a.test.ts'),
    ]);
  });

  test('на поставляемый файл — молчит', () => {
    expect(check({ 'docs/a.md': md('[t](./b.md) [r](../README.md)') })).toEqual(
      [],
    );
  });

  test('лист сам не едет — молчит', () => {
    expect(
      check({ 'docs/draft.md': md('[t](../acceptance/a.test.ts)') }),
    ).toEqual([]);
  });

  test('пути нет или он выше корня — молчит: это DOC-04 о ссылке', () => {
    expect(
      // `../up.md` выше корня на диске есть
      check({ 'docs/a.md': md('[t](./нет.md) [u](../../up.md)') }),
    ).toEqual([]);
  });

  test('якорь отбрасывается; якорь в своём листе — молчит', () => {
    expect(
      check({
        'docs/a.md': md(
          '# Раздел',
          '[t](../acceptance/a.test.ts#x) [u](#раздел)',
        ),
      }),
    ).toEqual([
      outside(
        'docs/a.md:2',
        '../acceptance/a.test.ts#x',
        'acceptance/a.test.ts',
      ),
    ]);
  });

  test('каталог, под которым едет файл, и корень — молчат', () => {
    expect(
      check({ 'docs/a.md': md('[t](./sub) [u](./sub/) [r](..) [s](../)') }),
    ).toEqual([]);
  });

  test('каталог, под которым ничего не едет, — замечание', () => {
    expect(check({ 'docs/a.md': md('[t](../acceptance/)') })).toEqual([
      outside('docs/a.md:1', '../acceptance/', 'acceptance/'),
    ]);
  });

  test('картинка вне поставки — замечание', () => {
    expect(
      check({ 'docs/a.md': md('![i](../acceptance/a.test.ts)') }),
    ).toHaveLength(1);
  });

  test('ссылка в блоке кода и в бэктиках — молчит', () => {
    expect(
      check({
        'docs/a.md': md(
          '```md',
          '[t](../acceptance/a.test.ts)',
          '```',
          '`[t](../acceptance/a.test.ts)`',
        ),
      }),
    ).toEqual([]);
  });

  test('цель в node_modules — замечание', () => {
    expect(check({ 'docs/a.md': md('[t](../node_modules/x/a.md)') })).toEqual([
      outside('docs/a.md:1', '../node_modules/x/a.md', 'node_modules/x/a.md'),
    ]);
  });

  test('две ссылки в одной строке — два замечания', () => {
    expect(
      check({
        'docs/a.md': md(
          '[t](../acceptance/a.test.ts) [u](../node_modules/x/a.md)',
        ),
      }),
    ).toHaveLength(2);
  });
});

describe('состав поставки не дан', () => {
  const docs = { 'docs/a.md': md('[t](../acceptance/a.test.ts)') };

  test('пакет без files — молчит', () => {
    const into = new DocReport();
    new ShippedLinks(
      [new MarkdownDoc('docs/a.md', docs['docs/a.md'])],
      exists,
      undefined,
    ).report(into);
    expect(into.violations()).toEqual([]);
  });

  test('состав не собрать — одно замечание у package.json', () => {
    expect(check(docs, { error: 'причина' })).toEqual([
      'DOC-04: package.json — состав поставки не собрать (bun pm pack: причина): исправь package.json',
    ]);
  });
});

describe('ShippedLinks.pack', () => {
  const temp = useTempDir('dmg-core-shipped-');
  const manifest = (extra: Record<string, unknown>) =>
    JSON.stringify({ name: 'x', version: '1.0.0', ...extra });
  const packed = () => {
    const shipment = ShippedLinks.pack(temp().path);
    if ('error' in shipment) throw new Error(shipment.error);
    return [...shipment.files].sort();
  };

  test('пробел и кириллица в пути целы; отрицание; README без упоминания', async () => {
    await put(temp().path, {
      'package.json': manifest({ files: ['docs', '!docs/no.md'] }),
      'docs/два слова.md': 'a\n',
      'docs/no.md': 'a\n',
      'README.md': 'a\n',
      'CHANGELOG.md': 'a\n',
    });
    expect(packed()).toEqual([
      'README.md',
      'docs/два слова.md',
      'package.json',
    ]);
  });

  test('нет version — error с текстом bun', async () => {
    await put(temp().path, {
      'package.json': JSON.stringify({ name: 'x', files: ['docs'] }),
    });
    expect(ShippedLinks.pack(temp().path)).toEqual({
      error: 'error: package.json must have `name` and `version` fields',
    });
  });

  test('на диск ничего не пишет, prepack не запускает', async () => {
    await put(temp().path, {
      'package.json': manifest({
        files: ['a.md'],
        scripts: { prepack: 'echo x > built.md' },
      }),
      'a.md': 'a\n',
    });
    const before = await readdir(temp().path, { recursive: true });
    expect(packed()).toEqual(['a.md', 'package.json']);
    expect(await readdir(temp().path, { recursive: true })).toEqual(before);
    expect(existsSync(join(temp().path, 'built.md'))).toBe(false);
  });
});
