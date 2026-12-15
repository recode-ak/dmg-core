import { describe, expect, test } from 'bun:test';
import { posix } from 'node:path';
import type { LaunchSheet } from '../../gen/launch-provider.types';
import { MarkdownDoc } from '../docs/markdown-doc';
import { LaunchCatalog } from './launch-catalog';
import type { LaunchCatalogOptions } from './launch-catalog.types';
import { LaunchDoc } from './launch-doc';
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

/**
 * Ссылки создаваемых файлов на `.md` проекта, которого нет ни в проекте, ни
 * среди создаваемых: `<файл> → <цель>`. Пакет и генерируемое — не цель.
 */
function dangling(
  created: readonly { path: string; content: string }[],
  files: Files = {},
): string[] {
  const known = new Set([
    ...Object.keys(files),
    ...created.map((file) => file.path),
  ]);
  return created.flatMap(({ path, content }) =>
    new MarkdownDoc(path, content)
      .links()
      .map(({ target }) =>
        posix.normalize(
          posix.join(posix.dirname(path), target.replace(/#.*$/, '')),
        ),
      )
      .filter(
        (target) =>
          target.endsWith('.md') &&
          !target.includes('node_modules/') &&
          !target.startsWith('docs/state/') &&
          !known.has(target),
      )
      .map((target) => `${path} → ${target}`),
  );
}

const VALUES = 'values — docs/product/about/values.md';
const VALUES_LINE =
  '- [Ценности](../about/values.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта';

describe('LaunchPlan: исходы листов', () => {
  test('пустой проект — все листы создаются, в порядке каталога; тексты без подстановок', () => {
    const result = plan();
    expect(result.create).toHaveLength(22);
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

  test('полный проект — ничего не создаётся: все листы «есть», планы — обычными строками, «Впиши» пусто', () => {
    const result = plan({ ...SHEETS, ...SETTINGS });
    expect(result.files).toEqual([]);
    expect(result.create).toEqual([]);
    expect(result.exists).toHaveLength(22);
    expect(result.exists).toContain(VALUES);
    expect(result.exists).toContain('roadmap — docs/roadmap/index.md');
    expect(result.own).toEqual([]);
    expect(result.inserts).toEqual([]);
    expect(result.settings).toEqual([]);
    expect(result.kept).toContain('docs/product/about/values.md');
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
      'launch.own: неизвестный лист voice',
    ]);
  });

  test('файл инструкций своим не объявляется: объявление не действует — заготовка AGENTS.md ставится, в «по-своему» листа нет', () => {
    const own = [{ sheet: 'instructions', path: 'docs/agents.md' }];
    const files = {
      ...without(SHEETS, 'AGENTS.md'),
      'docs/agents.md': '# П\n',
    };
    const result = plan(files, { own });
    expect(result.create).toEqual(['instructions — AGENTS.md']);
    expect(result.own).toEqual([]);
    expect(plan(SHEETS, { own })).toMatchObject({ create: [], own: [] });
    expect(catalog({ own }).fixedOwn()).toEqual([
      { sheet: 'instructions', path: 'docs/agents.md' },
    ]);
  });

  test.each(['docs/roadmap/index.md', 'docs/product/queues.md'])(
    'якорь планов %s и листа пункта не хватает — пункт plans не планируется целиком',
    (anchor) => {
      const result = plan({ [anchor]: '# Своё\n' });
      expect(result.own).toEqual([`раскладка планов своя — ${anchor}`]);
      expect(result.create).toHaveLength(16);
      expect(result.create.join('\n')).not.toMatch(
        /roadmap|decisions|numbering/,
      );
      expect(result.exists).toEqual([]);
    },
  );

  test('якорь есть, не хватает одного листа пункта — остальные его листы в «есть» не идут', () => {
    const result = plan({
      ...without(SHEETS, 'docs/guides/numbering.md'),
      ...SETTINGS,
    });
    expect(result.create).toEqual([]);
    expect(result.exists).toHaveLength(16);
    expect(result.exists.join('\n')).not.toMatch(/roadmap|decisions|debt/);
    expect(result.own).toEqual([
      'раскладка планов своя — docs/roadmap/index.md',
    ]);
  });

  test('якорь есть, недостающий лист пункта объявлен своим — пункт обычными строками', () => {
    const own = [{ sheet: 'numbering', path: 'docs/numbers.md' }];
    const result = plan(
      { ...without(SHEETS, 'docs/guides/numbering.md'), ...SETTINGS },
      { own },
    );
    expect(result.exists).toHaveLength(21);
    expect(result.own).toEqual(['numbering — docs/numbers.md — файла нет']);
  });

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
    expect(result.settings).toEqual([]);
  });
});

