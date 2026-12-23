import { describe, expect, test } from 'bun:test';
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { TODO_CODE, TreeLinks } from '../graph/docs/docs.test-kit';
import { put } from './cli.test-kit';

const MAIN = join(import.meta.dir, 'main.ts');
const EXAMPLE = join(import.meta.dir, '../testing/example/example.graph.ts');
const VALIBOT = join(import.meta.dir, '../../node_modules/valibot');
const CORE = join(import.meta.dir, '../index.ts');
const EXAMPLE_APP = join(
  import.meta.dir,
  '../testing/example/platform/domain/example.app.ts',
);
const USAGE_GEN = 'dmg-core docs gen [<файл>] [--check]';
const DIR = 'docs/state/';
const CONFIG = '.dmg/config.json';
const PAST = 1_600_000_000;
/** Маркер первой строки сгенерированного файла. */
const MARKER = '<!-- dmg-core docs gen — не править -->';
/** Маркер дерева, собранного до 0.16.0: файл с ним — чужой. */
const LEGACY_MARKER =
  '<!-- Сгенерировано командой dmg-core docs gen из графа приложения — не править. -->';

const EXAMPLE_DIR = join(import.meta.dir, '../testing/example');
const MISSES_HEAD = 'docs gen: путь к коду найден не у всех узлов — ';

const temp = useTempDir('dmg-core-docs-gen-cli-');

/** Процесс `bun main.ts docs gen …` в корне временного проекта (без package.json). */
function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, 'docs', 'gen', ...args], {
    cwd: temp().path,
  });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

async function project(generated: string[] = [DIR]): Promise<void> {
  await put(temp().path, {
    [CONFIG]: JSON.stringify({ docs: { generated } }),
  });
}

/** Файлы каталога: путь от него → текст, пути по возрастанию. */
function tree(dir = DIR): Map<string, string> {
  const root = join(temp().path, dir);
  const found = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => statSync(join(root, path)).isFile())
    .sort();
  return new Map(
    found.map((path) => [path, readFileSync(join(root, path), 'utf8')]),
  );
}

/** Отказ без стека: ни строк `    at `, ни имени исключения. */
function expectNoStack(stderr: string): void {
  expect(stderr).not.toMatch(/^\s+at /m);
  expect(stderr).not.toContain('DocsGenError');
  expect(stderr).not.toContain('GraphError:');
  expect(stderr).not.toMatch(/^error:/m);
}

/** Строки вывода без пустого хвоста. */
function lines(stdout: string): string[] {
  return stdout.trim().split('\n');
}

/** Первая строка вывода — прежний итог, как до списка промахов. */
function summary(stdout: string): string {
  return lines(stdout)[0] ?? '';
}

/**
 * Файлы учебного примера под раскладкой по умолчанию: Def и реализация
 * модулей, UC, ER, Job и Ar — по одному на каждый узел примера.
 */
function exampleCode(): Record<string, string> {
  const files: Record<string, string> = {};
  const kinds = /\.(module|ar|uc|er|job|process)\.ts$/;
  for (const { from, to } of [
    { from: 'platform/domain', to: 'src/platform/domain' },
    { from: 'backend', to: 'src/backend' },
  ]) {
    const root = join(EXAMPLE_DIR, from);
    for (const path of readdirSync(root, {
      recursive: true,
      encoding: 'utf8',
    })) {
      if (kinds.test(path)) files[`${to}/${path}`] = 'export {};\n';
    }
  }
  return files;
}

/** Файл-вход с поставщиком над учебным доменом; `extra` — поля поставщика. */
function writeEntry(extra: string, kinds = ''): string {
  const file = join(temp().path, 'entry.ts');
  writeFileSync(
    file,
    `import * as v from '${VALIBOT}';
import { ExampleAppDef } from '${EXAMPLE_APP}';
export default {
  def: ExampleAppDef,
  providers: [
    {
      name: 'ext',
      version: '1',
      kinds: () => ({ nodes: [${kinds}], edges: [] }),
      contribute: () => ({ nodes: [], edges: [] }),
      ${extra}
    },
  ],
};
`,
  );
  return file;
}

