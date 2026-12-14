import { describe, expect, test } from 'bun:test';
import { LaunchCatalog } from './launch-catalog';
import type { LaunchCatalogOptions, LaunchSheet } from './launch-catalog.types';
import { LaunchPlan } from './launch-plan';
import { LAUNCH_TEMPLATES } from './launch-templates';

type Files = Readonly<Record<string, string>>;

const catalog = (options: Partial<LaunchCatalogOptions> = {}) =>
  new LaunchCatalog({ name: 'bakery', owned: [LAUNCH_TEMPLATES], ...options });

const plan = (
  files: Files = {},
  options: Partial<LaunchCatalogOptions> = {},
  items?: readonly string[],
  graphs: readonly string[] = [],
) =>
  new LaunchPlan(catalog(options), {
    read: (path) => files[path],
    graphs,
  }).build(items);

/** Все листы ядра на местах по умолчанию — как после записи пустого проекта */
const SHEETS: Files = Object.fromEntries(
  plan().files.map((file) => [file.path, file.content]),
);

/** Настройки заданы: строк «Впиши» о настройке нет */
const SETTINGS: Files = {
  '.dmg/config.json': JSON.stringify({
    graph: { app: 'scripts/bakery.graph.ts' },
    docs: { generated: ['docs/state/'] },
  }),
  'package.json': JSON.stringify({
    scripts: {
      'docs:check': 'dmg-core docs --check',
      'docs:gen': 'dmg-core docs gen',
      'docs:gen:check': 'dmg-core docs gen --check',
      check: 'bun run --parallel docs:check docs:gen:check lint test',
    },
  }),
};

const without = (files: Files, ...paths: string[]): Files =>
  Object.fromEntries(
    Object.entries(files).filter(([path]) => !paths.includes(path)),
  );

const VALUES = 'values — docs/product/about/values.md';
const VALUES_LINE =
  '- [Ценности](../about/values.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта';

describe('LaunchPlan: исходы листов', () => {
  test('пустой проект — все листы создаются, в порядке каталога; тексты без подстановок', () => {
    const result = plan();
    expect(result.create).toHaveLength(23);
    expect(result.create[0]).toBe('entry — llms.txt');
    expect(result.create.at(-1)).toBe('instructions — AGENTS.md');
    expect(result.exists).toEqual([]);
    expect(result.own).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(
      catalog()
        .sheets()
        .map((sheet) => sheet.path),
    );
    for (const file of result.files) expect(file.content).not.toContain('{{');
  });

  test('полный проект — ничего не создаётся: листы «есть», планы — строкой якоря, «Впиши» пусто', () => {
    const result = plan({ ...SHEETS, ...SETTINGS });
    expect(result.files).toEqual([]);
    expect(result.create).toEqual([]);
    expect(result.exists).toHaveLength(17);
    expect(result.exists).toContain(VALUES);
    expect(result.own).toEqual([
      'раскладка планов своя — docs/roadmap/index.md',
    ]);
    expect(result.inserts).toEqual([]);
  });

  test('лист из launch.own — «по-своему» по своему пути, заготовка не создаётся; неизвестное имя названо', () => {
    const own = [
      { sheet: 'values', path: 'docs/product/about/product.md' },
      { sheet: 'voice', path: 'docs/voice.md' },
    ];
    const result = plan(without(SHEETS, 'docs/product/about/values.md'), {
      own,
    });
    expect(result.create).toEqual([]);
    expect(result.exists).not.toContain(VALUES);
    expect(result.own).toEqual([
      'values — docs/product/about/product.md',
      'раскладка планов своя — docs/roadmap/index.md',
      'launch.own: неизвестный лист voice',
    ]);
  });

  test.each(['docs/roadmap/index.md', 'docs/product/queues.md'])(
    'якорь планов %s — пункт plans не планируется целиком',
    (anchor) => {
      const result = plan({ [anchor]: '# Своё\n' });
      expect(result.own).toEqual([`раскладка планов своя — ${anchor}`]);
      expect(result.create).toHaveLength(17);
      expect(result.create.join('\n')).not.toMatch(
        /roadmap|decisions|numbering/,
      );
      expect(result.exists).toEqual([]);
    },
  );

  test('названные пункты — только их листы; якорь и настройки — без них', () => {
    const result = plan({ 'docs/roadmap/index.md': '# Своё\n' }, {}, [
      'values',
      'personas',
    ]);
    expect(result.create).toEqual([
      VALUES,
      'personas — docs/product/about/personas/index.md',
      'traits — docs/product/about/personas/traits.md',
    ]);
    expect(result.files).toHaveLength(3);
    expect(result.own).toEqual([]);
    expect(result.inserts.join('\n')).not.toContain('package.json');
  });
});

