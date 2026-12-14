import { describe, expect, test } from 'bun:test';
import { Violation } from '../../arch/violation';
import type { LaunchSheet } from '../../gen/launch-provider.types';
import { MarkdownDoc } from '../docs/markdown-doc';
import { LaunchCatalog } from './launch-catalog';
import type { LaunchCatalogOptions } from './launch-catalog.types';
import { LaunchPlan } from './launch-plan';
import { LaunchReadiness } from './launch-readiness';
import { LAUNCH_STEPS, LAUNCH_TEMPLATES } from './launch-templates';

type Files = Readonly<Record<string, string>>;

type Options = Partial<LaunchCatalogOptions> & {
  /** Пути вне дерева документов; прочие `.md` и вход — в дереве */
  readonly outside?: readonly string[];
  readonly violations?: readonly Violation[];
};

const catalog = (options: Partial<LaunchCatalogOptions> = {}) =>
  new LaunchCatalog({ name: 'bakery', owned: [LAUNCH_TEMPLATES], ...options });

function check(files: Files, options: Options = {}) {
  const { outside = [], violations = [], ...rest } = options;
  const docs = Object.entries(files)
    .filter(([path]) => path.endsWith('.md') || path === 'llms.txt')
    .filter(([path]) => path !== 'AGENTS.md' && !outside.includes(path))
    .map(([path, text]) => new MarkdownDoc(path, text));
  return new LaunchReadiness({
    catalog: catalog(rest),
    project: { read: (path) => files[path], graphs: [] },
    docs,
    violations,
    steps: LAUNCH_STEPS,
  }).check();
}

const SETTINGS: Files = {
  '.dmg/config.json': JSON.stringify({
    graph: { app: 'scripts/bakery.graph.ts' },
    docs: { generated: ['docs/state/'] },
  }),
  'package.json': JSON.stringify({
    scripts: { check: 'bun run docs:check && bun run docs:gen:check' },
  }),
};

/** Проект сразу после `launch --write`: все заготовки ядра, настройки заданы */
const FRESH: Files = {
  ...Object.fromEntries(
    new LaunchPlan(catalog(), { read: () => undefined, graphs: [] })
      .build()
      .files.map((file) => [file.path, file.content]),
  ),
  ...SETTINGS,
};

const PERSONAS = 'docs/product/about/personas/index.md';
const PRODUCT = 'docs/product/about/product.md';
const VALUES = 'docs/product/about/values.md';
const TRAITS = 'docs/product/about/personas/traits.md';
const COMMON = 'docs/product/people/common.md';
const FILL = '> **Заполнить:** что — шаг «Ценности» листа запуска';
const LATER = '> **Позже:** ещё спорим — после первой работы';

/** Пометки сняты ответами, персона названа: готовый продукт */
const READY: Files = {
  ...Object.fromEntries(
    Object.entries(FRESH).map(([path, text]) => [
      path,
      text.replace(/^> \*\*Заполнить:\*\* .*$/gm, 'Ответ человека.'),
    ]),
  ),
  [PERSONAS]:
    `${FRESH[PERSONAS]}\n- [Асель](./asel.md) — владелица пекарни\n`.replace(
      /^> \*\*Заполнить:\*\* .*$/m,
      'Со слов владельца.',
    ),
  'docs/product/about/personas/asel.md': '# Асель\n\n**Кто:** пекарь.\n',
};

const withFile = (path: string, text: string | undefined): Files =>
  Object.fromEntries(
    Object.entries({ ...READY, [path]: text }).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, value]],
    ),
  );

const EMPTY = { missing: [], later: [], own: [] };

