import { describe, expect, test } from 'bun:test';
import {
  existsSync,
  readdirSync,
  readFileSync,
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
const EXAMPLE_APP = join(
  import.meta.dir,
  '../testing/example/platform/domain/example.app.ts',
);
const USAGE_GEN = 'dmg-core docs gen <файл> [--check]';
const DIR = 'docs/state/';
const CONFIG = '.dmg/config.json';
const PAST = 1_600_000_000;
/** Маркер первой строки сгенерированного файла. */
const MARKER = '<!-- dmg-core docs gen — не править -->';
/** Маркер дерева, собранного до сокращения формата: файлы с ним свои. */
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
  const kinds = /\.(module|ar|uc|er|job)\.ts$/;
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

/** Дерево, как его оставила прежняя версия: маркер первой строки — прежний. */
function downgradeTree(): void {
  for (const [path, text] of tree()) {
    writeFileSync(
      join(temp().path, DIR, path),
      text.replace(MARKER, LEGACY_MARKER),
    );
  }
}

describe('dmg-core docs gen: дерево со старым маркером', () => {
  test('пересборка без отказа: каждый файл переписан, ничего не удалено, чужих нет; повтор — записано 0', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    const fresh = tree();
    downgradeTree();
    for (const text of tree().values()) {
      expect(text.startsWith(LEGACY_MARKER)).toBe(true);
    }
    const result = run(EXAMPLE);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(summary(result.stdout)).toBe(
      `docs gen: ${DIR} — файлов ${fresh.size}, записано ${fresh.size}, удалено 0`,
    );
    expect(tree()).toEqual(fresh);
    const again = run(EXAMPLE);
    expect(summary(again.stdout)).toBe(
      `docs gen: ${DIR} — файлов ${fresh.size}, записано 0, удалено 0`,
    );
  });

  test('--check: «изменён» у каждого файла, итог по числу, код 1, без записи; после пересборки — код 0', async () => {
    await project();
    expect(run(EXAMPLE).code).toBe(0);
    downgradeTree();
    const before = tree();
    const check = run(EXAMPLE, '--check');
    expect(check.code).toBe(1);
    expect(check.stdout).toBe('');
    expect(check.stderr.trim().split('\n')).toEqual([
      ...[...before.keys()].map((path) => `изменён: ${DIR}${path}`),
      `docs gen --check: расхождений — ${before.size}; пересобери: dmg-core docs gen ${EXAMPLE}`,
    ]);
    expectNoStack(check.stderr);
    expect(tree()).toEqual(before);
    expect(run(EXAMPLE).code).toBe(0);
    expect(run(EXAMPLE, '--check').code).toBe(0);
  });

  test('лишний файл: со старым маркером и с новым удаляются, без маркера остаётся', async () => {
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
      `docs gen: ${DIR} — файлов ${files.size}, записано 0, удалено 2`,
    );
    expect(existsSync(join(dir, 'gone'))).toBe(false);
    expect(existsSync(join(dir, 'new.md'))).toBe(false);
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
    expect(files.get('example/users/index.md')).not.toContain('Код:');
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
    expect(out[1]).toBe(`${MISSES_HEAD}16 из 16`);
    expect(out).toHaveLength(2 + 16);
    const line = out.find((l) => l.startsWith('  example/todo/createTask — '));
    expect(line).toContain(NO_DOMAIN);
    expect(line).toContain(NO_BACKEND);
    for (const text of files.values()) expect(text).not.toContain('Код:');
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
    expect(out[1]).toBe(`${MISSES_HEAD}16 из 16`);
    expect(out).toHaveLength(2 + 16);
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
});