describe('LaunchPlan: строки «Впиши» листов', () => {
  const COMMON = 'docs/product/people/common.md';
  const missing = without(SHEETS, 'docs/product/about/values.md');

  test('файл link.from есть и лист не называет — файл, раздел и строка', () => {
    const result = plan({
      ...missing,
      ...SETTINGS,
      [COMMON]: '# Общий блок\n\n## Знания проекта\n',
    });
    expect(result.create).toEqual([VALUES]);
    expect(result.inserts).toEqual([
      `${COMMON}, раздел «Знания проекта»: ${VALUES_LINE}`,
    ]);
  });

  test('файл link.from уже ссылается на путь листа — молчание', () => {
    const result = plan({ ...missing, ...SETTINGS });
    expect(result.create).toEqual([VALUES]);
    expect(result.inserts).toEqual([]);
  });

  test('файла link.from нет и он не создаётся — «сначала пункт»', () => {
    const result = plan(SETTINGS, {}, ['values']);
    expect(result.inserts).toEqual([
      `${COMMON}: файла нет — сначала пункт contour`,
    ]);
  });

  test('файл link.from создаётся этим же планом — строки «Впиши» нет, в тексте она одна', () => {
    const result = plan(SETTINGS, {}, ['docs', 'contour', 'values']);
    expect(result.inserts).toEqual([]);
    const common = result.files.find((file) => file.path === COMMON);
    expect(common?.content.split(VALUES_LINE)).toHaveLength(2);
  });
});

describe('LaunchPlan: листы другого владельца', () => {
  const sheet = (
    name: string,
    path: string,
    content: string,
    link?: LaunchSheet['link'],
  ): LaunchSheet => ({
    name,
    item: 'ui',
    path,
    content,
    step: 'Слой',
    required: false,
    risk: 'слой не описан',
    link,
  });
  const UI = {
    owner: 'acme-ui',
    sheets: [
      sheet(
        'ui-specialist',
        'docs/product/people/ui.md',
        '# ui — дополнение {{name}}\n\n## Знания проекта\n\n## Дополнительно к «Выход»\n\n- Своё.\n',
        {
          from: 'docs/product/people/index.md',
          line: '- [ui]({{sheet:ui-specialist}}) — рисуешь экран',
        },
      ),
      sheet('voice', 'docs/product/about/voice.md', '# Голос {{name}}\n', {
        from: 'docs/product/people/ui.md',
        under: 'Знания проекта',
        line: '- [Голос]({{sheet:voice}}) — пишешь текст экрана',
      }),
    ],
  };
  const owned = [LAUNCH_TEMPLATES, UI];

  test('link листа ведёт в файл листа того же владельца — строка дописана под заголовком; в оглавление ядра — в конец', () => {
    const result = plan(SETTINGS, { owned });
    const text = (path: string) =>
      result.files.find((file) => file.path === path)?.content;
    expect(text('docs/product/people/ui.md')).toBe(
      '# ui — дополнение bakery\n\n## Знания проекта\n\n- [Голос](../about/voice.md) — пишешь текст экрана\n\n## Дополнительно к «Выход»\n\n- Своё.\n',
    );
    expect(text('docs/product/people/index.md')).toEndWith(
      '- [user](./user.md) — говоришь от лица персоны проекта\n- [ui](./ui.md) — рисуешь экран\n',
    );
    expect(result.inserts).toEqual([]);
  });

  test('файл ядра уже есть — лист поставщика печатается строкой «Впиши»', () => {
    const result = plan({ ...SHEETS, ...SETTINGS }, { owned });
    expect(result.create).toEqual([
      'ui-specialist — docs/product/people/ui.md',
      'voice — docs/product/about/voice.md',
    ]);
    expect(result.inserts).toEqual([
      'docs/product/people/index.md: - [ui](./ui.md) — рисуешь экран',
    ]);
  });
});

describe('LaunchPlan: строки «Впиши» настроек', () => {
  const sheets = { ...SHEETS };

  test('настроек нет — ключ и значение по каждой; файл приложения — единственный найденный', () => {
    const result = plan(sheets, {}, undefined, ['scripts/bakery.graph.ts']);
    expect(result.inserts).toEqual([
      '.dmg/config.json: graph.app = "scripts/bakery.graph.ts"',
      '.dmg/config.json: docs.generated = ["docs/state/"]',
      'package.json: scripts.docs:check = "dmg-core docs --check"',
      'package.json: scripts.docs:gen = "dmg-core docs gen"',
      'package.json: scripts.docs:gen:check = "dmg-core docs gen --check"',
      'package.json: в scripts.check — шаги docs:check docs:gen:check',
    ]);
  });

  test('файлов приложения нет или несколько — подсказка вместо пути', () => {
    for (const graphs of [[], ['scripts/a.graph.ts', 'scripts/b.graph.ts']]) {
      expect(plan(sheets, {}, undefined, graphs).inserts[0]).toBe(
        '.dmg/config.json: graph.app = "<путь к файлу приложения>"',
      );
    }
  });

  test('заданная настройка не печатается; гейт без одного шага — строка с обоими', () => {
    const result = plan({
      ...sheets,
      '.dmg/config.json': SETTINGS['.dmg/config.json'] ?? '',
      'package.json': JSON.stringify({
        scripts: {
          'docs:check': 'dmg-core docs --check',
          'docs:gen': 'bunx dmg-core docs gen',
          check: 'bun run docs:check && bun test',
        },
      }),
    });
    expect(result.inserts).toEqual([
      'package.json: scripts.docs:gen:check = "dmg-core docs gen --check"',
      'package.json: в scripts.check — шаги docs:check docs:gen:check',
    ]);
  });
});