describe('LaunchReadiness: готов и не готов', () => {
  test('листы заполнены, настройки заданы — все группы пусты', () => {
    expect(check(READY)).toEqual(EMPTY);
  });

  test('проект сразу после записи — «не хватает» ровно листы с пометками, в порядке шагов листа запуска, строка — шаг, путь, что сделать, чем грозит', () => {
    const { missing, later, own } = check(FRESH);
    expect(missing.map((line) => line.split(' — ').slice(0, 2))).toEqual([
      ['шаг «Продукт»', 'llms.txt'],
      ['шаг «Продукт»', PRODUCT],
      ['шаг «Ценности»', VALUES],
      ['шаг «Персоны»', PERSONAS],
      ['шаг «Персоны»', TRAITS],
      ['шаг «Персона product»', 'docs/product/about/founder.md'],
      ['шаг «Стек и команды»', 'docs/product/about/tech-stack.md'],
      ['шаг «Стек и команды»', 'docs/guides/commands.md'],
      ['шаг «Очереди и планы»', 'docs/roadmap/deferred.md'],
      ['шаг «Очереди и планы»', 'docs/guides/numbering.md'],
      ['шаг «Файл инструкций»', 'AGENTS.md'],
    ]);
    expect(missing[1]).toBe(
      `шаг «Продукт» — ${PRODUCT} — заполни по пометкам «Заполнить» (строки: 5, 9, 13); агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса`,
    );
    expect({ later, own }).toEqual({ later: [], own: [] });
  });
});