describe('LaunchPlan: строки листов в создаваемых файлах', () => {
  const text = (result: ReturnType<typeof plan>, path: string) =>
    result.files.find((file) => file.path === path)?.content ?? '';

  test('новый проект — каждый файл несёт строки всех листов, названных в нём; ссылок в отсутствующее нет', () => {
    const result = plan();
    const named = catalog()
      .sheets()
      .flatMap((sheet) => sheet.links);
    expect(named.length).toBeGreaterThan(25);
    for (const { file, line } of named) {
      expect(text(result, file).split('\n')).toContain(line);
    }
    expect(dangling(result.files)).toEqual([]);
  });

  test('образец: оглавление документов и дополнение product — строки в порядке каталога, под своим разделом', () => {
    const result = plan();
    expect(text(result, 'docs/index.md')).toBe(`# Документация bakery

**Назначение:** оглавление документов проекта. Как устроена платформа — \`node_modules/dmg-core/llms.txt\`.

---

- [Процесс](./product/index.md) — ведёшь работу или надеваешь шляпу: дополнения проекта к основе пакета
- [Планы](./roadmap/index.md) — ищешь, что отложено, в долге или обсуждается
- [Решения](./decisions.md) — нужно знать, почему в проекте сделано так

## Гайды

- [Команды и гейт](./guides/commands.md) — ищешь команду проверки или готовишь свежую копию
- [Нумерация](./guides/numbering.md) — заводишь запись реестра: серия и следующий номер
`);
    expect(
      text(result, 'docs/product/people/product.md'),
    ).toBe(`# product — дополнение bakery

**Основа:** [product](../../../node_modules/dmg-core/docs/product/people/product.md)

## Знания проекта

- [Продукт](../about/product.md) — всегда: для кого продукт и какую ценность несёт
- [Ценности](../about/values.md) — всегда: с ними сверяешь рамку, заключительный круг и готовое
- [Персоны](../about/personas/index.md) — выбираешь персон и их склад по акторам рамки
- [Персона product](../about/founder.md) — всегда: твоя персона, говоришь от её лица
- [Планы](../../roadmap/index.md) — рядом запланировано похожее: вместе или не мешаем
- [Нумерация](../../guides/numbering.md) — заводишь запись очереди

## Дополнительно к [«Что правишь сам»](../../../node_modules/dmg-core/docs/product/people/product.md#что-правишь-сам)

- Лист продукта, персона product, файлы персон, планы; лист ценностей — только словом владельца продукта.
`);
  });

  test('раскладка планов своя: оглавление создаётся, лист планов есть — строка; пропущенные якорем строк не дают', () => {
    const files = { 'docs/roadmap/index.md': '# Планы свои\n' };
    const result = plan(files);
    const index = text(result, 'docs/index.md');
    expect(index).toContain('- [Планы](./roadmap/index.md) — ');
    expect(index).toContain('- [Команды и гейт](./guides/commands.md) — ');
    expect(index).not.toContain('decisions.md');
    expect(index).not.toContain('numbering.md');
    expect(index).toEndWith('готовишь свежую копию\n');
    const manager = text(result, 'docs/product/manager.md');
    expect(manager).toContain('(../guides/commands.md)');
    expect(manager).not.toContain('numbering.md');
    expect(dangling(result.files, files)).toEqual([]);
  });

  test('свой лист назван по объявленному пути, хотя заготовка не создаётся', () => {
    const own = [{ sheet: 'values', path: 'docs/credo.md' }];
    const result = plan({ 'docs/credo.md': '# Кредо\n' }, { own });
    expect(result.own).toEqual(['values — docs/credo.md']);
    expect(text(result, 'docs/product/people/common.md')).toContain(
      '- [Ценности](../../credo.md) — ',
    );
  });

  test('свой лист объявлен, а файла нет — пометка в «По-своему», строки на него нет', () => {
    const own = [{ sheet: 'values', path: 'docs/credo.md' }];
    const result = plan({}, { own });
    expect(result.own).toEqual(['values — docs/credo.md — файла нет']);
    expect(result.create.join('\n')).not.toContain('values');
    expect(text(result, 'docs/product/people/common.md')).not.toContain(
      'credo.md',
    );
    expect(dangling(result.files)).toEqual([]);
  });

  test('запись по пунктам в обратном порядке: каждый лист назван в каждом своём месте — текстом файла или строкой «Впиши»', () => {
    const files: Record<string, string> = {};
    const inserts: string[] = [];
    for (const item of catalog().items().reverse()) {
      const result = plan(files, {}, [item]);
      for (const file of result.files) files[file.path] = file.content;
      inserts.push(...result.inserts);
    }
    expect(Object.keys(files)).toHaveLength(22);
    for (const sheet of catalog().sheets()) {
      for (const { file, line } of sheet.links) {
        const named = new LaunchDoc(file, files[file] ?? '').names(sheet.path);
        const asked = inserts.some((insert) => insert.endsWith(`: ${line}`));
        expect(`${sheet.name} в ${file}: ${named || asked}`).toBe(
          `${sheet.name} в ${file}: true`,
        );
      }
    }
  });

  test.each(catalog().items())(
    'один пункт %s на пустом проекте — ссылок в отсутствующее нет',
    (item) => {
      expect(dangling(plan({}, {}, [item]).files)).toEqual([]);
    },
  );
});