describe('dmg-core docs gen: запись', () => {
  test('первый прогон: дерево записано, итог по числам, package.json не нужен', async () => {
    await project();
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    const files = tree();
    expect(files.size).toBeGreaterThan(1);
    expect(files.has('index.md')).toBe(true);
    expect(summary(result.stdout)).toBe(
      `docs gen: ${DIR} — файлов ${files.size}, записано ${files.size}, удалено 0`,
    );
    for (const text of files.values())
      expect(text.startsWith(MARKER)).toBe(true);
  });

  test('повтор: дерево побайтно то же, записано 0, затем --check — код 0', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const first = tree();
    const again = run(EXAMPLE);
    expect(again.code).toBe(0);
    expect(summary(again.stdout)).toBe(
      `docs gen: ${DIR} — файлов ${first.size}, записано 0, удалено 0`,
    );
    expect(tree()).toEqual(first);
    const check = run(EXAMPLE, '--check');
    expect(check.code).toBe(0);
    expect(check.stderr).toBe('');
  });

  test('неизменённые файлы не перезаписываются: mtime прежний', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const paths = [...tree().keys()];
    for (const path of paths) {
      utimesSync(join(temp().path, DIR, path), PAST, PAST);
    }
    expect(run(EXAMPLE).code).toBe(0);
    for (const path of paths) {
      expect(statSync(join(temp().path, DIR, path)).mtimeMs, path).toBe(
        PAST * 1000,
      );
    }
  });

  test('изменённый файл возвращается к пересборке; устаревший с маркером удалён, чужой остаётся', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const files = tree();
    const dir = join(temp().path, DIR);
    writeFileSync(join(dir, 'index.md'), `${MARKER}\n\nправка\n`);
    writeFileSync(join(dir, 'old.md'), `${MARKER}\n\nустарело\n`);
    writeFileSync(join(dir, 'notes.md'), 'заметка автора\n');
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(summary(result.stdout)).toBe(
      `docs gen: ${DIR} — файлов ${files.size}, записано 1, удалено 1`,
    );
    expect(existsSync(join(dir, 'old.md'))).toBe(false);
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe(
      'заметка автора\n',
    );
    expect(tree()).toEqual(
      new Map([...files, ['notes.md', 'заметка автора\n']]),
    );
  });
});

describe('dmg-core docs gen: ссылки дерева учебного примера', () => {
  test('битых ссылок и повторных якорей нет, ссылки на каталоги модулей есть', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const links = new TreeLinks(tree());
    expect(links.broken()).toEqual([]);
    expect(links.duplicates()).toEqual([]);
    expect(links.linksTo('example/todo/events.md').length).toBeGreaterThan(0);
  });
});

describe('dmg-core docs gen: дерево с корневыми каталогами прежнего формата', () => {
  test('пересборка: корневые events.md и errors.md удалены, каталоги модулей записаны; повтор — записано 0, --check — код 0', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const fresh = tree();
    const dir = join(temp().path, DIR);
    const catalogs = [...fresh.keys()].filter((path) =>
      /^example\/\w+\/(events|errors)\.md$/.test(path),
    );
    expect(catalogs).toHaveLength(4);
    for (const path of catalogs) await Bun.file(join(dir, path)).delete();
    for (const root of ['events.md', 'errors.md']) {
      writeFileSync(join(dir, root), `${MARKER}\n\n# Прежний каталог\n`);
    }
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(summary(result.stdout)).toBe(
      `docs gen: ${DIR} — файлов ${fresh.size}, записано ${catalogs.length}, удалено 2`,
    );
    expect(existsSync(join(dir, 'events.md'))).toBe(false);
    expect(existsSync(join(dir, 'errors.md'))).toBe(false);
    expect(tree()).toEqual(fresh);
    expect(summary(run(EXAMPLE).stdout)).toBe(
      `docs gen: ${DIR} — файлов ${fresh.size}, записано 0, удалено 0`,
    );
    expect(run(EXAMPLE, '--check').code).toBe(0);
  });
});

describe('dmg-core docs gen: дерево с прежним маркером — чужое', () => {
  test('запись: отказ «чужой файл» по каждому файлу, код 1, ничего не записано и не удалено', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const old = new Map<string, string>();
    for (const [path, text] of tree()) {
      const legacy = text.replace(MARKER, LEGACY_MARKER);
      writeFileSync(join(temp().path, DIR, path), legacy);
      old.set(path, legacy);
    }
    const result = run(EXAMPLE);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    const lines = result.stderr.split('\n');
    for (const path of old.keys()) {
      expect(lines, path).toContain(`чужой файл: ${DIR}${path}`);
    }
    expectNoStack(result.stderr);
    expect(tree()).toEqual(old);
  });
});

