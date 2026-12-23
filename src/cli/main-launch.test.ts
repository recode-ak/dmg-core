import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rm, symlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DebtChecker } from '#core/arch/index';
import { useTempDir } from '#core/testing/index';
import { installProvider, put } from './cli.test-kit';

const MAIN = join(import.meta.dir, 'main.ts');
const USAGE_LAUNCH =
  'dmg-core launch [--check [project|product] | --write [<пункт>…] | --done <часть> | --reopen <часть>]';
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

  // Однобуквенного кода `launch` не даёт: короткий добивается `X`.
  test.each([
    ['a', 'AX'],
    ['polis', 'PO'],
  ])(
    'лист долга проекта %s (код %s) проходит DebtChecker по образцу гайда',
    async (name, code) => {
      await put(temp().path, { 'package.json': `{ "name": "${name}" }\n` });
      const written = run('--write', 'plans');
      expect(written.stdout).toStartWith(
        `Каркас контура: ${name}, код серий ${code}\n`,
      );

      const DEBT = 'docs/roadmap/debt.md';
      const registries = { code: DEBT, tests: DEBT, product: DEBT };
      const checker = new DebtChecker({
        idPrefix: 'C-DEBT',
        registryPaths: registries,
      });
      const report = async () =>
        checker.report(
          await DebtChecker.read(temp().path, { code: [], registries }),
        );
      expect(await report()).toEqual([]);

      // Запись без полей в каждом разделе: читаются все три.
      const filled = (await read(DEBT)).replaceAll(
        /(\*\*Последний выданный ID:\*\* (\S+-DEBT)-)0/g,
        '$11\n\n### $2-1: запись',
      );
      await put(temp().path, { [DEBT]: filled });
      const lines = await report();
      expect(lines).toHaveLength(9);
      for (const id of ['C-DEBT-1', 'T-DEBT-1', 'D-DEBT-1']) {
        expect(lines).toContain(`ARC-12: ${id}: нет поля Погашает или Триггер`);
      }
    },
  );

  test('долг заведён, погашен и удалён — docs --check не красит лист долга (DOC-06, DOC-07)', async () => {
    await put(temp().path, PACKAGE);
    // Все пункты: без входа документации реестры не проверяются.
    run('--write');
    const DEBT = 'docs/roadmap/debt.md';
    const sheet = await read(DEBT);
    const issued = sheet.replaceAll(
      /(\*\*Последний выданный ID:\*\* \S+-DEBT-)0/g,
      '$11',
    );
    const entries = issued.replaceAll(
      /(\*\*Последний выданный ID:\*\* (\S+-DEBT)-1\n)/g,
      '$1\n### $2-1: запись\n- **Триггер:** повод\n',
    );
    const report = () => {
      const { stderr } = Bun.spawnSync(['bun', MAIN, 'docs', '--check'], {
        cwd: temp().path,
      });
      const out = stderr.toString();
      // Ядра в `node_modules` нет — прочие нарушения есть, итог напечатан.
      expect(out).toContain('docs --check: нарушений');
      return out
        .split('\n')
        .filter((line) => /DOC-0[67]/.test(line) && line.includes(DEBT));
    };

    await put(temp().path, { [DEBT]: entries });
    expect(report()).toEqual([]);
    // Запись погашена и удалена, номер в шапке остаётся.
    await put(temp().path, { [DEBT]: issued });
    expect(report()).toEqual([]);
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
    expect(await read('docs/roadmap/debt.md')).toContain('C-DEBT-0');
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
    [['--force'], 'launch: неизвестный флаг --force'],
    [
      ['--check', '--write'],
      'launch: --check и --write вместе не идут — проверка ничего не пишет',
    ],
    [
      ['--check', 'values'],
      'launch: часть проверки — project или product: values',
    ],
    [
      ['--check', 'project', 'product'],
      'launch: проверяется одна часть: dmg-core launch --check [project|product]',
    ],
    [
      ['--check', 'project', 'values'],
      'launch: пункт называется после --write: dmg-core launch --write values',
    ],
    [
      ['--check', 'project', '--write'],
      'launch: --check и --write вместе не идут — проверка ничего не пишет',
    ],
    [
      ['project'],
      'launch: часть проверки — после --check: dmg-core launch --check project',
    ],
    [
      ['product', '--check'],
      'launch: часть проверки — после --check: dmg-core launch --check product; пункт — после --write: dmg-core launch --write product',
    ],
    [
      ['--done'],
      'launch: --done называет часть: dmg-core launch --done project|product',
    ],
    [
      ['--reopen', 'values'],
      'launch: часть метки — project или product: values',
    ],
    [
      ['--done', 'project', '--check'],
      'launch: --done и --reopen идут одни: dmg-core launch --done <часть>',
    ],
    [
      ['--reopen', 'project', '--done', 'product'],
      'launch: --done и --reopen идут одни: dmg-core launch --done <часть>',
    ],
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

  test.each([
    ['настройка сломана', { launch: { own: 'values' } }],
    ['поставщик не установлен', { providers: ['ghost-ui'] }],
  ])(
    'флаги разбираются до настройки и поставщиков: %s, ввод неверен — код 2',
    async (_, config) => {
      await put(temp().path, {
        ...PACKAGE,
        '.dmg/config.json': JSON.stringify(config),
      });
      for (const [args, message] of [
        [['--bogus'], 'launch: неизвестный флаг --bogus'],
        [
          ['--check', '--write'],
          'launch: --check и --write вместе не идут — проверка ничего не пишет',
        ],
        [
          ['values'],
          'launch: пункт называется после --write: dmg-core launch --write values',
        ],
      ] as const) {
        const result = run(...args);
        expect(result.code).toBe(2);
        expect(result.stderr).toStartWith(`${message}\n`);
      }
    },
  );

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

/** Проект с настройками состояния и гейта и ядром в `node_modules` — этим репозиторием */
async function project(config: Record<string, unknown> = {}) {
  await put(temp().path, {
    'package.json': JSON.stringify({
      name: 'bakery',
      scripts: { check: 'bun run docs:check && bun run docs:gen:check' },
    }),
    '.dmg/config.json': JSON.stringify({
      graph: { app: 'scripts/bakery.graph.ts' },
      docs: { generated: ['docs/state/'] },
      ...config,
    }),
    'docs/state/index.md': '# Состояние\n',
  });
  await mkdir(join(temp().path, 'node_modules'), { recursive: true });
  await symlink(
    join(import.meta.dir, '../..'),
    join(temp().path, 'node_modules/dmg-core'),
  );
}

/** Ответы вместо пометок «Заполнить» во всех листах, кроме `keep`, и одна персона */
async function fill(keep?: string) {
  const PERSONAS = 'docs/product/about/personas';
  for (const path of await paths()) {
    if (path.startsWith('node_modules/') || path === keep) continue;
    const text = await read(path);
    const filled = text.replace(
      /^> \*\*Заполнить:\*\* .*$/gm,
      path === `${PERSONAS}/index.md`
        ? '- [Асель](./asel.md) — владелица пекарни'
        : 'Ответ человека.',
    );
    if (filled !== text) await put(temp().path, { [path]: filled });
  }
  await put(temp().path, {
    [`${PERSONAS}/asel.md`]:
      '# Асель\n\n**Кто:** владелица пекарни.\n\n**Цель в продукте:** продавать хлеб соседям.\n',
  });
}

describe('dmg-core launch --check', () => {
  test('проект сразу после записи — «не готов», код 1: отчёт в stdout по частям, у каждой три группы', async () => {
    await project();
    run('--write');
    const result = run('--check');
    expect(result).toMatchObject({ code: 1, stderr: '' });
    const rows = result.stdout.trimEnd().split('\n');
    expect(rows[0]).toBe(
      'launch --check: не готов — проект: не готов, не хватает 4; продукт: не описан, не хватает 6',
    );
    expect(rows.slice(1, 4)).toEqual([
      'Проект: не готов — не хватает 4',
      '  Не хватает:',
      '    шаг «Стек и команды» — docs/product/about/tech-stack.md — заполни по пометкам «Заполнить» (строки: 5); агент предложит чужой стек или возьмёт то, от чего продукт отказался',
    ]);
    const product = rows.indexOf('Продукт: не описан — не хватает 6');
    expect(rows.slice(product - 2, product + 3)).toEqual([
      '  Позже: нет',
      '  По-своему: нет',
      'Продукт: не описан — не хватает 6',
      '  Не хватает:',
      '    шаг «Продукт» — llms.txt — заполни по пометкам «Заполнить» (строки: 3); агент не узнаёт с входа документации, что за проект',
    ]);
    expect(rows.slice(-2)).toEqual(['  Позже: нет', '  По-своему: нет']);
  });

  test('одна часть: --check project готов при неописанном продукте — код 0; --check product — только продукт, код 1', async () => {
    await project();
    run('--write');
    await fill();
    const values = 'docs/product/about/values.md';
    await put(temp().path, {
      [values]: `${await read(values)}\n> **Заполнить:** ценности — шаг «Ценности» описания продукта\n`,
    });
    expect(run('--check', 'project')).toEqual({
      code: 0,
      stderr: '',
      stdout:
        'launch --check project: готов\nНе хватает: нет\nПозже: нет\nПо-своему: нет\n',
    });
    const product = run('--check', 'product');
    expect(product).toMatchObject({ code: 1, stderr: '' });
    expect(product.stdout.split('\n').slice(0, 2)).toEqual([
      'launch --check product: не описан — не хватает 1',
      'Не хватает:',
    ]);
    expect(run('--check').stdout.split('\n')[0]).toBe(
      'launch --check: не готов — проект: готов; продукт: не описан, не хватает 1',
    );
  });

  test('файл инструкций объявлен своим, AGENTS.md удалён — план и проверка согласны: заготовка ставится, проверка не говорит «готов»', async () => {
    const own = [{ sheet: 'instructions', path: 'docs/agents.md' }];
    await project({ launch: { own } });
    run('--write');
    await fill();
    await put(temp().path, { 'docs/agents.md': '# Правила\n' });
    await rm(join(temp().path, 'AGENTS.md'));
    expect(run().stdout).toContain(
      'Будет создан:\n  instructions — AGENTS.md\n',
    );
    const result = run('--check');
    expect(result).toMatchObject({ code: 1, stderr: '' });
    expect(result.stdout.trimEnd().split('\n')).toEqual([
      'launch --check: не готов — проект: не готов, не хватает 2; продукт: описан',
      'Проект: не готов — не хватает 2',
      '  Не хватает:',
      '    шаг «Файл инструкций» — AGENTS.md — файла нет: dmg-core launch --write instructions; сессия не знает языка, данных и запретов проекта',
      '    шаг «Файл инструкций» — docs/agents.md — launch.own называет docs/agents.md — файл инструкций проекта один: AGENTS.md в корне; убери объявление; сессия не знает языка, данных и запретов проекта',
      '  Позже: нет',
      '  По-своему: нет',
      'Продукт: описан',
      '  Не хватает: нет',
      '  Позже: нет',
      '  По-своему: нет',
    ]);
  });

  test('пометки сняты, одна оставлена на «позже», лист объявлен своим — «готов», код 0; ничего не записано', async () => {
    const CREDO = 'docs/product/about/credo.md';
    await project({ launch: { own: [{ sheet: 'founder', path: CREDO }] } });
    run('--write');
    await fill();
    await put(temp().path, {
      [CREDO]: '# Кредо\n\n**Назначение:** от чьего лица спорим.\n',
      'docs/product/about/values.md':
        '# Ценности bakery\n\n**Назначение:** на чём стоим.\n\n> **Позже:** ещё спорим — после первой работы\n',
      'docs/product/people/product.md': (
        await read('docs/product/people/product.md')
      ).replace(
        '## Знания проекта\n',
        '## Знания проекта\n\n- [Персона product](../about/credo.md) — всегда: твоя персона\n',
      ),
    });
    const before = await paths();
    const result = run('--check');
    expect(result).toEqual({
      code: 0,
      stderr: '',
      stdout: `launch --check: готов
Проект: готов
  Не хватает: нет
  Позже: нет
  По-своему: нет
Продукт: описан
  Не хватает: нет
  Позже:
    шаг «Ценности» — docs/product/about/values.md — ещё спорим — после первой работы
  По-своему:
    founder — ${CREDO}
`,
    });
    expect(await paths()).toEqual(before);
  });

  test('нарушения документов — одной строкой «не хватает» части, чей документ нарушен', async () => {
    await project();
    run('--write');
    await fill();
    await rm(join(temp().path, 'docs/state/index.md'));
    const result = run('--check');
    expect(result.code).toBe(1);
    expect(result.stdout).toStartWith(
      'launch --check: не готов — проект: готов; продукт: не описан, не хватает 1\nПроект: готов\n',
    );
    expect(result.stdout).toContain(
      'Продукт: не описан — не хватает 1\n  Не хватает:\n    документы не проходят проверку (нарушений — 1): dmg-core docs --check\n',
    );
  });
});

describe('dmg-core launch --done и --reopen: метки частей', () => {
  const marks = async () =>
    JSON.parse(await read('.dmg/config.json')).launch?.done as
      | string[]
      | undefined;

  test('часть не готова — метка не ставится: код 1, отчёт части в stdout, настройка не тронута', async () => {
    await project();
    run('--write');
    const before = await read('.dmg/config.json');
    const result = run('--done', 'project');
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      'launch --done project: метка не поставлена — проект не готов\n',
    );
    expect(result.stdout).toStartWith(
      'launch --check project: не готов — не хватает 4\nНе хватает:\n',
    );
    expect(await read('.dmg/config.json')).toBe(before);
  });

  test('готова — метка в launch.done в порядке частей; повтор — «уже стоит»; --check видит метку; --reopen снимает', async () => {
    await project();
    run('--write');
    await fill();
    expect(run('--done', 'product')).toEqual({
      code: 1,
      stdout: '',
      stderr:
        'launch --done product: сначала метка проекта — dmg-core launch --done project\n',
    });
    expect(run('--done', 'project').code).toBe(0);
    expect(run('--done', 'product')).toEqual({
      code: 0,
      stderr: '',
      stdout: 'launch --done product: метка поставлена — продукт описан\n',
    });
    expect(await marks()).toEqual(['project', 'product']);
    const text = await read('.dmg/config.json');
    expect(run('--done', 'project')).toEqual({
      code: 0,
      stderr: '',
      stdout: 'launch --done project: метка уже стоит\n',
    });
    expect(await read('.dmg/config.json')).toBe(text);
    expect(run('--check', 'product').stdout.split('\n')[0]).toBe(
      'launch --check product: описан (метка стоит)',
    );
    expect(run('--reopen', 'product')).toEqual({
      code: 0,
      stderr: '',
      stdout: 'launch --reopen product: метка снята\n',
    });
    expect(await marks()).toEqual(['project']);
    expect(run('--reopen', 'product')).toEqual({
      code: 0,
      stderr: '',
      stdout: 'launch --reopen product: метки нет\n',
    });
    expect(run('--check').stdout.split('\n')[1]).toBe(
      'Проект: готов (метка стоит)',
    );
  });

  test('правка листа после метки метку не снимает: --check — «не описан» и «метка стоит»', async () => {
    await project({ launch: { done: ['product'] } });
    run('--write');
    expect(run('--check', 'product').stdout.split('\n')[0]).toBe(
      'launch --check product: не описан — не хватает 6 (метка стоит)',
    );
    const rows = run('--check').stdout.split('\n');
    expect(rows[0]).toBe(
      'launch --check: не готов — проект: не готов, не хватает 4; продукт: не описан, не хватает 6',
    );
    expect(rows).toContain('Продукт: не описан — не хватает 6 (метка стоит)');
    expect(await marks()).toEqual(['product']);
  });

  test('секция launch повторена — метка не прочлась бы: отказ, код 1, настройка не тронута', async () => {
    await project();
    run('--write');
    await fill();
    const config = `${(await read('.dmg/config.json')).slice(0, -1)},"launch":{}}`;
    await put(temp().path, {
      '.dmg/config.json': config.replace('{', '{"launch":{"own":[]},'),
    });
    const before = await read('.dmg/config.json');
    const result = run('--done', 'project');
    expect(result.code).toBe(1);
    expect(result.stderr).toStartWith(
      'launch: метка не записана — .dmg/config.json: правка не читается как метки ["project"]',
    );
    expect(await read('.dmg/config.json')).toBe(before);
  });

  test('сбой записи настройки — отказ с причиной, код 1', async () => {
    await project();
    run('--write');
    await fill();
    await chmod(join(temp().path, '.dmg/config.json'), 0o444);
    const result = run('--done', 'project');
    await chmod(join(temp().path, '.dmg/config.json'), 0o644);
    expect(result.code).toBe(1);
    expect(result.stderr).toStartWith('launch: метка не записана: ');
  });

  test('нет .dmg/config.json — отказ, код 1', async () => {
    await put(temp().path, PACKAGE);
    expect(run('--reopen', 'project')).toEqual({
      code: 1,
      stdout: '',
      stderr:
        'launch --reopen: нет .dmg/config.json — метка пишется в настройку проекта\n',
    });
  });
});

describe('dmg-core launch: листы поставщика', () => {
  const SHEETS = `[
    {
      name: 'ui-specialist', item: 'ui', path: 'docs/product/people/ui.md',
      step: 'Слой UI', part: 'project', required: true, risk: 'ui не знает листов продукта',
      content: '# ui — дополнение {{name}}\\n\\n**Основа:** [ui](../../../node_modules/acme-ui/docs/product/people/ui.md)\\n\\n## Знания проекта\\n',
      links: [{ in: 'people-index', line: '- [ui]({{sheet:ui-specialist}}) — рисуешь экран: дополнение проекта' }],
      mentions: [{ sheet: 'values', under: 'Знания проекта', line: '- [Ценности]({{sheet:values}}) — сверяешь текст экрана' }],
    },
    {
      name: 'voice', item: 'ui', path: 'docs/product/about/voice.md',
      step: 'Голос', part: 'product', required: false, risk: 'тексты продукта звучат вразнобой',
      content: '# Голос {{name}}\\n\\n**Назначение:** как продукт говорит с людьми.\\n\\n> **Заполнить:** тон и запреты — шаг «Голос» листа запуска слоя\\n',
      links: [{ in: 'ui-specialist', under: 'Знания проекта', line: '- [Голос]({{sheet:voice}}) — пишешь текст экрана' }],
    },
  ]`;

  /** Поставщик `acme-ui` с листами экспорта `launch` и листом основы общего блока */
  async function provider(launch = `{ sheets: ${SHEETS} }`) {
    await project({ providers: ['acme-ui'] });
    await installProvider(temp().path, 'acme-ui', {
      'dmg-core.ts': `export const launch = ${launch};\n`,
      'docs/product/people/common.md':
        '# Общий блок — слой UI\n\n**Основа:** `node_modules/dmg-core/docs/product/people/common.md`\n',
      'docs/product/people/ui.md': '# ui\n\n**Назначение:** экран.\n',
    });
  }

  test('план, запись и проверка идут по листам ядра и поставщика; «Основа» заготовки ядра — ближайший пакет с листом на том же пути', async () => {
    await provider();
    const plan = run().stdout.trimEnd().split('\n');
    expect(
      plan.slice(plan.indexOf('Впиши:') - 2, plan.indexOf('Впиши:')),
    ).toEqual([
      '  ui-specialist — docs/product/people/ui.md',
      '  voice — docs/product/about/voice.md',
    ]);
    expect(plan.at(-2)).toBe(`Пункты: ${ITEMS}, ui`);

    expect(run('--write').code).toBe(0);
    expect(await read('docs/product/people/ui.md')).toBe(
      '# ui — дополнение bakery\n\n**Основа:** [ui](../../../node_modules/acme-ui/docs/product/people/ui.md)\n\n## Знания проекта\n\n- [Голос](../about/voice.md) — пишешь текст экрана\n- [Ценности](../about/values.md) — сверяешь текст экрана\n',
    );
    expect(await read('docs/product/people/index.md')).toEndWith(
      '- [ui](./ui.md) — рисуешь экран: дополнение проекта\n',
    );
    expect(await read('docs/product/people/common.md')).toContain(
      '**Основа:** [общий блок](../../../node_modules/acme-ui/docs/product/people/common.md)',
    );
    expect(await read('docs/product/manager.md')).toContain(
      '**Основа:** [менеджер](../../node_modules/dmg-core/docs/product/manager.md)',
    );

    await fill('docs/product/about/voice.md');
    const check = run('--check', 'product');
    expect(check).toEqual({
      code: 1,
      stderr: '',
      stdout: `launch --check product: не описан — не хватает 1
Не хватает:
  шаг «Голос» — docs/product/about/voice.md — заполни по пометкам «Заполнить» (строки: 5); тексты продукта звучат вразнобой
Позже: нет
По-своему: нет
`,
    });
    expect(run('--check', 'project').code).toBe(0);
  });

  test.each([
    [
      'экспорт не той формы',
      '{ sheets: [{ name: "Voice" }] }',
      'Ошибка поставки acme-ui: вход acme-ui/dmg-core — launch.sheets[0].name — имя листа в kebab-case (a-z, 0-9, дефисы)\n',
    ],
    [
      'свой шаг без части',
      `{ sheets: [{ ...${SHEETS}[1], part: undefined }] }`,
      'Ошибка поставки acme-ui: вход acme-ui/dmg-core — launch.sheets[0].part — лист «voice», шаг «Голос» не из ядра: нужна часть project или product\n',
    ],
    [
      'имя листа ядра',
      `{ sheets: [{ ...${SHEETS}[1], name: 'values' }] }`,
      'лист «values» объявлен дважды: dmg-core и acme-ui\n',
    ],
  ])('%s — отказ, код 1, ничего не записано', async (_, launch, message) => {
    await provider(launch);
    const before = await paths();
    for (const args of [[], ['--write'], ['--check']]) {
      expect(run(...args)).toEqual({ code: 1, stdout: '', stderr: message });
    }
    expect(await paths()).toEqual(before);
  });

  test('поставщик из providers не установлен — отказ, код 1', async () => {
    await project({ providers: ['ghost-ui'] });
    expect(run()).toEqual({
      code: 1,
      stdout: '',
      stderr:
        '.dmg/config.json: providers — пакет «ghost-ui» не найден от корня проекта (нет входа ghost-ui/dmg-core)\n',
    });
  });
});