describe('LaunchReadiness: исходы листа', () => {
  test('файла нет — «не хватает» с обоими путями: пункт записи или свой лист в launch.own', () => {
    expect(check(withFile(VALUES, undefined)).missing).toEqual([
      `шаг «Ценности» — ${VALUES} — файла нет: dmg-core launch --write values — или объяви свой лист: launch.own, лист values; решения принимаются без опоры: нечем сверить, чем продукт не поступится`,
    ]);
  });

  test('файл есть, но вне дерева документов — «не хватает» со строкой основного места; файл инструкций в дерево не входит', () => {
    const files = {
      ...READY,
      [COMMON]: (READY[COMMON] ?? '').replace(/^- \[Ценности\].*\n/m, ''),
    };
    const { missing } = check(files, { outside: [VALUES] });
    expect(missing).toEqual([
      `шаг «Ценности» — ${VALUES} — вне дерева документов: впиши в ${COMMON}, раздел «Знания проекта» строку: - [Ценности](../about/values.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта; решения принимаются без опоры: нечем сверить, чем продукт не поступится`,
    ]);
  });

  test('вне дерева, а основное место лист уже называет — сказано, что место само вне дерева; лист входа — назвать входом', () => {
    const INDEX = 'docs/product/people/index.md';
    const files = {
      ...READY,
      [INDEX]: (READY[INDEX] ?? '').replace(/^- \[Общий блок\].*\n/m, ''),
    };
    const { missing } = check(files, {
      outside: [COMMON, VALUES, 'llms.txt'],
    });
    expect(missing.map((line) => line.split('; ')[0])).toEqual([
      `шаг «Каркас» — ${COMMON} — вне дерева документов: впиши в ${INDEX} строку: - [Общий блок](./common.md) — входишь в комнату: основа и дополнение проекта, один раз до первой шляпы`,
      'шаг «Продукт» — llms.txt — вне дерева документов: назови его входом: docs.entries в .dmg/config.json',
      `шаг «Ценности» — ${VALUES} — вне дерева документов: его называет ${COMMON}, а тот сам вне дерева`,
    ]);
  });

  test('вне дерева, а файла основного места нет — сначала пункт места; место объявлено своим — сказано об объявлении', () => {
    const files = withFile(COMMON, undefined);
    const lines = (own?: Options['own']) =>
      check(files, { outside: [VALUES], own })
        .missing.filter((line) => line.includes(VALUES))
        .map((line) => line.split('; ')[0]);
    expect(lines()).toEqual([
      `шаг «Ценности» — ${VALUES} — вне дерева документов: файла места ${COMMON} нет — сначала dmg-core launch --write contour`,
    ]);
    expect(lines([{ sheet: 'common', path: 'docs/team/common.md' }])).toEqual([
      `шаг «Ценности» — ${VALUES} — вне дерева документов: файла места docs/team/common.md нет — путь листа common объявлен в launch.own`,
    ]);
  });

  test('пометка «Заполнить» — «не хватает»; в блоке кода и не с начала строки — не пометка', () => {
    const text = (mark: string) => `# Ценности\n\n${mark}\n`;
    expect(check(withFile(VALUES, text(FILL))).missing).toEqual([
      `шаг «Ценности» — ${VALUES} — заполни по пометкам «Заполнить» (строки: 3); решения принимаются без опоры: нечем сверить, чем продукт не поступится`,
    ]);
    for (const mark of [`\`\`\`\n${FILL}\n\`\`\``, `Пример: ${FILL}`]) {
      expect(check(withFile(VALUES, text(mark)))).toEqual(EMPTY);
    }
  });

  test.each([
    ['переводы строк CRLF', (mark: string) => `# Ценности\r\n\r\n${mark}\r\n`],
    ['отступ перед пометкой', (mark: string) => `# Ценности\n\n  ${mark}\n`],
    ['пометка в пункте списка', (mark: string) => `# Ценности\n\n- ${mark}\n`],
    [
      'пометка в нумерованном пункте',
      (mark: string) => `# Ценности\n\n1. ${mark}\n`,
    ],
    [
      'нумерованный пункт со скобкой',
      (mark: string) => `# Ценности\n\n12) ${mark}\n`,
    ],
  ])('%s — пометки «Заполнить» и «Позже» видны', (_, text) => {
    expect(check(withFile(VALUES, text(FILL))).missing).toEqual([
      `шаг «Ценности» — ${VALUES} — заполни по пометкам «Заполнить» (строки: 3); решения принимаются без опоры: нечем сверить, чем продукт не поступится`,
    ]);
    expect(check(withFile(VALUES, text(LATER)))).toEqual({
      ...EMPTY,
      later: [`шаг «Ценности» — ${VALUES} — ещё спорим — после первой работы`],
    });
  });

  test('пометка в блоке кода не считается и в файле с CRLF, и с отступом', () => {
    for (const mark of [FILL, LATER, `  ${FILL}`, `- ${LATER}`]) {
      const text = `# Ценности\r\n\r\n\`\`\`\r\n${mark}\r\n\`\`\`\r\n`;
      expect(check(withFile(VALUES, text))).toEqual(EMPTY);
    }
  });

  test('пометка «Позже» у необязательного листа — «позже», готовности не мешает', () => {
    expect(check(withFile(VALUES, `# Ценности\n\n${LATER}\n`))).toEqual({
      ...EMPTY,
      later: [`шаг «Ценности» — ${VALUES} — ещё спорим — после первой работы`],
    });
  });

  test('рядом с «Позже» осталась «Заполнить» — «не хватает», в «позже» лист не идёт', () => {
    const result = check(
      withFile(VALUES, `# Ценности\n\n${LATER}\n\n${FILL}\n`),
    );
    expect(result.later).toEqual([]);
    expect(result.missing).toHaveLength(1);
  });

  test('«Позже» у обязательного листа и «Позже» без причины или срока — «не хватает»', () => {
    expect(
      check(withFile(PRODUCT, `# Продукт\n\n## Для кого\n\n${LATER}\n`))
        .missing,
    ).toEqual([
      `шаг «Продукт» — ${PRODUCT} — пометка «Позже» в строке 5 не принимается: шаг обязателен к первой работе; агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса`,
    ]);
    expect(
      check(withFile(VALUES, '# Ценности\n\n> **Позже:** потом\n')).missing,
    ).toEqual([
      `шаг «Ценности» — ${VALUES} — пометка «Позже» в строке 3 — без причины или срока: > **Позже:** <причина> — <когда вернуться>; решения принимаются без опоры: нечем сверить, чем продукт не поступится`,
    ]);
  });
});

