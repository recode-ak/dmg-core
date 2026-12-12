import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  checkHidden,
  checkPackageDocs,
  checkPackagePaths,
  checkScaffold,
  PLUGINS,
  REQUIRED,
} from './consumer-check';

const EXISTING = new Set([
  'node_modules/dmg-core/llms.txt',
  'node_modules/dmg-core/docs',
  'node_modules/dmg-core/docs/reference/rules.md',
]);
const exists = (path: string) => EXISTING.has(path);
const file = (text: string, path = 'AGENTS.md') => ({ path, text });

describe('checkPackagePaths: пути пакета в файле инструкций', () => {
  it('существующие пути (файл и каталог) — без нарушений', () => {
    expect(
      checkPackagePaths(
        [
          file(
            'Вход — `node_modules/dmg-core/docs/` и `node_modules/dmg-core/llms.txt`.\n' +
              'Правила: node_modules/dmg-core/docs/reference/rules.md.',
          ),
        ],
        exists,
      ),
    ).toEqual([]);
  });

  it('несуществующий путь — нарушение с файлом', () => {
    expect(
      checkPackagePaths(
        [file('См. `node_modules/dmg-core/docs/gone.md`')],
        exists,
      ),
    ).toEqual(['AGENTS.md: нет node_modules/dmg-core/docs/gone.md']);
  });

  it('шаблоны с <…> и * не проверяются', () => {
    expect(
      checkPackagePaths(
        [
          file(
            '`node_modules/dmg-core/docs/guides/<вид>.md`, node_modules/dmg-core/src/*',
          ),
        ],
        exists,
      ),
    ).toEqual([]);
  });
});

describe('checkPackageDocs: docs --check в корне установленного пакета', () => {
  // CLI репо вместо установленного: во временном «пакете» только документы.
  const cli = join(import.meta.dir, '../src/cli/main.ts');
  const roots: string[] = [];
  const consumer = (files: Record<string, string>): string => {
    const root = mkdtempSync(join(tmpdir(), 'consumer-check-'));
    roots.push(root);
    for (const [path, text] of Object.entries(files)) {
      const full = join(root, 'node_modules/dmg-core', path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
    return root;
  };
  const llms = '# dmg-core\n\n- [Оглавление](docs/index.md): ищешь раздел\n';
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true });
  });

  it('все цели ссылок в поставке — без нарушений', () => {
    const root = consumer({
      'llms.txt': llms,
      'docs/index.md': '# Оглавление\n',
    });
    expect(checkPackageDocs(root, cli)).toEqual([]);
  });

  it('отказ CLI без строк нарушений — строка с кодом и выводом', () => {
    const root = consumer({
      'llms.txt': llms,
      'fail.ts': "console.error('сбой');\nprocess.exit(3);\n",
    });
    const stub = join(root, 'node_modules/dmg-core/fail.ts');
    expect(checkPackageDocs(root, stub)).toEqual([
      'node_modules/dmg-core: docs --check — код 3: сбой',
    ]);
  });

  it('CLI убит сигналом — строка с сигналом', () => {
    const root = consumer({
      'llms.txt': llms,
      'kill.ts': "process.kill(process.pid, 'SIGKILL');\n",
    });
    const stub = join(root, 'node_modules/dmg-core/kill.ts');
    expect(checkPackageDocs(root, stub)).toEqual([
      'node_modules/dmg-core: docs --check — сигнал SIGKILL',
    ]);
  });

  it('цель не попала в поставку — нарушение с путём от корня потребителя', () => {
    const root = consumer({ 'llms.txt': llms });
    expect(checkPackageDocs(root, cli)).toEqual([
      'DOC-04: node_modules/dmg-core/llms.txt:3 — ссылка docs/index.md ведёт в несуществующий docs/index.md: исправь путь или убери ссылку',
    ]);
  });
});

it('REQUIRED: конфиг проекта и листы поставки — индекс, правила, менеджер, процессы, гайды, долг', () => {
  expect(REQUIRED).toEqual([
    '.dmg/config.json',
    'node_modules/dmg-core/llms.txt',
    'node_modules/dmg-core/README.md',
    'node_modules/dmg-core/docs/index.md',
    'node_modules/dmg-core/docs/reference/rules.md',
    'node_modules/dmg-core/docs/product/manager.md',
    'node_modules/dmg-core/docs/product/index.md',
    'node_modules/dmg-core/docs/guides/index.md',
    'node_modules/dmg-core/docs/roadmap/debt.md',
  ]);
});