describe('dmg-core docs gen: лишний файл вне путей страниц', () => {
  test('с маркером удаляется, без маркера и со старым маркером остаётся', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const files = tree();
    const dir = join(temp().path, DIR);
    await put(temp().path, {
      [`${DIR}gone/old.md`]: `${LEGACY_MARKER}\n\nпрежнее\n`,
      [`${DIR}new.md`]: `${MARKER}\n\nновое\n`,
      [`${DIR}notes.md`]: 'заметка автора\n',
    });
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(summary(result.stdout)).toBe(
      `docs gen: ${DIR} — файлов ${files.size}, записано 0, удалено 1`,
    );
    expect(existsSync(join(dir, 'new.md'))).toBe(false);
    expect(readFileSync(join(dir, 'gone/old.md'), 'utf8')).toBe(
      `${LEGACY_MARKER}\n\nпрежнее\n`,
    );
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe(
      'заметка автора\n',
    );
  });
});

describe('dmg-core docs gen: пути к коду узлов', () => {
  const NO_BACKEND = 'нет `*.uc.ts` для «createTask» под src/backend/todo';
  const NO_DOMAIN =
    'нет `*.uc.ts` для «createTask» под src/platform/domain/todo';
  const code = (...paths: string[]) =>
    Object.fromEntries(paths.map((path) => [path, 'export {};\n']));

  test('модуль, UC и Ar с файлами: «Код:» на их страницах, у модуля без файлов — нет, код 0', async () => {
    await project();
    await put(
      temp().path,
      code(
        TODO_CODE.moduleDomain,
        TODO_CODE.moduleBackend,
        TODO_CODE.ucDomain,
        TODO_CODE.ucBackend,
        TODO_CODE.arDomain,
      ),
    );
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    const files = tree();
    expect(files.get('example/todo/index.md')).toContain(
      `Код: \`${TODO_CODE.moduleDomain}\`, \`${TODO_CODE.moduleBackend}\``,
    );
    expect(files.get('example/todo/createTask.md')).toContain(
      `Код: \`${TODO_CODE.ucDomain}\`, \`${TODO_CODE.ucBackend}\``,
    );
    expect(files.get('example/todo/task.md')).toContain(
      `Код: \`${TODO_CODE.arDomain}\``,
    );
    expect(files.get('example/users/index.md')).not.toMatch(/^Код:/m);
    expect(files.get('example/todo/index.md')).not.toContain('Def: `');
  });

  test('без файлов кода: первая строка прежняя, затем блок «Без пути…» по узлам, код 0', async () => {
    await project();
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    const out = lines(result.stdout);
    const files = tree();
    expect(out[0]).toBe(
      `docs gen: ${DIR} — файлов ${files.size}, записано ${files.size}, удалено 0`,
    );
    expect(out[1]).toBe(`${MISSES_HEAD}19 из 19`);
    expect(out).toHaveLength(2 + 19);
    const line = out.find((l) => l.startsWith('  example/todo/createTask — '));
    expect(line).toContain(NO_DOMAIN);
    expect(line).toContain(NO_BACKEND);
    for (const text of files.values()) expect(text).not.toMatch(/^Код:/m);
  });

  test('полное покрытие учебного примера: одна строка итога, блока нет', async () => {
    await project();
    await put(temp().path, exampleCode());
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(lines(result.stdout)).toHaveLength(1);
    expect(result.stdout).not.toContain(MISSES_HEAD);
  });

  test('--check: код 0, блок «Без пути…» идёт после итога сверки', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const check = run(EXAMPLE, '--check');
    expect(check.code).toBe(0);
    expect(check.stderr).toBe('');
    const out = lines(check.stdout);
    expect(out[0]).toMatch(/^docs gen --check: расхождений нет/);
    expect(out[1]).toBe(`${MISSES_HEAD}19 из 19`);
    expect(out).toHaveLength(2 + 19);
  });

  test('повтор с файлами кода: дерево побайтно то же, записано 0', async () => {
    await project();
    await put(temp().path, code(TODO_CODE.ucDomain, TODO_CODE.ucBackend));
    expect(run(EXAMPLE).code).toBe(0);
    const first = tree();
    const again = run(EXAMPLE);
    expect(again.code).toBe(0);
    expect(summary(again.stdout)).toBe(
      `docs gen: ${DIR} — файлов ${first.size}, записано 0, удалено 0`,
    );
    expect(tree()).toEqual(first);
    expect(run(EXAMPLE, '--check').code).toBe(0);
  });

  test('появился файл кода — страница пересобрана, записан один файл', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    await put(temp().path, code(TODO_CODE.arDomain));
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(summary(result.stdout)).toContain('записано 1, удалено 0');
    expect(tree().get('example/todo/task.md')).toContain('Код:');
  });
});

