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
/** Маркер первой строки сгенерированного файла (контракт брифа, п. 16). */
const MARKER =
  '<!-- Сгенерировано командой dmg-core docs gen из графа приложения — не править. -->';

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
    expect(result.stdout.trim()).toBe(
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
    expect(again.stdout.trim()).toBe(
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
    expect(result.stdout.trim()).toBe(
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

describe('dmg-core docs gen: исходник Def модуля', () => {
  test('модуль с файлом <m>.module.ts по раскладке gen — строка Def: с путём от корня через /', async () => {
    await project();
    const source = 'src/platform/domain/todo/todo.module.ts';
    await put(temp().path, { [source]: 'export {};\n' });
    expect(run(EXAMPLE).code).toBe(0);
    const files = tree();
    expect(files.get('example/todo/index.md')).toContain(`Def: \`${source}\``);
    expect(files.get('example/users/index.md')).not.toContain('Def:');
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
    const errors = readFileSync(join(dir, 'errors.md'), 'utf8');
    expect(errors.length).toBeGreaterThan(0);
    await Bun.file(join(dir, 'errors.md')).delete();
    const before = tree();

    const result = run(EXAMPLE, '--check');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim().split('\n')).toEqual([
      `лишний файл: ${DIR}a-extra.md`,
      `нет файла: ${DIR}errors.md`,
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
