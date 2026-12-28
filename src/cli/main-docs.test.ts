import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { put } from './cli.test-kit';

const MAIN = join(import.meta.dir, 'main.ts');
/** Корень пакета: ядро `docs show` — каталог самого CLI */
const CORE_ROOT = join(import.meta.dir, '../..');
const USAGE_DOCS = 'dmg-core docs --check';

const temp = useTempDir('dmg-core-docs-cli-');

/** Процесс `bun main.ts docs …` в корне временного проекта. */
function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, 'docs', ...args], {
    cwd: temp().path,
  });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

const lines = (n: number) => 'строка\n'.repeat(n);

/** Чистое дерево: вход и один лист. */
const CLEAN = {
  'llms.txt': '# Демо\n\n- [Лист](docs/a.md): когда открыть\n',
  'docs/a.md': '# А\n\n**Назначение:** проба.\n',
};

/** Отказ без стека: ни строк `    at `, ни имени исключения. */
function expectNoStack(stderr: string): void {
  expect(stderr).not.toMatch(/^\s+at /m);
  expect(stderr).not.toContain('ProjectConfigError');
  expect(stderr).not.toMatch(/^error:/m);
}

describe('dmg-core docs --check: результат', () => {
  test('чистое дерево — код 0, ошибок нет', async () => {
    await put(temp().path, CLEAN);
    const result = run('--check');
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
  });

  test('нарушения — код 1, строки «DOC-NN: …» по пути и строке, итог в конце', async () => {
    await put(temp().path, {
      'llms.txt':
        '# Демо\n\n- [Лист](docs/a.md)\n- [Битая](docs/нет.md): когда\n',
      'docs/a.md': '**Назначение:** [x](./нет.md)\n',
    });
    const result = run('--check');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    const rows = result.stderr.trim().split('\n');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toStartWith('DOC-04: docs/a.md:1 — ');
    expect(rows[1]).toStartWith('DOC-02: llms.txt:3 — ');
    expect(rows[2]).toStartWith('DOC-04: llms.txt:4 — ');
    expect(rows[3]).toContain('нарушений — 3');
    expectNoStack(result.stderr);
  });
});

describe('dmg-core docs --check: индекс работ (DOC-12)', () => {
  test('запись work/works/ не названа в work/index.md — код 1, DOC-12; названа — код 0', async () => {
    const work = {
      ...CLEAN,
      'work/index.md': '# Работы\n\n## В работе\n\nПусто.\n',
      'work/works/2026-12-14-a/work.md': '# А\n',
    };
    await put(temp().path, work);
    const lost = run('--check');
    expect(lost.code).toBe(1);
    expect(lost.stderr).toContain('DOC-12: work/works/2026-12-14-a — ');
    expect(lost.stderr).toContain('нарушений — 1');

    await put(temp().path, {
      'work/index.md':
        '# Работы\n\n## В работе\n\n- [а](./works/2026-12-14-a/work.md) — малая\n',
    });
    const named = run('--check');
    expect(named.stderr).toBe('');
    expect(named.code).toBe(0);
  });
});

describe('dmg-core docs --check: сдача фазы (DOC-16)', () => {
  test('фаза сдана в tasks.md, сдачи нет — код 1, DOC-16; сдача с пунктами — код 0', async () => {
    await put(temp().path, {
      ...CLEAN,
      'work/index.md':
        '# Работы\n\n## В работе\n\n- [а](./works/2026-12-14-a/spec.md) — трек\n',
      'work/works/2026-12-14-a/spec.md': '# А\n',
      'work/works/2026-12-14-a/tasks.md': '# Задачи\n\n## Ф1\n- [x] сдача\n',
    });
    const lost = run('--check');
    expect(lost.code).toBe(1);
    expect(lost.stderr).toContain(
      'DOC-16: work/works/2026-12-14-a/tasks.md:3 — фаза Ф1 сдана, сдачи нет',
    );

    await put(temp().path, {
      'work/works/2026-12-14-a/journal.md':
        '# Журнал\n\n- **Сдача Ф1.** Отступления: нет. Пробелы: нет.\n',
    });
    const handed = run('--check');
    expect(handed.stderr).toBe('');
    expect(handed.code).toBe(0);
  });
});

describe('dmg-core docs --check: вход проекта (DOC-13)', () => {
  test('AGENTS.md без строки маршрута на лист входа — код 1, DOC-13; со строкой — код 0', async () => {
    await put(temp().path, { ...CLEAN, 'AGENTS.md': '# Демо\n\nПравила.\n' });
    const lost = run('--check');
    expect(lost.code).toBe(1);
    expect(lost.stderr).toContain('DOC-13: AGENTS.md — ');
    expect(lost.stderr).toContain('нарушений — 1');

    await put(temp().path, {
      'AGENTS.md':
        '# Демо\n\n- **Вход** — `node_modules/dmg-core/docs/product/entry.md`\n',
    });
    const named = run('--check');
    expect(named.stderr).toBe('');
    expect(named.code).toBe(0);
  });
});

describe('dmg-core docs --check: вход проекта в репо ядра (DOC-13)', () => {
  test('name пакета dmg-core — лист входа свой, не в node_modules', async () => {
    await put(temp().path, {
      ...CLEAN,
      'package.json': JSON.stringify({ name: 'dmg-core' }),
      'docs/product/entry.md': '# Вход\n\n**Назначение:** проба.\n',
      'AGENTS.md': '# Ядро\n\n- **Вход** — `docs/product/entry.md`\n',
    });
    const result = run('--check');
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
  });
});