describe('скрытые каталоги корня и режим --scaffold', () => {
  const dirs: string[] = [];
  const project = (files: Record<string, string>): string => {
    const root = mkdtempSync(join(tmpdir(), 'consumer-check-root-'));
    dirs.push(root);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  };
  afterEach(() => {
    for (const root of dirs.splice(0)) rmSync(root, { recursive: true });
  });
  const cli = join(import.meta.dir, 'consumer-check.ts');
  const spawn = (root: string, ...flags: string[]) => {
    const run = Bun.spawnSync(['bun', cli, root, ...flags], {
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return {
      code: run.exitCode,
      stderr: run.stderr.toString().split('\n').filter(Boolean),
    };
  };

  it('checkHidden: каталог не из списка разрешённого — нарушение с именем; разрешённый и скрытые файлы — нет', () => {
    const root = project({
      '.dmg/config.json': '{}',
      '.tool-a/x.md': 'x',
      '.gitignore': 'node_modules/\n',
      'src/a.ts': '',
    });
    const found = checkHidden(root, ['.dmg']);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('.tool-a');
    expect(checkHidden(root, ['.dmg', '.tool-a'])).toEqual([]);
  });

  it('checkHidden: по умолчанию разрешён только .dmg', () => {
    expect(checkHidden(project({ '.dmg/config.json': '{}' }))).toEqual([]);
    const found = checkHidden(project({ '.tool-b/x.md': 'x' }));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('.tool-b');
  });

  it('checkScaffold: нет AGENTS.md — нарушение', () => {
    expect(checkScaffold(project({ 'README.md': '' }))).toEqual([
      'нет AGENTS.md',
    ]);
  });

  it('checkScaffold: AGENTS.md без ссылки на llms.txt пакета — нарушение', () => {
    expect(checkScaffold(project({ 'AGENTS.md': '# acme\n' }))).toEqual([
      'AGENTS.md: нет ссылки на node_modules/dmg-core/llms.txt',
    ]);
  });

  it('checkScaffold: битый путь node_modules/dmg-core/… — нарушение; живые — нет', () => {
    const root = project({
      'AGENTS.md':
        '- `node_modules/dmg-core/llms.txt`\n- `node_modules/dmg-core/docs/product/gone.md`\n- `node_modules/dmg-core/docs/product/manager.md`\n',
      'node_modules/dmg-core/llms.txt': '# dmg-core\n',
      'node_modules/dmg-core/docs/product/manager.md': '# М\n',
    });
    expect(checkScaffold(root)).toEqual([
      'AGENTS.md: нет node_modules/dmg-core/docs/product/gone.md',
    ]);
  });

  it('checkScaffold: каркас по § 5 с живыми путями — без нарушений', () => {
    const root = project({
      'AGENTS.md':
        '`node_modules/dmg-core/llms.txt`, `node_modules/dmg-core/docs/product/manager.md`, `node_modules/dmg-core/docs/product/index.md`, `node_modules/dmg-core/docs/product/extending.md`\n',
      'node_modules/dmg-core/llms.txt': '#\n',
      'node_modules/dmg-core/docs/product/manager.md': '#\n',
      'node_modules/dmg-core/docs/product/index.md': '#\n',
      'node_modules/dmg-core/docs/product/extending.md': '#\n',
    });
    expect(checkScaffold(root)).toEqual([]);
  });

  it('скрипт: лишний скрытый каталог в корне — строка в stderr и код 1', () => {
    const run = spawn(project({ '.cache/x.md': 'x' }));
    expect(run.code).toBe(1);
    expect(run.stderr.some((line) => line.includes('.cache'))).toBe(true);
  });

  it('скрипт: без --scaffold AGENTS.md не требуется, с --scaffold — «нет AGENTS.md»', () => {
    const root = project({});
    expect(spawn(root).stderr).not.toContain('нет AGENTS.md');
    expect(spawn(root, '--scaffold').stderr).toContain('нет AGENTS.md');
  });
});

it('PLUGINS: все GritQL-плагины пакета — в установленном пакете', () => {
  expect(PLUGINS).toEqual([
    'node_modules/dmg-core/biome-plugins/api-02-no-manual-publish.grit',
    'node_modules/dmg-core/biome-plugins/api-05-step-methods.grit',
    'node_modules/dmg-core/biome-plugins/api-07-no-call-in-load.grit',
    'node_modules/dmg-core/biome-plugins/arc-09-no-env.grit',
    'node_modules/dmg-core/biome-plugins/code-02-class-members.grit',
    'node_modules/dmg-core/biome-plugins/dom-11-base-fields.grit',
    'node_modules/dmg-core/biome-plugins/dom-12-no-iso-dates.grit',
    'node_modules/dmg-core/biome-plugins/dom-14-no-clock.grit',
    'node_modules/dmg-core/biome-plugins/dom-17-snapshot-repo-only.grit',
    'node_modules/dmg-core/biome-plugins/dom-17-state-uow-only.grit',
    'node_modules/dmg-core/biome-plugins/dom-19-ar-static-factories.grit',
    'node_modules/dmg-core/biome-plugins/err-01-no-throw.grit',
  ]);
});