describe('dmg-core docs gen: чужой файл по пути страницы — отказ, код 1', () => {
  const FOREIGN = 'рукопись автора\n';

  test('запись: ничего не записано, строка с путём', async () => {
    await project();
    await put(temp().path, { [`${DIR}index.md`]: FOREIGN });
    const result = run(EXAMPLE);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(`чужой файл: ${DIR}index.md`);
    expectNoStack(result.stderr);
    expect(tree()).toEqual(new Map([['index.md', FOREIGN]]));
  });

  test('--check: расхождение «чужой файл», код 1', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    writeFileSync(join(temp().path, DIR, 'index.md'), FOREIGN);
    const result = run(EXAMPLE, '--check');
    expect(result.code).toBe(1);
    expect(result.stderr.trim().split('\n')).toEqual([
      `чужой файл: ${DIR}index.md`,
      `docs gen --check: расхождений — 1; пересобери: dmg-core docs gen ${EXAMPLE}`,
    ]);
  });
});

describe('dmg-core docs gen --check', () => {
  test('правка, удаление и лишний файл с маркером: три вида строк по порядку пути, код 1, без записи', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const dir = join(temp().path, DIR);
    const index = readFileSync(join(dir, 'index.md'), 'utf8');
    writeFileSync(join(dir, 'index.md'), `${index}\nправка\n`);
    const extra = `${MARKER}\n\nлишнее\n`;
    writeFileSync(join(dir, 'a-extra.md'), extra);
    const errors = readFileSync(join(dir, 'example/todo/errors.md'), 'utf8');
    expect(errors.length).toBeGreaterThan(0);
    await Bun.file(join(dir, 'example/todo/errors.md')).delete();
    const before = tree();

    const result = run(EXAMPLE, '--check');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim().split('\n')).toEqual([
      `лишний файл: ${DIR}a-extra.md`,
      `нет файла: ${DIR}example/todo/errors.md`,
      `изменён: ${DIR}index.md`,
      `docs gen --check: расхождений — 3; пересобери: dmg-core docs gen ${EXAMPLE}`,
    ]);
    expectNoStack(result.stderr);
    expect(tree()).toEqual(before);
  });

  test('каталога ещё нет: все файлы — «нет файла», каталог не создаётся', async () => {
    await project();
    const check = run(EXAMPLE, '--check');
    expect(check.code).toBe(1);
    expect(existsSync(join(temp().path, DIR))).toBe(false);
    expect(run(EXAMPLE).code).toBe(0);
    const paths = [...tree().keys()];
    expect(check.stderr.trim().split('\n')).toEqual([
      ...paths.map((path) => `нет файла: ${DIR}${path}`),
      `docs gen --check: расхождений — ${paths.length}; пересобери: dmg-core docs gen ${EXAMPLE}`,
    ]);
  });

  test('чужой файл без маркера не попадает в --check', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    writeFileSync(join(temp().path, DIR, 'notes.md'), 'заметка автора\n');
    const check = run(EXAMPLE, '--check');
    expect(check.code).toBe(0);
    expect(check.stderr).toBe('');
  });
});

const NESTED_HINT =
  'Сменился отпечаток — изменились вложенные поля: сверь правку Def, потом пересобери';

/**
 * Приложение из одного модуля: вход операции и payload события берёт из
 * `shape.ts` — его тест переписывает между прогонами, каждый прогон — процесс.
 */
