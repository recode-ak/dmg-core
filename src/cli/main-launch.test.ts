import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { put } from './cli.test-kit';

const MAIN = join(import.meta.dir, 'main.ts');
const USAGE_LAUNCH = 'dmg-core launch [--write [<пункт>…]]';
const ITEMS =
  'docs, contour, product, values, personas, founder, stack, plans, instructions';
const WRITE = 'Запись: dmg-core launch --write [<пункт>…]';
const REMINDER =
  'Перед записью: то, что у проекта лежит в другом месте, объяви в launch.own (секция launch настройки) — иначе рядом появится заготовка';

const temp = useTempDir('dmg-core-launch-cli-');

/** Процесс `bun main.ts launch …` в корне временного проекта. */
function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, 'launch', ...args], {
    cwd: temp().path,
  });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

const read = (path: string) => readFile(join(temp().path, path), 'utf8');

async function paths(): Promise<string[]> {
  const found: string[] = [];
  const glob = new Bun.Glob('**/*');
  for await (const path of glob.scan({ cwd: temp().path, dot: true })) {
    found.push(path);
  }
  return found.sort();
}

const PACKAGE = { 'package.json': '{ "name": "@acme/bakery" }\n' };
const PRODUCT = 'docs/product/about/product.md';

describe('dmg-core launch: план', () => {
  test('пустой проект — заголовок, группы, строка записи; ничего не записано', async () => {
    await put(temp().path, PACKAGE);
    const result = run();
    expect(result).toMatchObject({ code: 0, stderr: '' });
    const rows = result.stdout.trimEnd().split('\n');
    expect(rows.slice(0, 3)).toEqual([
      'Каркас контура: bakery, код серий BA',
      'Будет создан:',
      '  entry — llms.txt',
    ]);
    expect(rows).toContain('  values — docs/product/about/values.md');
    expect(rows).toContain('Впиши:');
    expect(rows).toContain(
      '  .dmg/config.json: docs.generated = ["docs/state/"]',
    );
    expect(rows).not.toContain('Есть — не тронут:');
    expect(rows.slice(-2)).toEqual([`Пункты: ${ITEMS}`, WRITE]);
    expect(await paths()).toEqual(['package.json']);
  });

  test('есть и «Есть — не тронут», и «Будет создан» — последней строкой напоминание о launch.own', async () => {
    await put(temp().path, { ...PACKAGE, [PRODUCT]: '# Наш продукт\n' });
    const rows = run().stdout.trimEnd().split('\n');
    expect(rows).toContain('Есть — не тронут:');
    expect(rows).toContain(`  product — ${PRODUCT}`);
    expect(rows.slice(-2)).toEqual([WRITE, REMINDER]);
  });

  test('лист из launch.own — в группе «По-своему», не создаётся; файла по объявленному пути нет — пометка', async () => {
    const config = {
      '.dmg/config.json': JSON.stringify({
        launch: { own: [{ sheet: 'values', path: PRODUCT }] },
      }),
    };
    await put(temp().path, { ...PACKAGE, ...config });
    expect(run().stdout.split('\n')).toContain(
      `  values — ${PRODUCT} — файла нет`,
    );
    await put(temp().path, { [PRODUCT]: '# Наш продукт\n' });
    const rows = run().stdout.split('\n');
    expect(rows).toContain('По-своему:');
    expect(rows).toContain(`  values — ${PRODUCT}`);
    expect(rows).not.toContain('  values — docs/product/about/values.md');
  });
});

describe('dmg-core launch: имя проекта', () => {
  test.each([
    ['нет package.json', {}],
    ['package.json битый', { 'package.json': '{' }],
    ['package.json без name', { 'package.json': '{ "private": true }\n' }],
  ])('%s — имя каталога', async (_, files) => {
    await put(temp().path, files);
    const result = run();
    expect(result.code).toBe(0);
    expect(result.stdout).toStartWith(
      `Каркас контура: ${basename(temp().path)}, код серий `,
    );
  });
});