describe('LaunchReadiness: по-своему', () => {
  const own = [{ sheet: 'values', path: PRODUCT }];

  test('лист из launch.own, файл есть и в дереве — «по-своему»; файл по умолчанию не нужен', () => {
    expect(check(withFile(VALUES, undefined), { own })).toEqual({
      ...EMPTY,
      own: [`values — ${PRODUCT}`],
    });
  });

  test('launch.own называет файл, которого нет, — «не хватает»: так называется и свой лист, на который ведёт заготовка его пункта', () => {
    const result = check(READY, {
      own: [{ sheet: 'traits', path: 'docs/team/traits.md' }],
    });
    expect(result.missing).toEqual([
      'шаг «Персоны» — docs/team/traits.md — launch.own называет docs/team/traits.md, файла нет: создай файл или поправь объявление; на спорное решение не позвать двоих с разным складом',
    ]);
    expect(result.own).toEqual([]);
  });

  test('свой лист с пометкой «Заполнить» — «не хватает», в «по-своему» не идёт', () => {
    const files = { ...READY, 'docs/credo.md': `# Кредо\n\n${FILL}\n` };
    const result = check(files, {
      own: [{ sheet: 'values', path: 'docs/credo.md' }],
    });
    expect(result.missing).toEqual([
      'шаг «Ценности» — docs/credo.md — заполни по пометкам «Заполнить» (строки: 3); решения принимаются без опоры: нечем сверить, чем продукт не поступится',
    ]);
    expect(result.own).toEqual([]);
  });

  test('свой лист с путём не .md, когда лист по умолчанию — документ .md, — «не хватает»; у листа ядра с путём не .md правила нет', () => {
    const files = { ...READY, 'docs/values.txt': 'Ценности.\n' };
    const lines = (sheet: string, path: string) =>
      check(files, { own: [{ sheet, path }] }).missing.map(
        (line) => line.split('; ')[0],
      );
    expect(lines('values', 'docs/values.txt')).toEqual([
      'шаг «Ценности» — docs/values.txt — launch.own называет docs/values.txt — лист должен быть документом .md',
    ]);
    expect(lines('entry', 'docs/start.txt')).toEqual([
      'шаг «Продукт» — docs/start.txt — launch.own называет docs/start.txt, файла нет: создай файл или поправь объявление',
    ]);
  });

  test('свой лист продукта без раздела «Для кого» — «по-своему»: своя форма не сверяется', () => {
    const files = { ...READY, 'docs/about.md': '# О нас\n\nПечём хлеб.\n' };
    expect(
      check(files, { own: [{ sheet: 'product', path: 'docs/about.md' }] }),
    ).toEqual({ ...EMPTY, own: ['product — docs/about.md'] });
  });

  test('свой лист входа вне дерева — назвать входом в настройке; лист без мест, не вход, — общий совет', () => {
    const files = {
      ...READY,
      'docs/start.md': '# Вход\n',
      'docs/voice.md': '# Голос\n',
    };
    const voice = {
      name: 'voice',
      item: 'ui',
      path: 'docs/voice.md',
      content: '# Голос\n',
      step: 'Голос',
      required: false,
      risk: 'слой не описан',
    };
    const { missing } = check(files, {
      owned: [LAUNCH_TEMPLATES, { owner: 'acme-ui', sheets: [voice] }],
      own: [{ sheet: 'entry', path: 'docs/start.md' }],
      outside: ['docs/start.md', 'docs/voice.md'],
    });
    expect(missing.map((line) => line.split('; ')[0])).toEqual([
      'шаг «Продукт» — docs/start.md — вне дерева документов: назови его входом: docs.entries в .dmg/config.json',
      'шаг «Голос» — docs/voice.md — вне дерева документов: назови его в документе дерева',
    ]);
  });

  test('файл инструкций своим не объявляется: объявление — «не хватает», в «по-своему» не идёт; сверяется AGENTS.md', () => {
    const own = [{ sheet: 'instructions', path: 'docs/agents.md' }];
    const files = { ...READY, 'docs/agents.md': '# Правила\n' };
    const declared =
      'шаг «Файл инструкций» — docs/agents.md — launch.own называет docs/agents.md — файл инструкций проекта один: AGENTS.md в корне; убери объявление; сессия не знает языка, данных и запретов проекта';
    expect(check(files, { own })).toEqual({ ...EMPTY, missing: [declared] });
    const gone = Object.fromEntries(
      Object.entries(files).filter(([path]) => path !== 'AGENTS.md'),
    );
    const absent =
      'шаг «Файл инструкций» — AGENTS.md — файла нет: dmg-core launch --write instructions; сессия не знает языка, данных и запретов проекта';
    expect(check(gone, { own })).toEqual({
      ...EMPTY,
      missing: [absent, declared],
    });
    expect(check(gone).missing).toEqual([absent]);
  });

  test('свой лист вне дерева — «не хватает» со строкой на его путь; имя не из каталога — «не хватает» без шага', () => {
    const files = { ...READY, 'docs/credo.md': '# Кредо\n' };
    const result = check(files, {
      own: [
        { sheet: 'values', path: 'docs/credo.md' },
        { sheet: 'gone', path: 'docs/gone.md' },
      ],
      outside: ['docs/credo.md'],
    });
    expect(result.missing).toEqual([
      `шаг «Ценности» — docs/credo.md — вне дерева документов: впиши в ${COMMON}, раздел «Знания проекта» строку: - [Ценности](../../credo.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта; решения принимаются без опоры: нечем сверить, чем продукт не поступится`,
      'launch.own: неизвестный лист gone — убери объявление или верни пакет, который принёс лист',
    ]);
  });

  test('якорь планов: пункт plans — одной строкой «по-своему», его листы не сверяются', () => {
    const files = Object.fromEntries(
      Object.entries(READY).filter(
        ([path]) => path !== 'docs/roadmap/deferred.md',
      ),
    );
    expect(check(files)).toEqual({
      ...EMPTY,
      own: ['раскладка планов своя — docs/roadmap/index.md'],
    });
  });
});

