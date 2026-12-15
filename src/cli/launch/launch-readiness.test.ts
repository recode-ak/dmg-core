import { describe, expect, test } from 'bun:test';
import { Violation } from '../../arch/violation';
import type { LaunchSheet } from '../../gen/launch-provider.types';
import { MarkdownDoc } from '../docs/markdown-doc';
import { LaunchCatalog } from './launch-catalog';
import type { LaunchCatalogOptions } from './launch-catalog.types';
import { LaunchPlan } from './launch-plan';
import { LaunchReadiness } from './launch-readiness';
import { coreStepPart } from './launch-steps';
import { LAUNCH_TEMPLATES } from './launch-templates';

type Files = Readonly<Record<string, string>>;

type Options = Partial<LaunchCatalogOptions> & {
  /** Пути вне дерева документов; прочие `.md` и вход — в дереве */
  readonly outside?: readonly string[];
  readonly violations?: readonly Violation[];
};

const catalog = (options: Partial<LaunchCatalogOptions> = {}) =>
  new LaunchCatalog({ name: 'bakery', owned: [LAUNCH_TEMPLATES], ...options });

/** Итог по частям */
function parts(files: Files, options: Options = {}) {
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
  }).check();
}

/** Итог одним списком на группу: строки части проекта, затем продукта */
function check(files: Files, options: Options = {}) {
  const { project, product } = parts(files, options);
  return {
    missing: [...project.missing, ...product.missing],
    later: [...project.later, ...product.later],
    own: [...project.own, ...product.own],
  };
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
  'docs/product/about/personas/asel.md':
    '# Асель\n\n**Кто:** пекарь.\n\n**Цель в продукте:** продавать хлеб соседям.\n',
};