describe('dmg-core docs --check: шапка листа (DOC-14)', () => {
  test('лист без строки «Назначение» — код 1, DOC-14; со строкой — код 0', async () => {
    await put(temp().path, { ...CLEAN, 'docs/a.md': '# А\n\nТекст.\n' });
    const lost = run('--check');
    expect(lost.code).toBe(1);
    expect(lost.stderr).toContain('DOC-14: docs/a.md — у листа нет шапки');
    expect(lost.stderr).toContain('нарушений — 1');

    await put(temp().path, CLEAN);
    const headed = run('--check');
    expect(headed.stderr).toBe('');
    expect(headed.code).toBe(0);
  });
});

describe('dmg-core docs --check: поставка (DOC-04)', () => {
  const pkg = (extra: Record<string, unknown>) =>
    JSON.stringify({ name: 'x', version: '1.0.0', ...extra });
  const PROJECT = {
    'llms.txt': '# Демо\n\n- [Лист](docs/a.md): когда открыть\n',
    'docs/a.md': '# А\n\n**Назначение:** [t](../acceptance/a.test.ts)\n',
    'acceptance/a.test.ts': 'export {};\n',
  };
  const ROW =
    'DOC-04: docs/a.md:3 — ссылка ../acceptance/a.test.ts ведёт в acceptance/a.test.ts: файл не едет в поставку';

  test('пакет с files — код 1 и строка, и при FORCE_COLOR', async () => {
    await put(temp().path, {
      ...PROJECT,
      'package.json': pkg({ files: ['docs', 'llms.txt'] }),
    });
    for (const env of [process.env, { ...process.env, FORCE_COLOR: '1' }]) {
      const proc = Bun.spawnSync(['bun', MAIN, 'docs', '--check'], {
        cwd: temp().path,
        env,
      });
      expect(proc.stderr.toString()).toContain(ROW);
      expect(proc.stderr.toString()).toContain('нарушений — 1');
      expect(proc.exitCode).toBe(1);
    }
  });

  test('в PATH нет bun — состав собирает тот bun, что исполняет CLI', async () => {
    await put(temp().path, {
      ...PROJECT,
      'package.json': pkg({ files: ['docs', 'llms.txt'] }),
    });
    const proc = Bun.spawnSync([process.execPath, MAIN, 'docs', '--check'], {
      cwd: temp().path,
      env: { ...process.env, PATH: temp().path },
    });
    expect(proc.stderr.toString()).toContain(ROW);
    expect(proc.exitCode).toBe(1);
  });

  test('тот же проект без files — код 0', async () => {
    await put(temp().path, { ...PROJECT, 'package.json': pkg({}) });
    const result = run('--check');
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
  });
});

describe('dmg-core docs --check: вход и секция docs', () => {
  test('нет конфига: вход llms.txt; его нет — DOC-05, код 1', async () => {
    await put(temp().path, { 'README.md': '# Демо\n' });
    const result = run('--check');
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('DOC-05: llms.txt — ');
    expectNoStack(result.stderr);
  });

  test('docs.entries: вход из конфига вместо llms.txt', async () => {
    await put(temp().path, {
      '.dmg/config.json': JSON.stringify({ docs: { entries: ['START.md'] } }),
      'START.md': '# Старт\n\n- [Лист](docs/a.md) — когда открыть\n',
      'docs/a.md': CLEAN['docs/a.md'],
    });
    const result = run('--check');
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
  });

  test('docs.limits.leaf: бюджет из конфига', async () => {
    await put(temp().path, {
      ...CLEAN,
      'docs/a.md': lines(6),
      '.dmg/config.json': JSON.stringify({ docs: { limits: { leaf: 5 } } }),
    });
    const result = run('--check');
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('DOC-01: docs/a.md — ');
  });

  test('кривая секция docs — код 1, отказ ProjectConfig без стека', async () => {
    await put(temp().path, {
      ...CLEAN,
      '.dmg/config.json': JSON.stringify({ docs: { entries: 'llms.txt' } }),
    });
    const result = run('--check');
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('.dmg/config.json: docs.entries');
    expect(result.stdout).toBe('');
    expectNoStack(result.stderr);
  });
});

describe('dmg-core docs --check: снятые секции доставки (D-129)', () => {
  test('секции skills и instructions в конфиге — код 1, одно сообщение отказа без стека', async () => {
    await put(temp().path, {
      ...CLEAN,
      '.dmg/config.json': JSON.stringify({
        skills: { names: [] },
        instructions: null,
      }),
    });
    const result = run('--check');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      '.dmg/config.json: секции skills, instructions сняты (D-129) — удали их; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md\n',
    );
  });
});

describe('dmg-core docs: ошибки ввода — код 2 и справка', () => {
  test('без --check', async () => {
    await put(temp().path, CLEAN);
    const result = run();
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(USAGE_DOCS);
    expect(result.stdout).toBe('');
  });

  test('неизвестный флаг', async () => {
    await put(temp().path, CLEAN);
    const result = run('--check', '--fix');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('--fix');
    expect(result.stderr).toContain(USAGE_DOCS);
  });

  test('лишний аргумент', async () => {
    await put(temp().path, CLEAN);
    const result = run('--check', 'docs');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(USAGE_DOCS);
  });

  test('только неизвестный флаг без --check', async () => {
    await put(temp().path, CLEAN);
    const result = run('--fix');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(USAGE_DOCS);
  });
});

describe('dmg-core docs show', () => {
  test('docs show D-114 в пустом проекте — запись пакета: источник dmg-core, код 0', () => {
    const result = run('show', 'D-114');
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toStartWith(
      `D-114 — dmg-core, ${join(CORE_ROOT, 'docs/decisions.md')}:`,
    );
    expect(result.stdout).toContain('### D-114. ');
  });

  test('docs show без ID — код 2 и справка со строкой show', () => {
    const result = run('show');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('dmg-core docs show');
    expect(result.stdout).toBe('');
  });
});