describe('LaunchReadiness: свои проверки листов ядра', () => {
  test('лист продукта без раздела «Для кого» — «не хватает»', () => {
    expect(
      check(withFile(PRODUCT, '# Продукт\n\nПечём хлеб.\n')).missing,
    ).toEqual([
      `шаг «Продукт» — ${PRODUCT} — нет раздела «Для кого»: назови людей продукта; агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса`,
    ]);
  });

  test.each([
    ['ссылок нет', '# Персоны\n'],
    ['назван только склад', '# Персоны\n\n- [Склад](./traits.md)\n'],
    ['файла персоны нет', '# Персоны\n\n- [Дана](./dana.md)\n'],
    ['файл в другом каталоге', '# Персоны\n\n- [Продукт](../product.md)\n'],
  ])('оглавление персон: %s — «не хватает»', (_, text) => {
    expect(check(withFile(PERSONAS, text)).missing).toEqual([
      `шаг «Персоны» — ${PERSONAS} — оглавление не называет ни одного существующего файла персоны: заведи файл рядом с оглавлением и назови его ссылкой; работу не на ком примерить: нет людей, от лица которых агент проверяет, нужна ли она`,
    ]);
  });

  test('нарушение DOC-13 относится к файлу инструкций, а не к строке о документах: в её счёт идут остальные', () => {
    const route = new Violation('DOC-13', 'AGENTS.md — вход проекта не ведёт');
    const line =
      'шаг «Файл инструкций» — AGENTS.md — строка маршрута на лист входа не на месте (DOC-13): dmg-core docs --check; сессия не приходит на лист входа';
    expect(check(READY, { violations: [route] }).missing).toEqual([line]);
    const violations = [
      new Violation('DOC-04', 'docs/index.md:3 — ссылка в никуда'),
      route,
      new Violation('DOC-14', 'docs/x.md — у листа нет шапки'),
    ];
    expect(check(READY, { violations }).missing).toEqual([
      line,
      'документы не проходят проверку (нарушений — 2): dmg-core docs --check',
    ]);
  });

  test('настройка не задана — «не хватает» шага «Каркас» со строкой «впиши»; имена скриптов не сверяются', () => {
    const files = { ...READY, '.dmg/config.json': '{}', 'package.json': '{}' };
    expect(check(files).missing).toEqual([
      'шаг «Каркас» — .dmg/config.json — впиши: graph.app = "<путь к файлу приложения>"; адрес «что есть сейчас» ведёт в пустоту: состояние не собирается из графа',
      'шаг «Каркас» — .dmg/config.json — впиши: docs.generated = ["docs/state/"]; адрес «что есть сейчас» ведёт в пустоту: состояние не собирается из графа',
      'шаг «Каркас» — package.json — впиши: в scripts.check — шаги docs:check docs:gen:check; битые ссылки и устаревшее состояние гейт не ловит',
    ]);
  });
});