/** Лист слоя: свой шаг — часть из `part` (по умолчанию продукт), шаг ядра — часть шага */
const sheet = (
  name: string,
  step: string,
  part: LaunchSheet['part'] = 'product',
): LaunchSheet => ({
  name,
  item: 'ui',
  path: `docs/product/about/${name}.md`,
  content: `# ${name}\n\n${FILL}\n`,
  step,
  part: coreStepPart(step) === undefined ? part : undefined,
  required: false,
  risk: 'слой не описан',
});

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

  test('проект сразу после записи — «не хватает» ровно листы с пометками, в порядке шагов (проект, затем продукт), строка — шаг, путь, что сделать, чем грозит', () => {
    const { missing, later, own } = check(FRESH);
    expect(missing.map((line) => line.split(' — ').slice(0, 2))).toEqual([
      ['шаг «Стек и команды»', 'docs/product/about/tech-stack.md'],
      ['шаг «Стек и команды»', 'docs/guides/commands.md'],
      ['шаг «Очереди и планы»', 'docs/guides/numbering.md'],
      ['шаг «Файл инструкций»', 'AGENTS.md'],
      ['шаг «Продукт»', 'llms.txt'],
      ['шаг «Продукт»', PRODUCT],
      ['шаг «Ценности»', VALUES],
      ['шаг «Персона product»', 'docs/product/about/founder.md'],
      ['шаг «Персоны»', PERSONAS],
      ['шаг «Персоны»', TRAITS],
    ]);
    expect(missing[5]).toBe(
      `шаг «Продукт» — ${PRODUCT} — заполни по пометкам «Заполнить» (строки: 5, 9, 13, 17); агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса`,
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
      check(
        withFile(PRODUCT, `# Продукт\n\n## Для кого\n\n## Цели\n\n${LATER}\n`),
      ).missing,
    ).toEqual([
      `шаг «Продукт» — ${PRODUCT} — пометка «Позже» в строке 7 не принимается: шаг обязателен к первой работе; агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса`,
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
      part: 'product' as const,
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
      'launch.own: неизвестный лист gone — убери объявление или верни пакет, который принёс лист',
      `шаг «Ценности» — docs/credo.md — вне дерева документов: впиши в ${COMMON}, раздел «Знания проекта» строку: - [Ценности](../../credo.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта; решения принимаются без опоры: нечем сверить, чем продукт не поступится`,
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
  test('лист продукта без раздела «Цели» — «не хватает»: цели владельца — обязательный шаг описания', () => {
    expect(
      check(
        withFile(
          PRODUCT,
          '# Продукт\n\nПечём хлеб.\n\n## Для кого\n\nГорожане.\n',
        ),
      ).missing,
    ).toEqual([
      `шаг «Продукт» — ${PRODUCT} — нет раздела «Цели»: чего владелец хочет добиться; агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса`,
    ]);
  });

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

  test('файл персоны из оглавления без строки «Цель в продукте» — «не хватает»: файлы по одному списку', () => {
    const files = {
      ...withFile(
        PERSONAS,
        `${READY[PERSONAS]}- [Дана](./dana.md) — мать\n- [Ерик](./erik.md) — курьер\n`,
      ),
      'docs/product/about/personas/dana.md': '# Дана\n\n**Кто:** мать.\n',
      'docs/product/about/personas/erik.md':
        '# Ерик\n\n**Цель в продукте:** развезти заказы.\n',
    };
    expect(check(files).missing).toEqual([
      `шаг «Персоны» — ${PERSONAS} — нет строки **Цель в продукте:** в файлах персон: dana.md — зачем человек приходит в продукт, одной фразой; работу не на ком примерить: нет людей, от лица которых агент проверяет, нужна ли она`,
    ]);
  });

  test.each([
    ['фраза на следующей строке', '**Цель в продукте:**\nпродавать хлеб.\n'],
    ['строка в блоке кода', '```\n**Цель в продукте:** хлеб\n```\n'],
  ])('строка цели персоны: %s — не цель, «не хватает»', (_, body) => {
    const files = withFile(
      'docs/product/about/personas/asel.md',
      `# Асель\n\n**Кто:** пекарь.\n\n${body}`,
    );
    expect(check(files).missing).toEqual([
      `шаг «Персоны» — ${PERSONAS} — нет строки **Цель в продукте:** в файлах персон: asel.md — зачем человек приходит в продукт, одной фразой; работу не на ком примерить: нет людей, от лица которых агент проверяет, нужна ли она`,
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
  test('нарушения документов — одной строкой с числом; пометка «Заполнить» в чужом документе дерева — без шага, с путём и строкой', () => {
    const files = {
      ...READY,
      'docs/product/about/personas/asel.md': `# Асель\n\n**Цель в продукте:** хлеб.\n\n${FILL}\n`,
    };
    const violations = [
      new Violation('DOC-04', 'docs/index.md:3 — ссылка в никуда'),
      new Violation('DOC-01', 'docs/index.md — длиннее бюджета'),
    ];
    expect(check(files, { violations }).missing).toEqual([
      'документы не проходят проверку (нарушений — 2): dmg-core docs --check',
      'docs/product/about/personas/asel.md:5 — пометка «Заполнить»: что — шаг «Ценности» листа запуска',
    ]);
  });

  test('строки — по частям (проект, затем продукт), в части — по шагам ядра, внутри шага — по каталогу; шаги поставщика — после, в порядке каталога; без шага — в конце части', () => {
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
      ['docs/x.md:3', 'пометка «Заполнить»: что'],
      ['шаг «Продукт»', 'llms.txt'],
      ['шаг «Ценности»', VALUES],
      ['шаг «Ценности»', 'docs/product/about/tone.md'],
      ['шаг «Голос»', 'docs/product/about/voice.md'],
    ]);
    expect(later).toEqual([
      'шаг «Каналы» — docs/product/about/channels.md — ещё спорим — после первой работы',
    ]);
  });
});

describe('LaunchReadiness: части проверки', () => {
  const PERSONA = 'docs/product/about/personas/asel.md';
  const heads = (lines: readonly string[]) =>
    lines.map((line) => line.split(' — ').slice(0, 2));

  test('свежий каркас: проект — стек, команды, нумерация, инструкции; продукт — вход и листы продукта', () => {
    const { project, product } = parts(FRESH);
    expect(heads(project.missing)).toEqual([
      ['шаг «Стек и команды»', 'docs/product/about/tech-stack.md'],
      ['шаг «Стек и команды»', 'docs/guides/commands.md'],
      ['шаг «Очереди и планы»', 'docs/guides/numbering.md'],
      ['шаг «Файл инструкций»', 'AGENTS.md'],
    ]);
    expect(heads(product.missing)).toEqual([
      ['шаг «Продукт»', 'llms.txt'],
      ['шаг «Продукт»', PRODUCT],
      ['шаг «Ценности»', VALUES],
      ['шаг «Персона product»', 'docs/product/about/founder.md'],
      ['шаг «Персоны»', PERSONAS],
      ['шаг «Персоны»', TRAITS],
    ]);
  });

  test('готов — обе части пусты', () => {
    expect(parts(READY)).toEqual({ project: EMPTY, product: EMPTY });
  });

  test('настройка и неизвестное имя launch.own — в проекте', () => {
    const { project, product } = parts(
      { ...READY, 'package.json': '{}' },
      { own: [{ sheet: 'gone', path: 'docs/gone.md' }] },
    );
    expect(heads(project.missing)).toEqual([
      ['шаг «Каркас»', 'package.json'],
      [
        'launch.own: неизвестный лист gone',
        'убери объявление или верни пакет, который принёс лист',
      ],
    ]);
    expect(product).toEqual(EMPTY);
  });

  test('«Позже» и «по-своему» листа продукта — в продукте; якорь планов — в проекте', () => {
    const files = {
      ...withFile(VALUES, undefined),
      'docs/about.md': '# Ценности\n',
      'docs/index.md': `${READY['docs/index.md']}\n- [Ценности](./about.md)\n`,
      [TRAITS]: `# Склад\n\n${LATER}\n`,
    };
    const { project, product } = parts(files, {
      own: [{ sheet: 'values', path: 'docs/about.md' }],
    });
    expect(product.later).toEqual([
      `шаг «Персоны» — ${TRAITS} — ещё спорим — после первой работы`,
    ]);
    expect(product.own).toEqual(['values — docs/about.md']);
    expect(project).toEqual(EMPTY);
  });

  test('пометка «Заполнить» в документе вне каталога — по месту: файл персоны — в продукте; документ без ссылки листа — в проекте', () => {
    const files = {
      ...READY,
      [PERSONA]: `# Асель\n\n**Цель в продукте:** хлеб.\n\n${FILL}\n`,
      'docs/x.md': `# Чужой\n\n${FILL}\n`,
    };
    const { project, product } = parts(files);
    expect(project.missing).toEqual([
      'docs/x.md:3 — пометка «Заполнить»: что — шаг «Ценности» листа запуска',
    ]);
    expect(product.missing).toEqual([
      `${PERSONA}:5 — пометка «Заполнить»: что — шаг «Ценности» листа запуска`,
    ]);
  });

  test('ссылка входа документации не считается: документ, названный только входом, — в проекте', () => {
    const files = {
      ...READY,
      'llms.txt': `${READY['llms.txt']}\n- [Модуль](docs/x.md)\n`,
      'docs/x.md': `# Модуль\n\n${FILL}\n`,
    };
    const { project, product } = parts(files);
    expect(project.missing).toEqual([
      'docs/x.md:3 — пометка «Заполнить»: что — шаг «Ценности» листа запуска',
    ]);
    expect(product.missing).toEqual([]);
  });

  test('ссылка из документа вне каталога не считается; ссылка листа проекта — документ в проекте', () => {
    const named = {
      ...READY,
      [PERSONA]: `# Асель\n\n**Цель в продукте:** хлеб.\n\n${FILL}\n`,
      'docs/x.md': '# Модуль\n\n- [Асель](./product/about/personas/asel.md)\n',
    };
    expect(parts(named).product.missing).toHaveLength(1);
    const both = {
      ...named,
      'docs/index.md': `${READY['docs/index.md']}\n- [Асель](./product/about/personas/asel.md)\n`,
    };
    const { project, product } = parts(both);
    expect(project.missing).toHaveLength(1);
    expect(product).toEqual(EMPTY);
  });

  test('нарушения документов — по части файла: лист продукта и файл персоны — в продукте; лист проекта и без файла — в проекте', () => {
    const violations = [
      new Violation('DOC-04', `${PRODUCT}:3 — ссылка в никуда`, PRODUCT),
      new Violation('DOC-04', `${PERSONA}:1 — ссылка в никуда`, PERSONA),
      new Violation(
        'DOC-01',
        'docs/index.md — длиннее бюджета',
        'docs/index.md',
      ),
      new Violation('DOC-12', 'work/index.md — нет строки'),
    ];
    const { project, product } = parts(READY, { violations });
    expect(project.missing).toEqual([
      'документы не проходят проверку (нарушений — 2): dmg-core docs --check',
    ]);
    expect(product.missing).toEqual([
      'документы не проходят проверку (нарушений — 2): dmg-core docs --check',
    ]);
  });

  test('лист поставщика со своим шагом — в своей части после листов ядра', () => {
    const owned = [
      LAUNCH_TEMPLATES,
      {
        owner: 'acme-ui',
        sheets: [sheet('voice', 'Голос'), sheet('units', 'Единицы', 'project')],
      },
    ];
    const files = {
      ...READY,
      [VALUES]: `# Ценности\n\n${FILL}\n`,
      'docs/product/about/voice.md': `# Голос\n\n${FILL}\n`,
      'docs/product/about/units.md': `# Единицы\n\n${FILL}\n`,
    };
    const { project, product } = parts(files, { owned });
    expect(heads(project.missing)).toEqual([
      ['шаг «Единицы»', 'docs/product/about/units.md'],
    ]);
    expect(heads(product.missing)).toEqual([
      ['шаг «Ценности»', VALUES],
      ['шаг «Голос»', 'docs/product/about/voice.md'],
    ]);
  });
});