describe('dmg-core launch --write', () => {
  test('каталог — не проект (нет ни package.json, ни .dmg/config.json) — код 1, ничего не записано', async () => {
    const result = run('--write');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      'launch --write: не проект — в каталоге запуска нет ни package.json, ни .dmg/config.json\n',
    );
    expect(await paths()).toEqual([]);
  });

  test('сбой записи посреди — сколько записано и причина, код 1, без стека; повтор после починки дописывает', async () => {
    await put(temp().path, { ...PACKAGE, 'docs/product': 'не каталог\n' });
    const result = run('--write');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(
      /^launch --write: записано 2 из 22: .+ — исправь и повтори, созданное не тронется\n$/,
    );
    expect(await paths()).toEqual([
      'docs/index.md',
      'docs/product',
      'llms.txt',
      'package.json',
    ]);

    await rm(join(temp().path, 'docs/product'));
    const again = run('--write');
    expect(again.code).toBe(0);
    expect(again.stdout).toContain('  entry — llms.txt');
    expect(await paths()).toHaveLength(23);
  });

  test('существующий файл места с CRLF — байт-в-байт, строка — во «Впиши»', async () => {
    const COMMON = 'docs/product/people/common.md';
    const text = '# Общий блок\r\n\r\n## Знания проекта\r\n\r\n- Своё.\r\n';
    await put(temp().path, { ...PACKAGE, [COMMON]: text });
    const result = run('--write', 'values');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      `Впиши:\n  ${COMMON}, раздел «Знания проекта»: - [Ценности](../about/values.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта\n`,
    );
    expect(await read(COMMON)).toBe(text);
  });

  test('пункт plans при своей раскладке планов — ничего не создаётся, строка якоря', async () => {
    const ROADMAP = 'docs/roadmap/index.md';
    await put(temp().path, { ...PACKAGE, [ROADMAP]: '# Планы свои\n' });
    const result = run('--write', 'plans');
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toBe(
      `Каркас контура: bakery, код серий BA\nПо-своему:\n  раскладка планов своя — ${ROADMAP}\n`,
    );
    expect(await paths()).toEqual([ROADMAP, 'package.json']);
  });

  test('создаёт недостающее, существующий файл не меняет; повтор ничего не создаёт', async () => {
    await put(temp().path, { ...PACKAGE, [PRODUCT]: '# Наш продукт\n' });
    const result = run('--write');
    expect(result).toMatchObject({ code: 0, stderr: '' });
    const rows = result.stdout.trimEnd().split('\n');
    expect(rows).toContain('Создан:');
    expect(rows).toContain('  values — docs/product/about/values.md');
    expect(rows).toContain(`  product — ${PRODUCT}`);
    expect(rows).not.toContain(WRITE);
    expect(rows).not.toContain(REMINDER);
    expect(await read(PRODUCT)).toBe('# Наш продукт\n');
    expect(await read('docs/product/about/values.md')).toStartWith(
      '# Ценности bakery\n',
    );
    expect(await read('docs/roadmap/debt.md')).toContain('BA-DEBT-0');
    expect(await paths()).toHaveLength(23);

    const again = run('--write');
    expect(again.code).toBe(0);
    expect(again.stdout).not.toContain('Создан:');
    expect(await paths()).toHaveLength(23);
  });

  test('создавать нечего — план без строк «Пункты» и «Запись»; листы планов — «Есть», не якорь', async () => {
    await put(temp().path, PACKAGE);
    run('--write');
    const rows = run().stdout.trimEnd().split('\n');
    expect(rows).not.toContain('Будет создан:');
    expect(rows).toContain('  roadmap — docs/roadmap/index.md');
    expect(rows).not.toContain('По-своему:');
    expect(rows.join('\n')).not.toContain('Пункты:');
    expect(rows).not.toContain(WRITE);
    expect(rows).not.toContain(REMINDER);
    expect(rows.at(-1)).toBe(
      '  package.json: в scripts.check — шаги docs:check docs:gen:check',
    );
  });

  test('названный пункт — только его листы', async () => {
    await put(temp().path, PACKAGE);
    const result = run('--write', 'values');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      'Создан:\n  values — docs/product/about/values.md\n',
    );
    expect(result.stdout).toContain(
      'Впиши:\n  docs/product/people/common.md: файла нет — сначала пункт contour\n',
    );
    expect(await paths()).toEqual([
      'docs/product/about/values.md',
      'package.json',
    ]);
  });
});

describe('dmg-core launch: ошибки', () => {
  test.each([
    [
      ['--write', 'valeus'],
      `launch: неизвестный пункт valeus; пункты: ${ITEMS}`,
    ],
    [['--check'], 'launch: неизвестный флаг --check'],
    [
      ['values'],
      'launch: пункт называется после --write: dmg-core launch --write values',
    ],
  ])('ввод %j — код 2, справка, ничего не записано', async (args, message) => {
    await put(temp().path, PACKAGE);
    const result = run(...args);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toStartWith(`${message}\n`);
    expect(result.stderr).toContain(USAGE_LAUNCH);
    expect(existsSync(join(temp().path, 'docs'))).toBe(false);
  });

  test('отказ настройки — код 1, сообщение без стека и справки', async () => {
    await put(temp().path, {
      ...PACKAGE,
      '.dmg/config.json': JSON.stringify({ launch: { own: 'values' } }),
    });
    const result = run('--write');
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      '.dmg/config.json: launch.own — массив объявлений { sheet, path }\n',
    );
    expect(existsSync(join(temp().path, 'docs'))).toBe(false);
  });
});