async function shapedProject(): Promise<string> {
  await project();
  const file = join(temp().path, 'entry.ts');
  writeFileSync(
    file,
    `import * as v from '${VALIBOT}';
import {
  AggregateDef, allowAll, AppDef, BaseEntityFields, ErrorDef, EventDef,
  F, ModuleDef, UseCaseDef,
} from '${CORE}';
import { input, payload } from './shape';

const events = EventDef.define('shop.order', {
  placed: { label: 'Оформлен', description: 'Заказ оформлен.', payload: payload(v, F) },
});
const order = AggregateDef.define({
  name: 'order', label: 'Заказ', description: 'Заказ.',
  state: v.object({ ...BaseEntityFields }),
  events,
  errors: ErrorDef.define('ORDER', {}),
});
const place = UseCaseDef.define({
  name: 'place', label: 'Оформить', description: 'Оформляет заказ.',
  type: 'command', aggregate: order, callers: ['user'], policy: allowAll,
  input: input(v, F), output: v.object({}), errors: [],
  emits: [events.placed],
});
const shop = ModuleDef.define({
  name: 'shop', label: 'Лавка', description: 'Лавка.', dependsOn: [],
  aggregates: [order], useCases: [place], reactions: [], jobs: [],
});
export default {
  def: AppDef.define({ name: 'app', label: 'Приложение', description: 'Проба.', modules: [shop] }),
};
`,
  );
  return file;
}

/** Схемы пробы: выражения над `v` и `F`; `count` — тип вложенного поля. */
function shape(over: {
  strict?: boolean;
  count?: string;
  note?: string;
  eventCount?: string;
}): void {
  const {
    strict = true,
    count = "F.int('Число')",
    note = 'Позиции',
    eventCount = "F.int('Число')",
  } = over;
  writeFileSync(
    join(temp().path, 'shape.ts'),
    `export const input = (v: any, F: any) =>
  v.${strict ? 'strictObject' : 'object'}({
    items: v.pipe(v.array(v.object({ count: ${count} })), v.description('${note}')),
  });
export const payload = (v: any, F: any) =>
  v.object({
    meta: v.pipe(v.object({ count: ${eventCount} }), v.description('Мета')),
  });
`,
  );
}

describe('dmg-core docs gen --check: строгость и вложенные поля (К10, К12)', () => {
  const UC = `${DIR}app/shop/place.md`;

  async function changed(over: Parameters<typeof shape>[0]) {
    const file = await shapedProject();
    shape({});
    expect(run(file).code).toBe(0);
    expect(run(file, '--check').code).toBe(0);
    shape(over);
    const check = run(file, '--check');
    expect(check.code).toBe(1);
    return check.stderr.trim().split('\n');
  }

  test('вложенное поле входа сменило тип: страница названа, строка об отпечатке перед итогом', async () => {
    const out = await changed({ count: "F.string('Число')" });
    expect(out).toContain(`изменён: ${UC}`);
    expect(out.at(-2)).toBe(NESTED_HINT);
    expect(out.at(-1)).toStartWith('docs gen --check: расхождений — ');
  });

  test('вложенное поле события: страница строки таблицы и та же строка', async () => {
    const out = await changed({ eventCount: "F.string('Число')" });
    expect(out.filter((line) => line.startsWith('изменён: '))).not.toEqual([]);
    expect(out.at(-2)).toBe(NESTED_HINT);
  });

  test('снята строгость корня: красный, строки об отпечатке нет', async () => {
    const out = await changed({ strict: false });
    expect(out).toContain(`изменён: ${UC}`);
    expect(out).not.toContain(NESTED_HINT);
  });

  test('правка описания самого поля: красный, строки об отпечатке нет', async () => {
    const out = await changed({ note: 'Строки' });
    expect(out).toContain(`изменён: ${UC}`);
    expect(out).not.toContain(NESTED_HINT);
  });
});