describe('LaunchPlan: строки «Впиши» листов', () => {
  const COMMON = 'docs/product/people/common.md';
  const missing = without(SHEETS, 'docs/product/about/values.md');

  test('файл места есть и лист не называет — файл, раздел и строка', () => {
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

  test('файл места уже ссылается на путь листа — молчание', () => {
    const result = plan({ ...missing, ...SETTINGS });
    expect(result.create).toEqual([VALUES]);
    expect(result.inserts).toEqual([]);
  });

  test('файла основного места нет и он не создаётся — «сначала пункт», один раз', () => {
    const result = plan(SETTINGS, {}, ['values']);
    expect(result.inserts).toEqual([
      `${COMMON}: файла нет — сначала пункт contour`,
    ]);
  });

  test('файл места создаётся этим же планом — строки «Впиши» нет, в тексте она одна', () => {
    const result = plan(SETTINGS, {}, ['docs', 'contour', 'values']);
    expect(result.inserts).toEqual([]);
    const common = result.files.find((file) => file.path === COMMON);
    expect(common?.content.split(VALUES_LINE)).toHaveLength(2);
    expect(common?.content).not.toContain('../about/product.md');
  });

  test('«Впиши» — по каждому месту листа, чей файл есть и лист не называет; раздела в файле нет — сказано', () => {
    const MANAGER = 'docs/product/manager.md';
    const COMMANDS = '- [Команды и гейт]';
    const result = plan({
      ...without(SHEETS, 'docs/guides/commands.md'),
      ...SETTINGS,
      [MANAGER]: '# Менеджер\n\n## Знания проекта\n',
      [COMMON]: '# Общий блок\n\n## Знания проекта\n',
      'docs/index.md': '# Документы\n',
    });
    expect(result.create).toEqual(['commands — docs/guides/commands.md']);
    expect(result.inserts).toEqual([
      `${MANAGER}, раздел «Знания проекта»: ${COMMANDS}(../guides/commands.md) — запускаешь проверку или готовишь свежую копию`,
      `${COMMON}, раздел «Знания проекта»: ${COMMANDS}(../../guides/commands.md) — ищешь, какой командой проверить`,
      `docs/index.md: раздела «Гайды» нет — заведи его со строкой: ${COMMANDS}(./guides/commands.md) — ищешь команду проверки или готовишь свежую копию`,
    ]);
  });

  test('основное место — свой лист без файла: сказано, что путь объявлен в launch.own', () => {
    const own = [{ sheet: 'common', path: 'docs/team/common.md' }];
    const result = plan(SETTINGS, { own }, ['values']);
    expect(result.inserts).toEqual([
      'docs/team/common.md: файла нет — путь листа common объявлен в launch.own',
    ]);
  });
});

describe('LaunchPlan: листы другого владельца', () => {
  const sheet = (
    name: string,
    path: string,
    content: string,
    links?: LaunchSheet['links'],
  ): LaunchSheet => ({
    name,
    item: 'ui',
    path,
    content,
    step: 'Слой',
    part: 'project',
    required: false,
    risk: 'слой не описан',
    links,
  });
  const UI = {
    owner: 'acme-ui',
    sheets: [
      sheet(
        'ui-specialist',
        'docs/product/people/ui.md',
        '# ui — дополнение {{name}}\n\n## Знания проекта\n\n## Дополнительно к «Выход»\n\n- Своё.\n',
        [
          {
            in: 'people-index',
            line: '- [ui]({{sheet:ui-specialist}}) — рисуешь экран',
          },
        ],
      ),
      sheet('voice', 'docs/product/about/voice.md', '# Голос {{name}}\n', [
        {
          in: 'ui-specialist',
          under: 'Знания проекта',
          line: '- [Голос]({{sheet:voice}}) — пишешь текст экрана',
        },
      ]),
    ],
  };
  const owned = [LAUNCH_TEMPLATES, UI];

  test('место листа — файл листа того же владельца — строка дописана под заголовком; в оглавление ядра — в конец', () => {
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

describe('LaunchPlan: mentions — строки листа о других листах каталога', () => {
  const VOICE = 'docs/product/people/voice.md';
  const base = {
    item: 'ui',
    step: 'Слой',
    part: 'project' as const,
    required: false,
    risk: 'слой не описан',
  };
  const UI = {
    owner: 'acme-ui',
    sheets: [
      {
        ...base,
        name: 'voice-supplement',
        path: VOICE,
        content: '# voice — дополнение {{name}}\n\n## Знания проекта\n',
        mentions: [
          {
            sheet: 'values',
            under: 'Знания проекта',
            line: '- [Ценности]({{sheet:values}}) — сверяешь голос с ценностями',
          },
        ],
      },
      {
        ...base,
        name: 'tone',
        path: 'docs/product/about/tone.md',
        content: '# Тон {{name}}\n',
        links: [
          {
            in: 'voice-supplement',
            under: 'Знания проекта',
            line: '- [Тон]({{sheet:tone}}) — пишешь текст экрана',
          },
        ],
      },
    ],
  };
  const owned = [LAUNCH_TEMPLATES, UI];
  const voice = (result: ReturnType<typeof plan>) =>
    result.files.find((file) => file.path === VOICE)?.content;
  const HEAD = '# voice — дополнение bakery\n\n## Знания проекта\n';
  const TONE = '- [Тон](../about/tone.md) — пишешь текст экрана\n';

  test('названный лист создаётся — строка под разделом, после строк листов, названных в файле', () => {
    const result = plan(SETTINGS, { owned });
    expect(voice(result)).toBe(
      `${HEAD}\n${TONE}- [Ценности](../about/values.md) — сверяешь голос с ценностями\n`,
    );
    expect(result.inserts).toEqual([]);
  });

  test('названный лист у проекта есть — строка есть', () => {
    const result = plan({ ...SHEETS, ...SETTINGS }, { owned }, ['ui']);
    expect(voice(result)).toEndWith(
      '- [Ценности](../about/values.md) — сверяешь голос с ценностями\n',
    );
  });

  test('названный лист объявлен своим — строка ведёт на его место у продукта', () => {
    const own = [{ sheet: 'values', path: 'docs/credo.md' }];
    const result = plan(
      { ...SETTINGS, 'docs/credo.md': '# Кредо\n' },
      { owned, own },
      ['ui'],
    );
    expect(voice(result)).toBe(
      `${HEAD}\n${TONE}- [Ценности](../../credo.md) — сверяешь голос с ценностями\n`,
    );
  });

  test('названного листа нет и он не создаётся — строки нет, ссылок в отсутствующее нет', () => {
    const result = plan(SETTINGS, { owned }, ['ui']);
    expect(voice(result)).toBe(`${HEAD}\n${TONE}`);
    expect(dangling(result.files)).toEqual([]);
  });

  test('к «Впиши» не относятся: файл листа есть — о его mentions молчание', () => {
    const result = plan(
      {
        ...SETTINGS,
        [VOICE]: '# voice\n',
        'docs/product/about/tone.md': '# Тон\n',
      },
      { owned },
      ['ui', 'values'],
    );
    expect(result.create).toEqual([VALUES]);
    expect(result.inserts.join('\n')).not.toContain(VOICE);
  });
});

describe('LaunchPlan: строки «Впиши» настроек', () => {
  const sheets = { ...SHEETS };

  test('настроек нет — ключ и значение по каждой; файл приложения — единственный найденный', () => {
    const result = plan(sheets, {}, undefined, ['scripts/bakery.graph.ts']);
    expect(result.settings).toEqual([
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
      expect(plan(sheets, {}, undefined, graphs).settings[0]).toBe(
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
    expect(result.settings).toEqual([
      'package.json: scripts.docs:gen:check = "dmg-core docs gen --check"',
      'package.json: в scripts.check — шаги docs:check docs:gen:check',
    ]);
  });
});