describe('LaunchReadiness: сверх листов и порядок', () => {
  const sheet = (name: string, step: string): LaunchSheet => ({
    name,
    item: 'ui',
    path: `docs/product/about/${name}.md`,
    content: `# ${name}\n\n${FILL}\n`,
    step,
    required: false,
    risk: 'слой не описан',
  });

  test('нарушения документов — одной строкой с числом; пометка «Заполнить» в чужом документе дерева — без шага, с путём и строкой', () => {
    const files = {
      ...READY,
      'docs/product/about/personas/asel.md': `# Асель\n\n${FILL}\n`,
    };
    const violations = [
      new Violation('DOC-04', 'docs/index.md:3 — ссылка в никуда'),
      new Violation('DOC-01', 'docs/index.md — длиннее бюджета'),
    ];
    expect(check(files, { violations }).missing).toEqual([
      'docs/product/about/personas/asel.md:3 — пометка «Заполнить»: что — шаг «Ценности» листа запуска',
      'документы не проходят проверку (нарушений — 2): dmg-core docs --check',
    ]);
  });

  test('строки — по шагам листа запуска, внутри шага — по каталогу; шаги поставщика — после, в порядке каталога; без шага — в конце', () => {
    const owned = [
      LAUNCH_TEMPLATES,
      {
        owner: 'acme-ui',
        sheets: [
          sheet('voice', 'Голос'),
          sheet('tone', 'Ценности'),
          sheet('channels', 'Каналы'),
        ],
      },
    ];
    const files = {
      ...READY,
      [VALUES]: `# Ценности\n\n${FILL}\n`,
      'llms.txt': `# bakery\n\n${FILL}\n`,
      'docs/product/about/voice.md': `# Голос\n\n${FILL}\n`,
      'docs/product/about/tone.md': `# Тон\n\n${FILL}\n`,
      'docs/product/about/channels.md': `# Каналы\n\n${LATER}\n`,
      'docs/x.md': `# Чужой\n\n${FILL}\n`,
      'package.json': '{}',
    };
    const { missing, later } = check(files, { owned });
    expect(missing.map((line) => line.split(' — ').slice(0, 2))).toEqual([
      ['шаг «Каркас»', 'package.json'],
      ['шаг «Продукт»', 'llms.txt'],
      ['шаг «Ценности»', VALUES],
      ['шаг «Ценности»', 'docs/product/about/tone.md'],
      ['шаг «Голос»', 'docs/product/about/voice.md'],
      ['docs/x.md:3', 'пометка «Заполнить»: что'],
    ]);
    expect(later).toEqual([
      'шаг «Каналы» — docs/product/about/channels.md — ещё спорим — после первой работы',
    ]);
  });
});