describe('dmg-core docs gen: отказ по состоянию — код 1, без стека', () => {
  test('нет docs.generated — отказ с подсказкой, ничего не записано', async () => {
    await put(temp().path, { [CONFIG]: JSON.stringify({}) });
    const result = run(EXAMPLE);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('docs gen: ');
    expect(result.stderr).toContain('"docs": { "generated": ["docs/state/"] }');
    expect(result.stdout).toBe('');
    expectNoStack(result.stderr);
    expect(existsSync(join(temp().path, 'docs'))).toBe(false);
  });

  test('нет .dmg/config.json — тот же отказ', () => {
    const result = run(EXAMPLE);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('"docs": { "generated": ["docs/state/"] }');
    expectNoStack(result.stderr);
  });

  test.each([
    ['два каталога', ['docs/state/', 'docs/llm/']],
    ['файловое место', ['docs/state.md']],
  ])(
    '%s в docs.generated — отказ с названием секции',
    async (_name, generated) => {
      await project(generated);
      const result = run(EXAMPLE);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('docs gen: ');
      expect(result.stderr).toContain('docs.generated');
      expectNoStack(result.stderr);
      expect(existsSync(join(temp().path, 'docs/state'))).toBe(false);
      expect(existsSync(join(temp().path, 'docs/llm'))).toBe(false);
    },
  );

  test('файла приложения нет — префикс docs gen:, путь назван', async () => {
    await project();
    const result = run('нет-такого.ts');
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('docs gen: нет файла нет-такого.ts');
    expectNoStack(result.stderr);
    expect(result.stdout).toBe('');
  });

  test('GraphError при сборке графа — префикс docs gen:, текст ошибки', async () => {
    await project();
    const entry = writeEntry(
      '',
      `{ kind: 'module', label: 'M', description: 'd', props: v.strictObject({}) }`,
    );
    const result = run(entry);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('docs gen: ');
    expect(result.stderr).toContain('Вид узла «module» уже зарегистрирован');
    expectNoStack(result.stderr);
    expect(existsSync(join(temp().path, DIR))).toBe(false);
  });

  test('DocsGenError (вид не из kinds поставщика) — префикс docs gen:, вид назван', async () => {
    await project();
    const entry = writeEntry("docs: () => [{ kind: 'useCase' }],");
    const result = run(entry);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('docs gen: ');
    expect(result.stderr).toContain('useCase');
    expectNoStack(result.stderr);
    expect(existsSync(join(temp().path, DIR))).toBe(false);
  });
});

describe('dmg-core docs gen: ошибки ввода — код 2 и справка', () => {
  test.each([
    ['нет файла', [], 'docs gen: не указан файл приложения'],
    ['лишний аргумент', [EXAMPLE, 'ещё.ts'], 'ещё.ts'],
    ['неизвестный флаг', [EXAMPLE, '--color'], '--color'],
    ['повтор --check', [EXAMPLE, '--check', '--check'], '--check'],
  ])('%s', async (_name, args, fragment) => {
    await project();
    const result = run(...args);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('docs gen: ');
    expect(result.stderr).toContain(fragment);
    expect(result.stderr).toContain(USAGE_GEN);
    expect(result.stdout).toBe('');
    expect(existsSync(join(temp().path, DIR))).toBe(false);
  });

  test('без аргумента, без graph.app и без docs.generated — код 2: файл выбирается до каталога', () => {
    const result = run();
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('docs gen: не указан файл приложения');
    expect(result.stderr).not.toContain('docs.generated');
    expect(result.stderr).toContain(USAGE_GEN);
  });
});

describe('dmg-core docs gen: файл из graph.app', () => {
  const withApp = async (app: string): Promise<void> => {
    await put(temp().path, {
      [CONFIG]: JSON.stringify({ docs: { generated: [DIR] }, graph: { app } }),
      'app.graph.ts': `export { default } from '${EXAMPLE}';\n`,
    });
  };

  test('без аргумента — то же дерево, что с аргументом', async () => {
    await withApp('app.graph.ts');
    expect(run(EXAMPLE).code).toBe(0);
    const byArgument = tree();
    rmSync(join(temp().path, DIR), { recursive: true });
    const result = run();
    expect(result.code).toBe(0);
    expect(tree()).toEqual(byArgument);
  });

  test('graph.app на несуществующий файл и аргумент — успех', async () => {
    await withApp('нет-такого.ts');
    expect(run(EXAMPLE).code).toBe(0);
    const missing = run();
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('нет-такого.ts');
  });

  test('--check без аргумента: последняя строка без файла; с аргументом — с файлом', async () => {
    await withApp('app.graph.ts');
    const bare = run('--check');
    expect(bare.code).toBe(1);
    expect(lines(bare.stderr).at(-1)).toEndWith(
      '; пересобери: dmg-core docs gen',
    );
    const named = run(EXAMPLE, '--check');
    expect(lines(named.stderr).at(-1)).toEndWith(
      `; пересобери: dmg-core docs gen ${EXAMPLE}`,
    );
  });
});
